import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUserId } from "@/lib/session";
import {
  clearCachedGoogleAccessToken,
  decryptSecret,
} from "@/lib/google-workspace";

export async function POST() {
  const userId = await getSessionUserId();
  if (!userId) {
    return NextResponse.json({ error: "Anda belum login!" }, { status: 401 });
  }

  const conn = await prisma.googleConnection.findUnique({ where: { userId } });
  if (conn) {
    try {
      const refreshToken = decryptSecret(conn.encryptedRefreshToken);
      if (refreshToken) {
        await fetch(
          `https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(refreshToken)}`,
          { method: "POST" },
        ).catch(() => {});
      }
    } catch {
      // Ignore decrypt/revoke failures during forced disconnect
    }
    await prisma.googleConnection.deleteMany({ where: { userId } });
  }

  clearCachedGoogleAccessToken(userId);
  return NextResponse.json({ ok: true });
}
