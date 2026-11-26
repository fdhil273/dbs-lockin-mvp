import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUserId } from "@/lib/session";

// Setelan ringan yang dibaca pill/app: tampilkan pill, nama, foto.
export async function GET() {
  try {
    const userId = await getSessionUserId();
    if (!userId) return NextResponse.json({ pillAktif: true, nama: "", avatar: null });

    const u = await prisma.user.findUnique({
      where: { id: userId },
      select: { pillAktif: true, name: true, avatar: true },
    });
    if (!u) return NextResponse.json({ error: "Pengguna tidak ditemukan." }, { status: 404 });

    return NextResponse.json({ pillAktif: u.pillAktif !== false, nama: u.name || "", avatar: u.avatar || null });
  } catch (error) {
    console.error("PREFS GET ERROR:", error);
    return NextResponse.json({ error: "Gagal memuat preferensi." }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const userId = await getSessionUserId();
    if (!userId) return NextResponse.json({ error: "belum login" }, { status: 401 });

    const body = await req.json().catch(() => null);
    if (!body || typeof body.pillAktif !== "boolean") {
      return NextResponse.json({ error: "pillAktif harus boolean" }, { status: 400 });
    }

    const existing = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true },
    });
    if (!existing) {
      return NextResponse.json({ error: "Pengguna tidak ditemukan." }, { status: 404 });
    }

    await prisma.user.update({ where: { id: userId }, data: { pillAktif: body.pillAktif } });
    return NextResponse.json({ ok: true, pillAktif: body.pillAktif });
  } catch (error) {
    console.error("PREFS POST ERROR:", error);
    return NextResponse.json({ error: "Gagal menyimpan preferensi." }, { status: 500 });
  }
}
