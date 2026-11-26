import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUserId } from "@/lib/session";
import { ambilSegar } from "@/lib/cache";
import { formatLocalYmd } from "@/lib/date-local";

// Kalender sebulan penuh untuk pill: ?ym=2026-11
export async function GET(req: NextRequest) {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "belum login" }, { status: 401 });

  const ym = req.nextUrl.searchParams.get("ym") || "";
  const m = /^(\d{4})-(\d{2})$/.exec(ym);
  const [curTahun, curBulan] = formatLocalYmd(new Date()).split("-").map(Number);
  let tahun = m ? Number(m[1]) : curTahun;
  let bulan = m ? Number(m[2]) - 1 : curBulan - 1;
  // Dulu "00" dan "99" lolos regex.
  if (!Number.isInteger(tahun) || tahun < 2000 || tahun > 2100) tahun = curTahun;
  if (!Number.isInteger(bulan) || bulan < 0 || bulan > 11) bulan = curBulan - 1;

  // Kalender jarang berubah: 10 menit cukup, dan menghemat ±1 request DB/menit.
  const kunci = "bulan-" + tahun + "-" + (bulan + 1);
  const hasil = await ambilSegar(userId, kunci, 10 * 60_000, () => hitungBulan(userId, tahun, bulan));
  return NextResponse.json(hasil);
}

async function hitungBulan(userId: string, tahun: number, bulan: number) {
  const ymStr = `${tahun}-${String(bulan + 1).padStart(2, "0")}`;
  const nextTahun = bulan === 11 ? tahun + 1 : tahun;
  const nextBulan = bulan === 11 ? 0 : bulan + 1;
  const nextYmStr = `${nextTahun}-${String(nextBulan + 1).padStart(2, "0")}`;
  const awal = new Date(`${ymStr}-01T00:00:00+07:00`);
  const akhir = new Date(`${nextYmStr}-01T00:00:00+07:00`);

  // Tugas pribadi + tugas project tempat user jadi anggota (sama seperti getTasks).
  const anggota = await prisma.projectMember.findMany({ where: { userId }, select: { projectId: true } });
  const rows = await prisma.task.findMany({
    where: {
      dueDate: { gte: awal, lt: akhir },
      OR: [{ userId }, { projectId: { in: anggota.map((a) => a.projectId) } }, { project: { ownerId: userId } }],
    },
    orderBy: { dueDate: "asc" },
    select: { id: true, title: true, type: true, status: true, quadrant: true, dueDate: true },
  });

  const hari: Record<string, { tugas: any[]; acara: any[] }> = {};
  for (const r of rows) {
    const k = formatLocalYmd(r.dueDate!);
    hari[k] = hari[k] || { tugas: [], acara: [] };
    const item = { id: r.id, title: r.title, quadrant: r.quadrant, status: r.status, at: r.dueDate };
    if (r.type === "EVENT") hari[k].acara.push(item);
    else hari[k].tugas.push(item);
  }

  return {
    ym: ymStr,
    awal: awal.toISOString(),
    hari,
  };
}
