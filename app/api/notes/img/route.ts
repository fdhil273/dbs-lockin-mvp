import { NextRequest, NextResponse } from "next/server";
import { mkdir, writeFile } from "fs/promises";
import path from "path";
import crypto from "crypto";
import { getSessionUserId } from "@/lib/session";

const MAP: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

// Simpan gambar catatan sebagai FILE, bukan teks base64 di isi catatan.
export async function POST(req: NextRequest) {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "belum login" }, { status: 401 });

  const tipe = (req.headers.get("content-type") || "").split(";")[0];
  const ext = MAP[tipe];
  if (!ext) return NextResponse.json({ error: "hanya jpg/png/webp" }, { status: 415 });

  const buf = Buffer.from(await req.arrayBuffer());
  if (buf.length > 6 * 1024 * 1024) return NextResponse.json({ error: "gambar terlalu besar" }, { status: 413 });

  const dir = path.join(process.cwd(), "public", "uploads", "notes");
  await mkdir(dir, { recursive: true });
  const nama = crypto.randomUUID() + "." + ext;
  await writeFile(path.join(dir, nama), buf);

  return NextResponse.json({ url: "/api/file/notes/" + nama });
}
