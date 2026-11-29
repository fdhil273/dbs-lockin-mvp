import crypto from "node:crypto";
import { readFile, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { formatJakartaDateTime } from "@/lib/date-local";
import { exportMarkdownToGoogleDoc } from "@/lib/google-workspace";
import {
  type MeetingHighlight,
  type NotulenRecord,
  type NotulenSegment,
  type NotulenWord,
  buildFallbackSegments,
  computeSpeakerOccupancy,
  deleteLocalMeetingFiles,
  extractMeetingIdFromNote,
  getMeetingsDir,
  getNotulenRecord,
  normalizeMomStyle,
  parseHighlights,
  parseSpeakerLabels,
  resolveSpeakerLabel,
  sanitizeMeetingId,
  saveNotulenRecord,
  syncMeetingToDb,
  toPublicNotulenRecord,
} from "@/lib/meeting-store";
import { prisma } from "@/lib/prisma";
import {
  assertProjectAccess,
  assertProjectEditor,
  assertProjectOwner,
  isUuid,
} from "@/lib/project-access";
import { PayloadTooLargeError, readBodyWithLimit } from "@/lib/read-body";
import { getSessionUserId } from "@/lib/session";
import { recordUsage } from "@/lib/usage-ledger";

const MAX_PATCH_BYTES = 5 * 1024 * 1024; // Accommodates up to 3 MB base64 slide PNG/JPEG
const MAX_HIGHLIGHT_IMAGE_BYTES = 3 * 1024 * 1024;

type LoadedMeetingContext = {
  record: NotulenRecord;
  ownerId: string | undefined;
  isOwner: boolean;
  canEdit: boolean;
  canDelete: boolean;
};

function roundSec(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function formatClock(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function formatSubtitleTimestamp(seconds: number, separator: "," | "."): string {
  const safeMs = Number.isFinite(seconds) && seconds >= 0 ? Math.round(seconds * 1000) : 0;
  const hrs = Math.floor(safeMs / 3_600_000);
  const mins = Math.floor((safeMs % 3_600_000) / 60_000);
  const secs = Math.floor((safeMs % 60_000) / 1000);
  const ms = safeMs % 1000;
  return (
    `${String(hrs).padStart(2, "0")}:` +
    `${String(mins).padStart(2, "0")}:` +
    `${String(secs).padStart(2, "0")}` +
    `${separator}${String(ms).padStart(3, "0")}`
  );
}

function getExportSegments(record: NotulenRecord): NotulenSegment[] {
  const raw =
    Array.isArray(record.segments) && record.segments.length > 0
      ? record.segments
      : buildFallbackSegments(record.transcript, record.duration);

  return raw.map((seg, idx) => {
    let start = Number.isFinite(seg.start) && seg.start >= 0 ? seg.start : 0;
    let end = Number.isFinite(seg.end) && seg.end >= start ? seg.end : start;
    if (end <= start) {
      if (raw.every((s) => s.start === 0 && s.end === 0)) {
        start = idx * 3;
        end = start + 3;
      } else {
        end = start + 1;
      }
    }
    return { ...seg, start, end };
  });
}

function buildMeetingMarkdown(record: NotulenRecord): string {
  const segments = getExportSegments(record);
  const labels = record.speakerLabels;
  const occupancy = record.occupancy ?? computeSpeakerOccupancy(segments, labels);
  const createdDisplay = (() => {
    const d = new Date(record.createdAt);
    return Number.isNaN(d.getTime()) ? record.createdAt : formatJakartaDateTime(d);
  })();

  const parts: string[] = [
    `# ${record.title}`,
    "",
    `- **Tanggal**: ${createdDisplay}`,
    `- **Durasi**: ${formatClock(record.duration)}`,
    `- **Gaya MoM**: ${record.momStyle || "formal"}`,
  ];

  if (record.sourceTitle) {
    parts.push(`- **Sumber**: ${record.sourceTitle}`);
  }

  parts.push("", record.summary || "");

  if (occupancy.length > 0) {
    parts.push("", "## Porsi Bicara (Speaker Occupancy)", "");
    for (const item of occupancy) {
      parts.push(
        `- **${item.label}**: ${item.percent}% (${formatClock(item.seconds)}, ${item.words} kata)`,
      );
    }
  }

  if (record.highlights && record.highlights.length > 0) {
    parts.push("", "## Sorotan & Momen Penting", "");
    for (const hl of record.highlights) {
      const noteText = hl.note ? ` — ${hl.note}` : "";
      parts.push(`- **[${formatClock(hl.sec)}] [${hl.tag}]**${noteText}`);
    }
  }

  parts.push("", "## Transkrip Lengkap", "");
  if (segments.length > 0) {
    for (const seg of segments) {
      const spk = resolveSpeakerLabel(seg.speaker, labels);
      parts.push(`**[${formatClock(seg.start)}] ${spk}:** ${seg.text}`);
    }
  } else {
    parts.push(record.transcript || "");
  }

  return parts.join("\n").trim() + "\n";
}

function buildSrtExport(record: NotulenRecord): string {
  const segments = getExportSegments(record);
  if (segments.length === 0) return "";
  return segments
    .map((seg, idx) => {
      const spk = resolveSpeakerLabel(seg.speaker, record.speakerLabels);
      const startTs = formatSubtitleTimestamp(seg.start, ",");
      const endTs = formatSubtitleTimestamp(seg.end, ",");
      return `${idx + 1}\n${startTs} --> ${endTs}\n[${spk}] ${seg.text}`;
    })
    .join("\n\n") + "\n";
}

function buildVttExport(record: NotulenRecord): string {
  const segments = getExportSegments(record);
  const cues = segments
    .map((seg) => {
      const spk = resolveSpeakerLabel(seg.speaker, record.speakerLabels);
      const startTs = formatSubtitleTimestamp(seg.start, ".");
      const endTs = formatSubtitleTimestamp(seg.end, ".");
      return `${startTs} --> ${endTs}\n<v ${spk}>${seg.text}`;
    })
    .join("\n\n");
  return `WEBVTT\n\n${cues}\n`;
}

function detectImageMagic(buf: Buffer): "png" | "jpg" | null {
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
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return "jpg";
  }
  return null;
}

function parseEditableSegments(raw: unknown): NotulenSegment[] | null {
  if (!Array.isArray(raw)) return null;
  const out: NotulenSegment[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const start =
      typeof obj.start === "number" && Number.isFinite(obj.start) && obj.start >= 0
        ? roundSec(obj.start)
        : 0;
    const end =
      typeof obj.end === "number" && Number.isFinite(obj.end) && obj.end >= start
        ? roundSec(obj.end)
        : start;
    const text = typeof obj.text === "string" ? obj.text.trim() : "";
    if (!text) continue;
    const speaker =
      typeof obj.speaker === "number" && Number.isFinite(obj.speaker) ? obj.speaker : null;

    const words: NotulenWord[] = [];
    if (Array.isArray(obj.words)) {
      for (const wRaw of obj.words) {
        if (!wRaw || typeof wRaw !== "object" || Array.isArray(wRaw)) continue;
        const wObj = wRaw as Record<string, unknown>;
        const w = typeof wObj.w === "string" ? wObj.w.trim() : "";
        if (!w) continue;
        const s =
          typeof wObj.s === "number" && Number.isFinite(wObj.s) && wObj.s >= 0
            ? roundSec(wObj.s)
            : start;
        const e =
          typeof wObj.e === "number" && Number.isFinite(wObj.e) && wObj.e >= s
            ? roundSec(wObj.e)
            : s;
        words.push({ w, s, e });
      }
    }

    const finalWords =
      words.length > 0
        ? words
        : buildFallbackSegments(text, Math.max(0, end - start))[0]?.words.map((wd) => ({
            w: wd.w,
            s: roundSec(start + wd.s),
            e: roundSec(start + wd.e),
          })) || [];

    out.push({
      id: typeof obj.id === "number" && Number.isFinite(obj.id) ? obj.id : i,
      speaker,
      start,
      end,
      text,
      words: finalWords,
    });
  }
  return out;
}

function safeJsonParse<T>(raw: string | null | undefined): T | undefined {
  if (!raw || typeof raw !== "string") return undefined;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return undefined;
  }
}

async function loadAuthorizedMeeting(
  safeId: string,
  userId: string,
): Promise<LoadedMeetingContext | { error: string; status: number }> {
  const [diskOrDbRecord, dbRow] = await Promise.all([
    getNotulenRecord(safeId),
    prisma.meeting.findUnique({ where: { id: safeId } }).catch(() => null),
  ]);

  if (!diskOrDbRecord && !dbRow) {
    return { error: "notulen tidak ditemukan", status: 404 };
  }

  let record: NotulenRecord;
  if (diskOrDbRecord) {
    const dbLabels = parseSpeakerLabels(safeJsonParse<unknown>(dbRow?.speakerLabelsJson));
    const dbHighlights = parseHighlights(safeJsonParse<unknown>(dbRow?.highlightsJson));
    const speakerLabels = diskOrDbRecord.speakerLabels ?? dbLabels;
    const highlights = diskOrDbRecord.highlights ?? dbHighlights;
    const occupancy =
      diskOrDbRecord.occupancy ??
      computeSpeakerOccupancy(diskOrDbRecord.segments, speakerLabels);

    record = {
      ...diskOrDbRecord,
      ownerId: dbRow?.userId || diskOrDbRecord.ownerId,
      projectId:
        diskOrDbRecord.projectId !== undefined
          ? diskOrDbRecord.projectId
          : (dbRow?.projectId ?? null),
      noteId:
        diskOrDbRecord.noteId !== undefined ? diskOrDbRecord.noteId : (dbRow?.noteId ?? null),
      momStyle: diskOrDbRecord.momStyle ?? (dbRow ? normalizeMomStyle(dbRow.momStyle) : "formal"),
      ...(speakerLabels ? { speakerLabels } : {}),
      ...(highlights ? { highlights } : {}),
      ...(occupancy.length > 0 ? { occupancy } : {}),
      language: diskOrDbRecord.language ?? dbRow?.language ?? "multi",
      shareToken:
        diskOrDbRecord.shareToken !== undefined
          ? diskOrDbRecord.shareToken
          : (dbRow?.shareToken ?? null),
      shareEnabled:
        diskOrDbRecord.shareEnabled !== undefined
          ? diskOrDbRecord.shareEnabled
          : Boolean(dbRow?.shareEnabled),
    };
  } else {
    // dbRow is guaranteed non-null here; getNotulenRecord already attempted DB fallback,
    // so only defensive fallback remains if DB raced.
    return { error: "notulen tidak ditemukan", status: 404 };
  }

  const ownerId = dbRow?.userId || record.ownerId;
  const isOwner = Boolean(ownerId && ownerId === userId);
  let canRead = isOwner;
  let canEdit = isOwner;
  let canDelete = isOwner;

  const checkProjectId = async (pid: string) => {
    try {
      const access = await assertProjectAccess(pid);
      canRead = true;
      if (access.role === "OWNER" || access.role === "EDITOR") canEdit = true;
      if (access.isOwner) canDelete = true;
    } catch {
      // No access on this projectId.
    }
  };

  if (!canRead && record.projectId) {
    await checkProjectId(record.projectId);
  }

  if (!canRead) {
    const candidateNotes = await prisma.note.findMany({
      where: {
        ...(ownerId ? { userId: ownerId, projectId: { not: null } } : {}),
        content: { contains: `lockin-meeting:${safeId}` },
      },
      select: { id: true, userId: true, projectId: true, content: true },
      take: 10,
    });

    for (const linkedNote of candidateNotes) {
      if (extractMeetingIdFromNote(linkedNote.content) !== safeId) continue;
      if (!ownerId && linkedNote.userId === userId) {
        canRead = true;
        canEdit = true;
        canDelete = true;
        break;
      }
      if (linkedNote.projectId) {
        await checkProjectId(linkedNote.projectId);
        if (canRead) break;
      }
    }
  }

  if (!canRead) {
    return { error: "akses ditolak", status: 403 };
  }

  return { record, ownerId, isOwner, canEdit, canDelete };
}

function toPublicMeetingDto(record: NotulenRecord) {
  const dto = toPublicNotulenRecord(record);
  return {
    ...dto,
    shareUrl:
      dto.shareEnabled && dto.shareToken ? `/share/meeting/${dto.shareToken}` : null,
  };
}

export async function GET(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "belum login" }, { status: 401 });

  const { id } = await context.params;
  const safeId = sanitizeMeetingId(id);
  if (!safeId) {
    return NextResponse.json({ error: "ID rapat tidak sah" }, { status: 400 });
  }

  const loaded = await loadAuthorizedMeeting(safeId, userId);
  if ("error" in loaded) {
    return NextResponse.json({ error: loaded.error }, { status: loaded.status });
  }

  const { record } = loaded;

  // Serve authorized highlight screenshot PNG/JPEG from <uploadsRoot>/meetings/
  const highlightImage = req.nextUrl.searchParams.get("highlightImage")?.trim() || "";
  if (highlightImage) {
    if (
      !highlightImage.startsWith(`${safeId}-hl-`) ||
      !/^[a-zA-Z0-9_-]+-hl-[a-zA-Z0-9_-]{4,64}\.(png|jpg|jpeg)$/.test(highlightImage)
    ) {
      return NextResponse.json({ error: "nama gambar tidak sah" }, { status: 400 });
    }
    const dir = getMeetingsDir();
    const absPath = path.join(dir, highlightImage);
    const rel = path.relative(dir, absPath);
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
      return NextResponse.json({ error: "akses ditolak" }, { status: 403 });
    }
    try {
      const st = await stat(absPath);
      if (!st.isFile()) return NextResponse.json({ error: "gambar tidak ditemukan" }, { status: 404 });
      const buf = await readFile(absPath);
      const mime = highlightImage.endsWith(".png") ? "image/png" : "image/jpeg";
      return new NextResponse(new Uint8Array(buf), {
        status: 200,
        headers: {
          "Content-Type": mime,
          "Content-Length": String(buf.length),
          "Cache-Control": "private, max-age=300",
          "X-Content-Type-Options": "nosniff",
        },
      });
    } catch {
      return NextResponse.json({ error: "gambar tidak ditemukan" }, { status: 404 });
    }
  }

  const exportFmt = req.nextUrl.searchParams.get("export")?.trim().toLowerCase() || "";
  if (exportFmt) {
    const safeSlug =
      record.title
        .replace(/[^\w\s-]+/g, "")
        .trim()
        .replace(/\s+/g, "_")
        .slice(0, 60) || safeId;

    if (exportFmt === "md") {
      const md = buildMeetingMarkdown(record);
      return new NextResponse(md, {
        status: 200,
        headers: {
          "Content-Type": "text/markdown; charset=utf-8",
          "Content-Disposition": `attachment; filename="${safeSlug}.md"`,
          "Cache-Control": "no-store",
        },
      });
    }
    if (exportFmt === "srt") {
      const srt = buildSrtExport(record);
      return new NextResponse(srt, {
        status: 200,
        headers: {
          "Content-Type": "application/x-subrip; charset=utf-8",
          "Content-Disposition": `attachment; filename="${safeSlug}.srt"`,
          "Cache-Control": "no-store",
        },
      });
    }
    if (exportFmt === "vtt") {
      const vtt = buildVttExport(record);
      return new NextResponse(vtt, {
        status: 200,
        headers: {
          "Content-Type": "text/vtt; charset=utf-8",
          "Content-Disposition": `attachment; filename="${safeSlug}.vtt"`,
          "Cache-Control": "no-store",
        },
      });
    }
    if (exportFmt === "json") {
      const dto = toPublicMeetingDto(record);
      return new NextResponse(JSON.stringify(dto, null, 2), {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": `attachment; filename="${safeSlug}.json"`,
          "Cache-Control": "no-store",
        },
      });
    }
    return NextResponse.json({ error: "format ekspor tidak didukung" }, { status: 400 });
  }

  return NextResponse.json(toPublicMeetingDto(record));
}

export async function PATCH(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "belum login" }, { status: 401 });

  const { id } = await context.params;
  const safeId = sanitizeMeetingId(id);
  if (!safeId) {
    return NextResponse.json({ error: "ID rapat tidak sah" }, { status: 400 });
  }

  const loaded = await loadAuthorizedMeeting(safeId, userId);
  if ("error" in loaded) {
    return NextResponse.json({ error: loaded.error }, { status: loaded.status });
  }
  if (!loaded.canEdit) {
    return NextResponse.json({ error: "hanya editor atau pemilik yang boleh mengubah" }, { status: 403 });
  }

  let body: Record<string, unknown>;
  try {
    const raw = await readBodyWithLimit(req, MAX_PATCH_BYTES);
    const parsed = JSON.parse(raw.toString("utf8")) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return NextResponse.json({ error: "payload JSON tidak valid" }, { status: 400 });
    }
    body = parsed as Record<string, unknown>;
  } catch (err: unknown) {
    if (err instanceof PayloadTooLargeError) {
      return NextResponse.json({ error: "payload terlalu besar (maks 5 MB)" }, { status: 413 });
    }
    return NextResponse.json({ error: "gagal membaca JSON" }, { status: 400 });
  }

  const next: NotulenRecord = {
    ...loaded.record,
    ownerId: loaded.ownerId || userId,
  };

  if (typeof body.title === "string") {
    const cleanTitle = body.title.trim().slice(0, 120);
    if (!cleanTitle) {
      return NextResponse.json({ error: "judul tidak boleh kosong" }, { status: 400 });
    }
    next.title = cleanTitle;
  }

  if (body.speakerLabels !== undefined) {
    if (body.speakerLabels === null) {
      delete next.speakerLabels;
    } else if (typeof body.speakerLabels === "object" && !Array.isArray(body.speakerLabels)) {
      const parsedLabels = parseSpeakerLabels(body.speakerLabels);
      if (parsedLabels) next.speakerLabels = parsedLabels;
      else delete next.speakerLabels;
    } else {
      return NextResponse.json({ error: "speakerLabels harus berupa objek" }, { status: 400 });
    }
  }

  if (body.segments !== undefined) {
    const parsedSegs = parseEditableSegments(body.segments);
    if (!parsedSegs) {
      return NextResponse.json({ error: "segments tidak valid" }, { status: 400 });
    }
    next.segments = parsedSegs;
    if (typeof body.transcriptText !== "string" && typeof body.transcript !== "string") {
      next.transcript = parsedSegs.map((s) => s.text).join(" ").trim();
    }
  }

  const rawTranscript =
    typeof body.transcriptText === "string"
      ? body.transcriptText
      : typeof body.transcript === "string"
        ? body.transcript
        : undefined;
  if (rawTranscript !== undefined) {
    const cleanTranscript = rawTranscript.trim();
    if (cleanTranscript.length < 1) {
      return NextResponse.json({ error: "transkrip tidak boleh kosong" }, { status: 400 });
    }
    next.transcript = cleanTranscript;
    if (body.segments === undefined && next.segments.length === 0) {
      next.segments = buildFallbackSegments(cleanTranscript, next.duration);
    }
  }

  const rawSummary =
    typeof body.summaryMarkdown === "string"
      ? body.summaryMarkdown
      : typeof body.summary === "string"
        ? body.summary
        : undefined;
  if (rawSummary !== undefined) {
    next.summary = rawSummary.trim();
  }

  if (typeof body.momStyle === "string") {
    next.momStyle = normalizeMomStyle(body.momStyle);
  }

  if (body.projectId !== undefined) {
    if (body.projectId === null || body.projectId === "") {
      next.projectId = null;
    } else if (typeof body.projectId === "string" && isUuid(body.projectId.trim())) {
      const targetPid = body.projectId.trim();
      try {
        await assertProjectEditor(targetPid);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : "akses project ditolak";
        return NextResponse.json({ error: msg }, { status: 403 });
      }
      next.projectId = targetPid;
    } else {
      return NextResponse.json({ error: "projectId tidak valid" }, { status: 400 });
    }
  }

  if (body.action === "add_highlight") {
    const sec =
      typeof body.sec === "number" && Number.isFinite(body.sec) && body.sec >= 0
        ? roundSec(body.sec)
        : 0;
    const tag =
      typeof body.tag === "string" && body.tag.trim()
        ? body.tag.trim().slice(0, 40)
        : "Highlight";
    const note = typeof body.note === "string" ? body.note.trim().slice(0, 500) : "";
    const hlId = crypto.randomBytes(6).toString("hex");
    let imagePath: string | undefined;

    if (typeof body.imageDataUrl === "string" && body.imageDataUrl.trim()) {
      const m = /^data:image\/(png|jpeg|jpg);base64,([A-Za-z0-9+/=\s]+)$/i.exec(
        body.imageDataUrl.trim(),
      );
      if (!m) {
        return NextResponse.json({ error: "gambar harus data URL PNG atau JPEG" }, { status: 400 });
      }
      const imgBuf = Buffer.from(m[2].replace(/\s+/g, ""), "base64");
      if (imgBuf.length === 0) {
        return NextResponse.json({ error: "data gambar kosong" }, { status: 400 });
      }
      if (imgBuf.length > MAX_HIGHLIGHT_IMAGE_BYTES) {
        return NextResponse.json({ error: "ukuran gambar maks 3 MB" }, { status: 413 });
      }
      const detectedExt = detectImageMagic(imgBuf);
      if (!detectedExt) {
        return NextResponse.json({ error: "isi gambar bukan PNG/JPEG valid" }, { status: 415 });
      }
      const fileName = `${safeId}-hl-${hlId}.${detectedExt}`;
      const absImgPath = path.join(getMeetingsDir(), fileName);
      await writeFile(absImgPath, imgBuf);
      imagePath = `/api/meeting/${safeId}?highlightImage=${encodeURIComponent(fileName)}`;
    }

    const newItem: MeetingHighlight = {
      id: hlId,
      sec,
      tag,
      note,
      ...(imagePath ? { imagePath } : {}),
    };
    next.highlights = [...(next.highlights ?? []), newItem].slice(-100);
  } else if (body.action === "remove_highlight" && typeof body.highlightId === "string") {
    const targetHlId = body.highlightId.trim();
    const existingList = next.highlights ?? [];
    const removed = existingList.find((h) => h.id === targetHlId);
    if (removed?.imagePath) {
      const m = /highlightImage=([a-zA-Z0-9._-]+)/.exec(removed.imagePath);
      if (m && m[1].startsWith(`${safeId}-hl-`)) {
        await unlink(path.join(getMeetingsDir(), path.basename(m[1]))).catch(() => {});
      }
    }
    next.highlights = existingList.filter((h) => h.id !== targetHlId);
  } else if (body.highlights !== undefined) {
    if (body.highlights === null) {
      delete next.highlights;
    } else if (Array.isArray(body.highlights)) {
      next.highlights = parseHighlights(body.highlights) ?? [];
    } else {
      return NextResponse.json({ error: "highlights harus berupa array" }, { status: 400 });
    }
  }

  if (typeof body.shareEnabled === "boolean") {
    next.shareEnabled = body.shareEnabled;
    if (body.shareEnabled && (!next.shareToken || body.regenerateShareToken === true)) {
      next.shareToken = crypto.randomBytes(18).toString("base64url");
    }
  }

  next.occupancy = computeSpeakerOccupancy(next.segments, next.speakerLabels);

  const saved = await saveNotulenRecord(next);
  await syncMeetingToDb(saved);

  if (saved.noteId && loaded.ownerId) {
    const noteUpdate: { title?: string; aiSummary?: string; projectId?: string | null } = {};
    if (typeof body.title === "string") noteUpdate.title = saved.title;
    if (rawSummary !== undefined) noteUpdate.aiSummary = saved.summary;
    if (body.projectId !== undefined) noteUpdate.projectId = saved.projectId ?? null;
    if (Object.keys(noteUpdate).length > 0) {
      await prisma.note
        .updateMany({
          where: { id: saved.noteId, userId: loaded.ownerId },
          data: noteUpdate,
        })
        .catch(() => {});
    }
  }

  return NextResponse.json(toPublicMeetingDto(saved));
}

export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "belum login" }, { status: 401 });

  const { id } = await context.params;
  const safeId = sanitizeMeetingId(id);
  if (!safeId) {
    return NextResponse.json({ error: "ID rapat tidak sah" }, { status: 400 });
  }

  const loaded = await loadAuthorizedMeeting(safeId, userId);
  if ("error" in loaded) {
    return NextResponse.json({ error: loaded.error }, { status: loaded.status });
  }

  const body = (await req.json().catch(() => null)) as {
    action?: unknown;
    title?: unknown;
    markdown?: unknown;
  } | null;

  if (!body || body.action !== "export_gdocs") {
    return NextResponse.json({ error: "aksi tidak didukung" }, { status: 400 });
  }

  const exportTitle =
    typeof body.title === "string" && body.title.trim()
      ? body.title.trim().slice(0, 180)
      : loaded.record.title;
  const markdown =
    typeof body.markdown === "string" && body.markdown.trim()
      ? body.markdown
      : buildMeetingMarkdown(loaded.record);

  try {
    const exported = await exportMarkdownToGoogleDoc(userId, exportTitle, markdown);
    await recordUsage({
      userId,
      category: "DOC_EXPORT",
      provider: "google_docs",
      units: 1,
      meta: { meetingId: safeId, fileId: exported.fileId },
    });
    return NextResponse.json(exported);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Gagal mengekspor ke Google Docs.";
    const status = msg.toLowerCase().includes("belum terhubung") ? 400 : 503;
    return NextResponse.json({ error: msg }, { status });
  }
}

export async function DELETE(_req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "belum login" }, { status: 401 });

  const { id } = await context.params;
  const safeId = sanitizeMeetingId(id);
  if (!safeId) {
    return NextResponse.json({ error: "ID rapat tidak sah" }, { status: 400 });
  }

  const loaded = await loadAuthorizedMeeting(safeId, userId);
  if ("error" in loaded) {
    return NextResponse.json({ error: loaded.error }, { status: loaded.status });
  }

  let allowedToDelete = loaded.canDelete;
  if (!allowedToDelete && loaded.record.projectId) {
    try {
      await assertProjectOwner(loaded.record.projectId);
      allowedToDelete = true;
    } catch {
      allowedToDelete = false;
    }
  }

  if (!allowedToDelete) {
    return NextResponse.json({ error: "hanya pemilik yang boleh menghapus rapat" }, { status: 403 });
  }

  await prisma.meeting.deleteMany({ where: { id: safeId } }).catch(() => {});
  await deleteLocalMeetingFiles(safeId);

  return NextResponse.json({ ok: true, id: safeId });
}
