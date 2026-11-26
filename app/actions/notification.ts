"use server";

import { prisma } from "@/lib/prisma";
import { getSessionUserId } from "@/lib/session";
import { revalidatePath } from "next/cache";

async function uid() {
  const id = await getSessionUserId();
  if (!id) throw new Error("belum login");
  return id;
}

export async function getNotifications() {
  const userId = await uid();
  return prisma.notification.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
}

export async function countUnread() {
  const userId = await getSessionUserId();
  if (!userId) return 0;
  return prisma.notification.count({ where: { userId, read: false } });
}

export async function markAllRead() {
  const userId = await uid();
  await prisma.notification.updateMany({ where: { userId, read: false }, data: { read: true } });
  revalidatePath("/dashboard/notifikasi");
  return { success: true };
}
