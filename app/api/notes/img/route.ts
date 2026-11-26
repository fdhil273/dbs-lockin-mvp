import { NextRequest, NextResponse } from "next/server";
import { mkdir, writeFile } from "fs/promises";
import path from "path";
import crypto from "crypto";
import { getSessionUserId } from "@/lib/session";
import { getUploadsRoot } from "@/lib/uploads";

const MAP: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

// Simpan gambar catatan sebagai FILE, bukan teks base64 di isi catatan.
export async function POST(req: NextRequest) {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "belum login" }, { status: 401 });

  const tipe = (req.headers.get("content-type") || "").split(";")[0];
  const ext = MAP[tipe];
  if (!ext) return NextResponse.json({ error: "hanya jpg/png/webp" }, { status: 415 });

  // Tolak dari header dulu supaya isi raksasa tak sempat dibaca ke memori.
  const klaim = Number(req.headers.get("content-length") || 0);
  if (klaim > 6 * 1024 * 1024) return NextResponse.json({ error: "gambar terlalu besar" }, { status: 413 });

  try {
    const buf = Buffer.from(await req.arrayBuffer());
    if (buf.length > 6 * 1024 * 1024) return NextResponse.json({ error: "gambar terlalu besar" }, { status: 413 });

    // Isi file harus benar-benar gambar, bukan cuma header yang mengaku.
    const tanda: Record<string, number[]> = {
      jpg: [0xff, 0xd8, 0xff],
      png: [0x89, 0x50, 0x4e, 0x47],
      webp: [0x52, 0x49, 0x46, 0x46],
    };
    const harus = tanda[ext];
    const cocok = harus.every((b, i) => buf[i] === b);
    if (!cocok) return NextResponse.json({ error: "isi file bukan gambar" }, { status: 415 });

    const dir = path.join(getUploadsRoot(), "notes");
    await mkdir(dir, { recursive: true });
    const nama = crypto.randomUUID() + "." + ext;
    await writeFile(path.join(dir, nama), buf);

    return NextResponse.json({ url: "/api/file/notes/" + nama });
  } catch {
    return NextResponse.json({ error: "gagal menyimpan gambar" }, { status: 500 });
  }
}
