import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUserId } from "@/lib/session";

// Setelan ringan yang dibaca pill/app: tampilkan pill, nama, foto.
export async function GET() {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ pillAktif: true, nama: "", avatar: null });
  const u = await prisma.user.findUnique({
    where: { id: userId },
    select: { pillAktif: true, name: true, avatar: true },
  });
  return NextResponse.json({ pillAktif: u?.pillAktif !== false, nama: u?.name || "", avatar: u?.avatar || null });
}

export async function POST(req: NextRequest) {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "belum login" }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  if (typeof body.pillAktif !== "boolean") return NextResponse.json({ error: "pillAktif harus boolean" }, { status: 400 });
  await prisma.user.update({ where: { id: userId }, data: { pillAktif: body.pillAktif } });
  return NextResponse.json({ ok: true, pillAktif: body.pillAktif });
}
