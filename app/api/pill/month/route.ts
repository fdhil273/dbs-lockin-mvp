import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUserId } from "@/lib/session";

// Kalender sebulan penuh untuk pill: ?ym=2026-11
export async function GET(req: NextRequest) {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "belum login" }, { status: 401 });

  const ym = req.nextUrl.searchParams.get("ym") || "";
  const m = /^(\d{4})-(\d{2})$/.exec(ym);
  const now = new Date();
  const tahun = m ? Number(m[1]) : now.getFullYear();
  const bulan = m ? Number(m[2]) - 1 : now.getMonth();

  const awal = new Date(tahun, bulan, 1);
  const akhir = new Date(tahun, bulan + 1, 1);

  const rows = await prisma.task.findMany({
    where: { userId, dueDate: { gte: awal, lt: akhir } },
    orderBy: { dueDate: "asc" },
    select: { id: true, title: true, type: true, status: true, quadrant: true, dueDate: true },
  });

  const hari: Record<string, { tugas: any[]; acara: any[] }> = {};
  for (const r of rows) {
    const k = r.dueDate!.toISOString().slice(0, 10);
    hari[k] = hari[k] || { tugas: [], acara: [] };
    const item = { id: r.id, title: r.title, quadrant: r.quadrant, status: r.status, at: r.dueDate };
    if (r.type === "EVENT") hari[k].acara.push(item);
    else hari[k].tugas.push(item);
  }

  return NextResponse.json({
    ym: `${tahun}-${String(bulan + 1).padStart(2, "0")}`,
    awal: awal.toISOString(),
    hari,
  });
}
