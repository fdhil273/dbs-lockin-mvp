import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUserId } from "@/lib/session";

// Ringkasan untuk pulau (island): dipanggil tiap 60 detik oleh jendela pill.
export async function GET() {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "belum login" }, { status: 401 });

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
      where: { userId },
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

  return NextResponse.json({
    name: me?.name || "",
    now: now.toISOString(),
    todayEvents,
    nextEvents,
    overdue: overdue.slice(0, 4).map((t) => ({ id: t.id, title: t.title, at: t.dueDate })),
    overdueCount: overdue.length,
    soon,
    noDate,
    counts: { open: open.length, done: tasks.length - open.length, events: events.length },
  });
}
