import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUserId } from "@/lib/session";
import { hapusCache } from "@/lib/cache";

// Tandai selesai / hapus tugas langsung dari pill.
export async function PATCH(req: NextRequest) {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "belum login" }, { status: 401 });

  const { id, status } = await req.json().catch(() => ({}) as any);
  if (!id) return NextResponse.json({ error: "id kosong" }, { status: 400 });
  // Nilai asing ditolak, bukan diam-diam diubah jadi TODO.
  if (status !== "DONE" && status !== "TODO") {
    return NextResponse.json({ error: "status tidak dikenal" }, { status: 400 });
  }

  // updateMany = satu operasi atomik (dulu findFirst lalu update: ada celah TOCTOU).
  const hasil = await prisma.task.updateMany({ where: { id, userId }, data: { status } });
  if (hasil.count === 0) return NextResponse.json({ error: "tugas tidak ada" }, { status: 404 });
  await hapusCache(userId, "island", "bulan-" + new Date().getFullYear() + "-" + (new Date().getMonth() + 1)); return NextResponse.json({ ok: true });
}

export async function DELETE(req: NextRequest) {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "belum login" }, { status: 401 });

  const id = req.nextUrl.searchParams.get("id") || "";
  if (!id) return NextResponse.json({ error: "id kosong" }, { status: 400 });

  const hasil = await prisma.task.deleteMany({ where: { id, userId } });
  return NextResponse.json({ ok: hasil.count > 0 });
}
