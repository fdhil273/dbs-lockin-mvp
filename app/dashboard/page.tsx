import { prisma } from "@/lib/prisma";
import { redirect } from "next/navigation";
import { getSessionUserId } from "@/lib/session";
import DashboardView from "@/components/DashboardView";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  // 1. CEK SIAPA YANG SEDANG LOGIN
  const userId = await getSessionUserId();

  if (!userId) {
    redirect("/login");
  }

  // 2. AMBIL SEMUA DATA DARI DATABASE (sekaligus, bukan satu per satu)
  const [user, allData, uang, aiHistory] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: { name: true },
    }),
    prisma.task.findMany({
      where: { userId },
      select: {
        id: true,
        title: true,
        type: true,
        status: true,
        quadrant: true,
        dueDate: true,
        endDate: true,
        completedAt: true,
        updatedAt: true,
      },
    }),
    prisma.finance.findMany({
      where: { userId },
      select: { type: true, amount: true },
    }),
    prisma.aiChat.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      take: 3,
      select: { id: true, prompt: true, createdAt: true },
    }),
  ]);

  return (
    <DashboardView
      userName={user?.name ?? null}
      allData={allData.map((r) => ({
        id: r.id,
        title: r.title,
        type: r.type,
        status: r.status,
        quadrant: r.quadrant,
        dueDate: r.dueDate ? r.dueDate.toISOString() : null,
        endDate: r.endDate ? r.endDate.toISOString() : null,
        completedAt: r.completedAt ? r.completedAt.toISOString() : null,
        updatedAt: r.updatedAt.toISOString(),
      }))}
      uang={uang.map((u) => ({ type: u.type, amount: u.amount }))}
      aiHistory={aiHistory.map((c) => ({
        id: c.id,
        prompt: c.prompt,
        createdAt: c.createdAt.toISOString(),
      }))}
    />
  );
}
