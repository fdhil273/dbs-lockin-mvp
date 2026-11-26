import { existsSync, mkdirSync, statSync } from "node:fs";
import { readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { getUploadsRoot } from "@/lib/uploads";

export type NotulenWord = { w: string; s: number; e: number };

export type NotulenSegment = {
  id: number;
  speaker?: number | null;
  start: number;
  end: number;
  text: string;
  words: NotulenWord[];
};

export type NotulenRecord = {
  id: string;
  ownerId?: string;
  title: string;
  sourceTitle?: string;
  mode: "online" | "offline";
  createdAt: string;
  duration: number;
  audioUrl: string;
  summary: string;
  transcript: string;
  segments: NotulenSegment[];
  createdTasks: Array<{ id: string; title: string; quadrant: string; dueDate: string | null }>;
  createdEvents: Array<{ id: string; title: string; dueDate: string | null }>;
};

export const MEETING_MARKER_PREFIX = "<!-- lockin-meeting:";

const MEETING_ID_RE = /^[a-zA-Z0-9_-]{4,64}$/;
const MEETING_MARKER_RE = /<!--\s*lockin-meeting:([a-zA-Z0-9_-]+)\s*-->/;

const AUDIO_MIME_MAP = {
  webm: "audio/webm",
  ogg: "audio/ogg",
  m4a: "audio/mp4",
  mp4: "audio/mp4",
  wav: "audio/wav",
  mp3: "audio/mpeg",
} as const;

type AudioExt = keyof typeof AUDIO_MIME_MAP;

const AUDIO_EXT_ORDER: AudioExt[] = ["webm", "ogg", "m4a", "mp4", "wav", "mp3"];

const AUDIO_EXT_ALIASES: Record<string, AudioExt> = {
  webm: "webm",
  weba: "webm",
  ogg: "ogg",
  oga: "ogg",
  opus: "ogg",
  m4a: "m4a",
  mp4: "mp4",
  wav: "wav",
  wave: "wav",
  mp3: "mp3",
  mpeg: "mp3",
  mpga: "mp3",
};

function isFiniteNonNeg(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v) && v >= 0;
}

function roundSec(v: number): number {
  return Math.round(v * 1000) / 1000;
}

function normalizeAudioExt(ext: string): AudioExt {
  const clean = String(ext || "").trim().toLowerCase().replace(/^\./, "");
  if (!clean) return "webm";
  const mapped = AUDIO_EXT_ALIASES[clean];
  if (!mapped) throw new Error(`Unsupported audio extension: ${clean}`);
  return mapped;
}

/**
 * Validates a meeting ID against `/^[a-zA-Z0-9_-]{4,64}$/` and rejects traversal.
 */
export function sanitizeMeetingId(id: unknown): string | null {
  if (typeof id !== "string") return null;
  if (id.includes("..") || id.includes("/") || id.includes("\\")) return null;
  return MEETING_ID_RE.test(id) ? id : null;
}

/**
 * Returns `<uploadsRoot>/meetings`, creating the directory if missing.
 */
export function getMeetingsDir(): string {
  const dir = path.join(getUploadsRoot(), "meetings");
  mkdirSync(dir, { recursive: true });
  return dir;
}

/**
 * Persists a meeting audio file as `<meetingsDir>/<meetingId>.<ext>`.
 */
export async function saveMeetingAudio(
  meetingId: string,
  buf: Buffer | Uint8Array,
  ext = "webm",
): Promise<{ absPath: string; ext: AudioExt; mime: string }> {
  const safeId = sanitizeMeetingId(meetingId);
  if (!safeId) throw new Error("Invalid meeting ID");

  const safeExt = normalizeAudioExt(ext);
  const absPath = path.join(getMeetingsDir(), `${safeId}.${safeExt}`);
  const bytes = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  await writeFile(absPath, bytes);
  return { absPath, ext: safeExt, mime: AUDIO_MIME_MAP[safeExt] };
}

/**
 * Finds an existing meeting audio file for `meetingId` across supported audio extensions.
 */
export function findMeetingAudioFile(
  meetingId: string,
): { absPath: string; ext: AudioExt; mime: string } | null {
  const safeId = sanitizeMeetingId(meetingId);
  if (!safeId) return null;

  const dir = getMeetingsDir();
  for (const ext of AUDIO_EXT_ORDER) {
    const absPath = path.join(dir, `${safeId}.${ext}`);
    if (!existsSync(absPath)) continue;
    try {
      const st = statSync(absPath);
      if (st.isFile() && st.size > 0) {
        return { absPath, ext, mime: AUDIO_MIME_MAP[ext] };
      }
    } catch {
      // Ignore transient filesystem error and continue scanning other extensions.
    }
  }
  return null;
}

function parseWord(raw: unknown): NotulenWord | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.w !== "string" || !isFiniteNonNeg(obj.s) || !isFiniteNonNeg(obj.e)) return null;
  return { w: obj.w, s: obj.s, e: obj.e };
}

function parseSegment(raw: unknown): NotulenSegment | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (
    typeof obj.id !== "number" ||
    !Number.isFinite(obj.id) ||
    !isFiniteNonNeg(obj.start) ||
    !isFiniteNonNeg(obj.end) ||
    typeof obj.text !== "string" ||
    !Array.isArray(obj.words)
  ) {
    return null;
  }
  if (
    obj.speaker !== undefined &&
    obj.speaker !== null &&
    (typeof obj.speaker !== "number" || !Number.isFinite(obj.speaker))
  ) {
    return null;
  }
  const words: NotulenWord[] = [];
  for (const wRaw of obj.words) {
    const word = parseWord(wRaw);
    if (!word) return null;
    words.push(word);
  }
  return {
    id: obj.id,
    speaker: obj.speaker === undefined ? null : obj.speaker,
    start: obj.start,
    end: obj.end,
    text: obj.text,
    words,
  };
}

function parseNotulenRecord(raw: unknown, expectedId?: string): NotulenRecord | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;

  const id = sanitizeMeetingId(obj.id);
  if (!id || (expectedId && id !== expectedId)) return null;
  if (typeof obj.title !== "string" || !obj.title.trim()) return null;
  if (obj.mode !== "online" && obj.mode !== "offline") return null;
  if (typeof obj.createdAt !== "string" || !obj.createdAt.trim()) return null;
  if (!isFiniteNonNeg(obj.duration)) return null;
  if (typeof obj.audioUrl !== "string") return null;
  if (typeof obj.summary !== "string") return null;
  if (typeof obj.transcript !== "string") return null;
  if (!Array.isArray(obj.segments) || !Array.isArray(obj.createdTasks) || !Array.isArray(obj.createdEvents)) {
    return null;
  }

  const segments: NotulenSegment[] = [];
  for (const segRaw of obj.segments) {
    const seg = parseSegment(segRaw);
    if (!seg) return null;
    segments.push(seg);
  }

  const createdTasks: NotulenRecord["createdTasks"] = [];
  for (const tRaw of obj.createdTasks) {
    if (!tRaw || typeof tRaw !== "object" || Array.isArray(tRaw)) return null;
    const t = tRaw as Record<string, unknown>;
    if (
      typeof t.id !== "string" ||
      typeof t.title !== "string" ||
      typeof t.quadrant !== "string" ||
      (t.dueDate !== null && typeof t.dueDate !== "string")
    ) {
      return null;
    }
    createdTasks.push({ id: t.id, title: t.title, quadrant: t.quadrant, dueDate: t.dueDate });
  }

  const createdEvents: NotulenRecord["createdEvents"] = [];
  for (const eRaw of obj.createdEvents) {
    if (!eRaw || typeof eRaw !== "object" || Array.isArray(eRaw)) return null;
    const ev = eRaw as Record<string, unknown>;
    if (
      typeof ev.id !== "string" ||
      typeof ev.title !== "string" ||
      (ev.dueDate !== null && typeof ev.dueDate !== "string")
    ) {
      return null;
    }
    createdEvents.push({ id: ev.id, title: ev.title, dueDate: ev.dueDate });
  }

  let ownerId: string | undefined;
  if (obj.ownerId !== undefined && obj.ownerId !== null) {
    if (typeof obj.ownerId !== "string" || !obj.ownerId.trim()) return null;
    ownerId = obj.ownerId.trim();
  }

  const sourceTitle =
    typeof obj.sourceTitle === "string" && obj.sourceTitle.trim() ? obj.sourceTitle.trim() : undefined;

  return {
    id,
    ...(ownerId ? { ownerId } : {}),
    title: obj.title,
    ...(sourceTitle ? { sourceTitle } : {}),
    mode: obj.mode,
    createdAt: obj.createdAt,
    duration: obj.duration,
    audioUrl: obj.audioUrl,
    summary: obj.summary,
    transcript: obj.transcript,
    segments,
    createdTasks,
    createdEvents,
  };
}

/**
 * Atomically writes a validated `NotulenRecord` JSON file to `<meetingsDir>/<id>.json`.
 */
export async function saveNotulenRecord(record: NotulenRecord): Promise<NotulenRecord> {
  const validated = parseNotulenRecord(record);
  if (!validated) throw new Error("Invalid notulen record");

  const dir = getMeetingsDir();
  const targetPath = path.join(dir, `${validated.id}.json`);
  const tmpPath = path.join(dir, `${validated.id}.${process.pid}.${Date.now()}.tmp`);
  await writeFile(tmpPath, JSON.stringify(validated, null, 2), "utf8");
  await rename(tmpPath, targetPath);
  return validated;
}

/**
 * Loads and schema-validates a `NotulenRecord` by `meetingId`, returning `null` if missing or invalid.
 */
export async function getNotulenRecord(meetingId: string): Promise<NotulenRecord | null> {
  const safeId = sanitizeMeetingId(meetingId);
  if (!safeId) return null;

  const targetPath = path.join(getMeetingsDir(), `${safeId}.json`);
  try {
    const raw = await readFile(targetPath, "utf8");
    return parseNotulenRecord(JSON.parse(raw), safeId);
  } catch {
    return null;
  }
}

/**
 * Extracts a sanitized meeting ID from a note's `<!-- lockin-meeting:<id> -->` HTML marker.
 */
export function extractMeetingIdFromNote(content: string | null | undefined): string | null {
  if (typeof content !== "string" || !content) return null;
  const match = MEETING_MARKER_RE.exec(content);
  return match ? sanitizeMeetingId(match[1]) : null;
}

/**
 * Builds sentence/chunk segments with word tokens when word-level STT timestamps are unavailable.
 */
export function buildFallbackSegments(transcript: string, duration = 0): NotulenSegment[] {
  const clean = String(transcript || "").trim();
  if (!clean) return [];

  const chunks: string[] = [];
  for (const line of clean.split(/\r?\n+/)) {
    const trimmedLine = line.trim();
    if (!trimmedLine) continue;
    for (const sentence of trimmedLine.split(/(?<=[.!?])\s+/)) {
      const words = sentence.trim().split(/\s+/).filter(Boolean);
      if (words.length === 0) continue;
      for (let i = 0; i < words.length; i += 20) {
        chunks.push(words.slice(i, i + 20).join(" "));
      }
    }
  }

  if (chunks.length === 0) return [];

  const totalDur = Number.isFinite(duration) && duration > 0 ? duration : 0;
  const totalWeight = chunks.reduce((sum, c) => sum + c.length, 0) || 1;
  let cursor = 0;

  return chunks.map((text, idx) => {
    const segDur = totalDur > 0 ? (text.length / totalWeight) * totalDur : 0;
    const segStart = roundSec(cursor);
    const segEnd = roundSec(idx === chunks.length - 1 ? totalDur : cursor + segDur);
    cursor = segEnd;

    const tokens = text.split(/\s+/).filter(Boolean);
    const tokenWeight = tokens.reduce((sum, w) => sum + w.length + 1, 0) || 1;
    let wCursor = segStart;
    const words: NotulenWord[] = tokens.map((w, wIdx) => {
      const wDur = segEnd > segStart ? ((w.length + 1) / tokenWeight) * (segEnd - segStart) : 0;
      const s = roundSec(wCursor);
      const e = roundSec(wIdx === tokens.length - 1 ? segEnd : wCursor + wDur);
      wCursor = e;
      return { w, s, e };
    });

    return {
      id: idx,
      speaker: null,
      start: segStart,
      end: segEnd,
      text,
      words,
    };
  });
}
