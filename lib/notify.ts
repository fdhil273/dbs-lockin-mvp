import { prisma } from "@/lib/prisma";

/** Creates an in-app notification safely without failing the caller's primary action. */
export async function notify(userId: string, title: string, body?: string, link?: string) {
  try {
    await prisma.notification.create({ data: { userId, title, body, link } });
  } catch {
    // Notification failure must not break the primary action.
  }
}
