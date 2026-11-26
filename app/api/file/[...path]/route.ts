import { NextRequest, NextResponse } from "next/server";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import path from "node:path";
import { getSessionUserId } from "@/lib/session";
import { getUploadsRoot } from "@/lib/uploads";
import { assertProjectAccess } from "@/lib/project-access";

const MIME_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".pdf": "application/pdf",
  ".webm": "audio/webm",
  ".ogg": "audio/ogg",
  ".m4a": "audio/mp4",
  ".mp4": "audio/mp4",
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
};

function parseByteRange(
  rangeHeader: string,
  totalSize: number,
): { start: number; end: number } | null {
  const match = /^bytes=(\d+)-(\d*)$/i.exec(rangeHeader.trim());
  if (!match) return null;

  const start = Number(match[1]);
  const end = match[2] === "" ? totalSize - 1 : Number(match[2]);
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 0 ||
    start > end ||
    end >= totalSize
  ) {
    return null;
  }
  return { start, end };
}

function streamFileToWeb(
  absPath: string,
  opts?: { start?: number; end?: number },
): ReadableStream<Uint8Array> {
  const nodeStream = createReadStream(absPath, opts);
  let settled = false;

  return new ReadableStream<Uint8Array>({
    start(controller) {
      nodeStream.on("data", (chunk: Buffer | string) => {
        if (settled) return;
        const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
        controller.enqueue(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength));
      });
      nodeStream.on("end", () => {
        if (settled) return;
        settled = true;
        controller.close();
      });
      nodeStream.on("error", (err) => {
        if (settled) return;
        settled = true;
        controller.error(err);
      });
    },
    cancel() {
      settled = true;
      nodeStream.destroy();
    },
  });
}

// Menyajikan file unggahan dari disk. Dipakai karena folder uploads berada
// di getUploadsRoot() (userData/uploads di Electron, atau public/uploads saat dev).
export async function GET(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "belum login" }, { status: 401 });

  const { path: parts } = await ctx.params;
  const root = getUploadsRoot();
  const rel = (parts || []).join("/");
  const full = path.join(root, rel);

  // Cegah keluar dari folder uploads. startsWith saja bisa lolos untuk folder
  // bersaudara (uploads-2/...), jadi pakai path.relative.
  const relCek = path.relative(root, full);
  if (!relCek || relCek.startsWith("..") || path.isAbsolute(relCek)) {
    return NextResponse.json({ error: "jalur tidak sah" }, { status: 400 });
  }

  const segments = relCek.split(/[\\/]+/).filter(Boolean);
  if (segments.length < 2) {
    return NextResponse.json({ error: "jalur tidak sah" }, { status: 400 });
  }

  const folder = segments[0];
  if (folder !== "notes" && folder !== "meetings") {
    try {
      await assertProjectAccess(folder);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : "akses ditolak";
      return NextResponse.json({ error: msg }, { status: 403 });
    }
  }

  let totalSize = 0;
  try {
    const fileStat = await stat(full);
    if (!fileStat.isFile()) {
      return NextResponse.json({ error: "file tidak ada" }, { status: 404 });
    }
    totalSize = fileStat.size;
  } catch {
    return NextResponse.json({ error: "file tidak ada" }, { status: 404 });
  }

  const ext = path.extname(full).toLowerCase();
  const contentType = MIME_TYPES[ext] || "application/octet-stream";
  const rangeHeader = req.headers.get("range");

  if (rangeHeader) {
    const range = parseByteRange(rangeHeader, totalSize);
    if (!range) {
      return new NextResponse(null, {
        status: 416,
        headers: {
          "Content-Range": `bytes */${totalSize}`,
        },
      });
    }

    const { start, end } = range;
    const stream = streamFileToWeb(full, { start, end });
    return new NextResponse(stream, {
      status: 206,
      headers: {
        "Content-Type": contentType,
        "Content-Range": `bytes ${start}-${end}/${totalSize}`,
        "Content-Length": String(end - start + 1),
        "Accept-Ranges": "bytes",
        "Cache-Control": "private, max-age=60",
      },
    });
  }

  const stream = streamFileToWeb(full);
  return new NextResponse(stream, {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Content-Length": String(totalSize),
      "Accept-Ranges": "bytes",
      "Cache-Control": "private, max-age=60",
    },
  });
}
