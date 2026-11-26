import { NextRequest, NextResponse } from "next/server";
import { createReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { prisma } from "@/lib/prisma";
import { getSessionUserId } from "@/lib/session";
import { getUploadsRoot } from "@/lib/uploads";
import { assertProjectAccess, isUuid } from "@/lib/project-access";
import { getNotulenRecord, sanitizeMeetingId } from "@/lib/meeting-store";

const MIME_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".pdf": "application/pdf",
  ".txt": "text/plain; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".zip": "application/zip",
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

async function readNoteImageMetaOwner(metaPath: string): Promise<string | null> {
  try {
    const raw = await readFile(metaPath, "utf8");
    const parsed = JSON.parse(raw) as { ownerId?: unknown };
    return typeof parsed?.ownerId === "string" && parsed.ownerId.trim() ? parsed.ownerId.trim() : null;
  } catch {
    return null;
  }
}

async function authorizeMeetingFile(fileName: string, userId: string): Promise<boolean> {
  const meetingId = sanitizeMeetingId(path.parse(fileName).name);
  if (!meetingId) return false;

  const record = await getNotulenRecord(meetingId);
  if (record?.ownerId === userId) return true;

  const note = await prisma.note.findFirst({
    where: {
      ...(record?.ownerId ? { userId: record.ownerId, projectId: { not: null } } : {}),
      content: { contains: "lockin-meeting:" + meetingId },
    },
    select: { userId: true, projectId: true },
  });

  if (!note) return false;
  if (!record?.ownerId && note.userId === userId) return true;
  if (note.projectId) {
    try {
      await assertProjectAccess(note.projectId);
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

async function authorizeNoteImage(fullPath: string, fileName: string, userId: string): Promise<boolean> {
  const metaOwner = await readNoteImageMetaOwner(`${fullPath}.meta.json`);
  if (metaOwner === userId) return true;

  const note = await prisma.note.findFirst({
    where: {
      ...(metaOwner ? { userId: metaOwner, projectId: { not: null } } : {}),
      content: { contains: "/api/file/notes/" + fileName },
    },
    select: { userId: true, projectId: true },
  });

  if (!note) return false;
  if (!metaOwner && note.userId === userId) return true;
  if (note.projectId) {
    try {
      await assertProjectAccess(note.projectId);
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

// Menyajikan file unggahan dari disk dengan pemeriksaan kepemilikan/akses penuh.
export async function GET(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  try {
    const userId = await getSessionUserId();
    if (!userId) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });

    const { path: parts } = await ctx.params;
    const root = getUploadsRoot();
    const rel = (parts || []).join("/");
    const full = path.join(root, rel);

    const relCek = path.relative(root, full);
    if (!relCek || relCek.startsWith("..") || path.isAbsolute(relCek)) {
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    }

    const segments = relCek.split(/[\\/]+/).filter(Boolean);
    if (segments.length !== 2) {
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    }

    const ext = path.extname(full).toLowerCase();
    if (ext === ".json") {
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    }

    const folder = segments[0];
    if (folder === "meetings") {
      const ok = await authorizeMeetingFile(segments[1], userId);
      if (!ok) return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    } else if (folder === "notes") {
      const ok = await authorizeNoteImage(full, segments[1], userId);
      if (!ok) return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    } else {
      if (!isUuid(folder)) {
        return NextResponse.json({ error: "Forbidden." }, { status: 403 });
      }
      try {
        await assertProjectAccess(folder);
      } catch (e: unknown) {
        if (e instanceof Error && e.message.toLowerCase().includes("tidak ditemukan")) {
          return NextResponse.json({ error: "Not found." }, { status: 404 });
        }
        return NextResponse.json({ error: "Forbidden." }, { status: 403 });
      }
    }

    let totalSize = 0;
    try {
      const fileStat = await stat(full);
      if (!fileStat.isFile()) {
        return NextResponse.json({ error: "Not found." }, { status: 404 });
      }
      totalSize = fileStat.size;
    } catch {
      return NextResponse.json({ error: "Not found." }, { status: 404 });
    }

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
          "X-Content-Type-Options": "nosniff",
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
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return NextResponse.json({ error: "Internal server error." }, { status: 500 });
  }
}
