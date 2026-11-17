"use server";

import { prisma } from "@/lib/prisma";
import { getSessionUserId } from "@/lib/session";

// Persona dipilih sekali di awal (bisa diubah di Setting).
export async function simpanPersona(persona: string) {
  const userId = await getSessionUserId();
  if (!userId) return { success: false, error: "belum login" };
  const isi = ["pelajar", "pekerja", "wirausaha", "lainnya"].includes(persona) ? persona : "lainnya";
  await prisma.user.update({ where: { id: userId }, data: { persona: isi } });
  return { success: true, persona: isi };
}

export async function statusAwal() {
  const userId = await getSessionUserId();
  if (!userId) return { masuk: false, persona: null as string | null, nama: "" };
  const u = await prisma.user.findUnique({
    where: { id: userId },
    select: { persona: true, name: true },
  });
  return { masuk: true, persona: u?.persona || null, nama: u?.name || "" };
}
