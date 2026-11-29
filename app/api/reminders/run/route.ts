import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUserId } from "@/lib/session";
import { getJakartaDayBounds } from "@/lib/date-local";

const globalForReminders = globalThis as typeof globalThis & {
  __lockinInflightReminders?: Map<string, Promise<number>>;
};
const inflightReminders =
  globalForReminders.__lockinInflightReminders ??
  (globalForReminders.__lockinInflightReminders = new Map<
    string,
    Promise<number>
  >());

function buildTaskLink(task: {
  id: string;
  type: string;
  projectId: string | null;
}) {
  if (task.projectId) {
    return `/dashboard/project/${task.projectId}?task=${task.id}`;
  }
  if (task.type === "EVENT") {
    return `/dashboard/jadwal?task=${task.id}`;
  }
  return `/dashboard/task?task=${task.id}`;
}

async function computeAndCreateReminders(userId: string): Promise<number> {
  const now = new Date();
  const { startOfDay } = getJakartaDayBounds(now);
  const in24h = new Date(now.getTime() + 24 * 60 * 60 * 1000);

  const candidates = await prisma.task.findMany({
    where: {
      status: { not: "DONE" },
      workflowState: { not: "DONE" },
      dueDate: { not: null, lte: in24h },
      OR: [
        { userId },
        { assigneeId: userId },
        { project: { ownerId: userId } },
        { project: { members: { some: { userId } } } },
      ],
    },
    select: {
      id: true,
      title: true,
      type: true,
      dueDate: true,
      projectId: true,
    },
    orderBy: { dueDate: "asc" },
    take: 50,
  });

  if (candidates.length === 0) return 0;

  const existingToday = await prisma.notification.findMany({
    where: { userId, createdAt: { gte: startOfDay } },
    select: { link: true, title: true },
  });

  const existingLinks = new Set(
    existingToday.map((n) => n.link).filter((v): v is string => Boolean(v))
  );
  const existingTitles = new Set(existingToday.map((n) => n.title));

  const toCreate: Array<{
    userId: string;
    title: string;
    body: string;
    link: string;
  }> = [];

  for (const item of candidates) {
    if (!item.dueDate) continue;
    const isOverdue = item.dueDate < now;
    const title = isOverdue
      ? `Terlambat: ${item.title}`
      : `Segera jatuh tempo: ${item.title}`;
    const link = buildTaskLink(item);
    const legacyLink = `task:${item.id}`;

    if (
      existingLinks.has(link) ||
      existingLinks.has(legacyLink) ||
      existingTitles.has(title)
    ) {
      continue;
    }

    const formattedDue = item.dueDate.toLocaleString("id-ID", {
      timeZone: "Asia/Jakarta",
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });

    toCreate.push({
      userId,
      title,
      body: isOverdue
        ? `Jatuh tempo ${formattedDue} — segera selesaikan atau jadwalkan ulang.`
        : `Jatuh tempo dalam <24 jam (${formattedDue}).`,
      link,
    });

    existingLinks.add(link);
    existingTitles.add(title);
  }

  if (toCreate.length > 0) {
    await prisma.notification.createMany({ data: toCreate });
  }

  return toCreate.length;
}

function dedupRunReminders(userId: string): Promise<number> {
  const existing = inflightReminders.get(userId);
  if (existing) return existing;
  const promise = computeAndCreateReminders(userId).finally(() => {
    inflightReminders.delete(userId);
  });
  inflightReminders.set(userId, promise);
  return promise;
}

async function handleRunReminders() {
  try {
    const userId = await getSessionUserId();
    if (!userId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const createdCount = await dedupRunReminders(userId);
    return NextResponse.json({ createdCount });
  } catch (error) {
    console.error("REMINDERS RUN ERROR:", error);
    return NextResponse.json(
      { error: "Gagal memproses pengingat." },
      { status: 500 }
    );
  }
}

export async function GET() {
  return handleRunReminders();
}

export async function POST() {
  return handleRunReminders();
}
