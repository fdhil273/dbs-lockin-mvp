import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUserId } from "@/lib/session";
import { ambilSegar } from "@/lib/cache";

// Ringkasan untuk pulau (island): dipanggil tiap 60 detik oleh jendela pill.
// Hasilnya di-cache 20 detik di disk (bukan DB) — pill tidak menghajar database
// tiap kali jendela muncul, tapi tetap segar.
const TTL_ISLAND = 20_000;

export async function GET() {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "belum login" }, { status: 401 });

  try {
    return NextResponse.json(await ambilSegar(userId, "island", TTL_ISLAND, () => hitungIsland(userId)));
  } catch {
    return NextResponse.json({ error: "gagal memuat ringkasan" }, { status: 500 });
  }
}

async function hitungIsland(userId: string) {
  const now = new Date();
  const startOfDay = new Date(now);
  startOfDay.setHours(0, 0, 0, 0);
  const endOfDay = new Date(startOfDay);
  endOfDay.setDate(endOfDay.getDate() + 1);
  const in3Days = new Date(startOfDay);
  in3Days.setDate(in3Days.getDate() + 3);

  const [me, all] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { name: true } }),
    prisma.task.findMany({
      where: {
        OR: [
          { userId },
          { project: { members: { some: { userId } } } },
          { project: { ownerId: userId } },
        ],
      },
      select: { id: true, title: true, type: true, status: true, quadrant: true, dueDate: true },
      orderBy: { dueDate: "asc" },
    }),
  ]);

  const events = all.filter((t) => t.type === "EVENT");
  const tasks = all.filter((t) => t.type !== "EVENT");

  const todayEvents = events
    .filter((t) => t.dueDate && t.dueDate >= startOfDay && t.dueDate < endOfDay)
    .map((t) => ({ id: t.id, title: t.title, at: t.dueDate }));

  const nextEvents = events
    .filter((t) => t.dueDate && t.dueDate >= now)
    .slice(0, 3)
    .map((t) => ({ id: t.id, title: t.title, at: t.dueDate }));

  const open = tasks.filter((t) => t.status !== "DONE");
  const overdue = open.filter((t) => t.dueDate && t.dueDate < now);
  const soon = open
    .filter((t) => t.dueDate && t.dueDate >= now && t.dueDate < in3Days)
    .slice(0, 4)
    .map((t) => ({ id: t.id, title: t.title, at: t.dueDate, quadrant: t.quadrant }));

  const noDate = open.filter((t) => !t.dueDate).slice(0, 3).map((t) => ({ id: t.id, title: t.title, quadrant: t.quadrant }));

  // Strip 7 hari ke depan: berapa banyak yang jatuh tempo tiap hari.
  const week = [];
  for (let i = 0; i < 7; i++) {
    const d0 = new Date(startOfDay);
    d0.setDate(d0.getDate() + i);
    const d1 = new Date(d0);
    d1.setDate(d1.getDate() + 1);
    const items = all.filter((t) => t.dueDate && t.dueDate >= d0 && t.dueDate < d1);
    week.push({
      date: d0.toISOString(),
      count: items.length,
      event: items.some((t) => t.type === "EVENT"),
      late: i === 0 && items.some((t) => t.status !== "DONE" && t.dueDate && t.dueDate < now),
    });
  }

  const todayTasks = open
    .filter((t) => t.dueDate && t.dueDate >= startOfDay && t.dueDate < endOfDay)
    .map((t) => ({ id: t.id, title: t.title, at: t.dueDate, quadrant: t.quadrant }));

  // Tugas telat otomatis masuk notifikasi (sekali per hari per tugas).
  try {
    const tenggat = overdue.slice(0, 6);
    if (tenggat.length) {
      // Dedup per tugas (link "task:<id>"), bukan per judul: dua tugas berjudul
      // sama tidak boleh saling menutupi.
      const tautan = tenggat.map((t) => "task:" + t.id);
      const sudah = await prisma.notification.findMany({
        where: { userId, link: { in: tautan }, createdAt: { gte: startOfDay } },
        select: { link: true },
      });
      const ada = new Set(sudah.map((s) => s.link));
      const baru = tenggat
        .filter((t) => !ada.has("task:" + t.id))
        .map((t) => ({
          userId,
          title: "Terlambat: " + t.title,
          body: "Jatuh tempo " + (t.dueDate ? t.dueDate.toLocaleDateString("id-ID") : "-") + " — selesaikan atau hapus.",
          link: "task:" + t.id,
        }));
      if (baru.length) await prisma.notification.createMany({ data: baru });
    }
  } catch (e) {
    console.error("notif telat gagal:", e);
  }

  // Yang perlu diingatkan sekarang: telat, atau jatuh tempo < 30 menit lagi.
  const in30 = new Date(now.getTime() + 30 * 60 * 1000);
  const dueSoon = open
    .filter((t) => t.dueDate && t.dueDate >= now && t.dueDate <= in30)
    .map((t) => ({ id: t.id, title: t.title, at: t.dueDate }));

  return {
    name: me?.name || "",
    now: now.toISOString(),
    todayEvents,
    nextEvents,
    todayTasks,
    overdue: overdue.slice(0, 6).map((t) => ({ id: t.id, title: t.title, at: t.dueDate })),
    overdueCount: overdue.length,
    soon,
    noDate,
    week,
    dueSoon,
    counts: { open: open.length, done: tasks.length - open.length, events: events.length },
  };
}
