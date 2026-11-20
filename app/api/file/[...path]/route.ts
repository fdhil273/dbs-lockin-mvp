import { NextRequest, NextResponse } from "next/server";
import { readFile } from "fs/promises";
import path from "path";
import { getSessionUserId } from "@/lib/session";

// Menyajikan file unggahan dari disk. Dipakai karena folder public/uploads
// tidak selalu ikut tersaji pada build produksi (standalone).
const ROOT = path.join(process.cwd(), "public", "uploads");

export async function GET(_req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "belum login" }, { status: 401 });

  const { path: parts } = await ctx.params;
  const rel = (parts || []).join("/");
  const full = path.join(ROOT, rel);

  // Cegah keluar dari folder uploads. startsWith saja bisa lolos untuk folder
  // bersaudara (uploads-2/...), jadi pakai path.relative.
  const relCek = path.relative(ROOT, full);
  if (!relCek || relCek.startsWith("..") || path.isAbsolute(relCek)) {
    return NextResponse.json({ error: "jalur tidak sah" }, { status: 400 });
  }

  try {
    const buf = await readFile(full);
    const ext = path.extname(full).toLowerCase();
    const tipe: Record<string, string> = {
      ".png": "image/png",
      ".jpg": "image/jpeg",
      ".jpeg": "image/jpeg",
      ".webp": "image/webp",
      ".gif": "image/gif",
      ".pdf": "application/pdf",
    };
    return new NextResponse(buf, {
      headers: {
        "Content-Type": tipe[ext] || "application/octet-stream",
        "Cache-Control": "private, max-age=60",
      },
    });
  } catch {
    return NextResponse.json({ error: "file tidak ada" }, { status: 404 });
  }
}
