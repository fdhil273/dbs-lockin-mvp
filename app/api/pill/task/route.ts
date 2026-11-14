import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUserId } from "@/lib/session";

// Tandai selesai / hapus tugas langsung dari pill.
export async function PATCH(req: NextRequest) {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "belum login" }, { status: 401 });

  const { id, status } = await req.json().catch(() => ({}) as any);
  if (!id) return NextResponse.json({ error: "id kosong" }, { status: 400 });

  const milik = await prisma.task.findFirst({ where: { id, userId }, select: { id: true } });
  if (!milik) return NextResponse.json({ error: "tugas tidak ada" }, { status: 404 });

  await prisma.task.update({
    where: { id },
    data: { status: status === "DONE" ? "DONE" : "TODO" },
  });
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: NextRequest) {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "belum login" }, { status: 401 });

  const id = req.nextUrl.searchParams.get("id") || "";
  if (!id) return NextResponse.json({ error: "id kosong" }, { status: 400 });

  const hasil = await prisma.task.deleteMany({ where: { id, userId } });
  return NextResponse.json({ ok: hasil.count > 0 });
}
