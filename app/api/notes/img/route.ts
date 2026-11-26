import { NextRequest, NextResponse } from "next/server";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { getSessionUserId } from "@/lib/session";
import { getUploadsRoot } from "@/lib/uploads";
import { PayloadTooLargeError, readBodyWithLimit } from "@/lib/read-body";

const MAX_BYTES = 6 * 1024 * 1024;
const ALLOWED_MIME_PREFIXES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/jfif",
  "image/png",
  "image/webp",
]);

function detectImageExt(buf: Buffer): "png" | "jpg" | "webp" | null {
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return "png";
  }

  // JPEG: FF D8 FF
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return "jpg";
  }

  // WebP: RIFF at 0..3 AND WEBP at 8..11
  if (
    buf.length >= 12 &&
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return "webp";
  }

  return null;
}

// Simpan gambar catatan sebagai FILE, bukan teks base64 di isi catatan.
export async function POST(req: NextRequest) {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "belum login" }, { status: 401 });

  const tipe = (req.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  if (!ALLOWED_MIME_PREFIXES.has(tipe)) {
    return NextResponse.json({ error: "hanya jpg/png/webp" }, { status: 415 });
  }

  try {
    const buf = await readBodyWithLimit(req, MAX_BYTES);
    const ext = detectImageExt(buf);
    if (!ext) {
      return NextResponse.json({ error: "isi file bukan gambar yang valid" }, { status: 415 });
    }

    const dir = path.join(getUploadsRoot(), "notes");
    await mkdir(dir, { recursive: true });
    const nama = `${crypto.randomUUID()}.${ext}`;
    const createdAt = new Date().toISOString();

    await writeFile(path.join(dir, nama), buf);
    await writeFile(
      path.join(dir, `${nama}.meta.json`),
      JSON.stringify({ ownerId: userId, createdAt }),
      "utf8",
    );

    return NextResponse.json({ url: "/api/file/notes/" + nama });
  } catch (err) {
    if (err instanceof PayloadTooLargeError) {
      return NextResponse.json({ error: "gambar terlalu besar" }, { status: 413 });
    }
    return NextResponse.json({ error: "gagal menyimpan gambar" }, { status: 500 });
  }
}
