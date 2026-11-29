import { existsSync, mkdirSync, statSync } from "node:fs";
import { readdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { prisma } from "@/lib/prisma";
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

export type MeetingHighlight = {
  id: string;
  sec: number;
  tag: string;
  note: string;
  imagePath?: string;
};

export type SpeakerOccupancy = {
  speaker: string;
  label: string;
  seconds: number;
  words: number;
  percent: number;
};

export const VALID_MOM_STYLES = ["formal", "executive", "standup", "lecture", "brief"] as const;
export type MomStyle = (typeof VALID_MOM_STYLES)[number];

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
  speakerLabels?: Record<string, string>;
  highlights?: MeetingHighlight[];
  occupancy?: SpeakerOccupancy[];
  momStyle?: string;
  projectId?: string | null;
  noteId?: string | null;
  language?: string;
  shareToken?: string | null;
  shareEnabled?: boolean;
};

export const MEETING_MARKER_PREFIX = "<!-- lockin-meeting:";

const MEETING_ID_RE = /^[a-zA-Z0-9_-]{4,64}$/;
const MEETING_MARKER_RE = /<!--\s*lockin-meeting:([a-zA-Z0-9_-]+)\s*-->/;
const MOM_STYLE_SET = new Set<string>(VALID_MOM_STYLES);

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
 * Normalizes a MoM style identifier to one of the supported style presets.
 */
export function normalizeMomStyle(raw: unknown): MomStyle {
  const clean = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  return MOM_STYLE_SET.has(clean) ? (clean as MomStyle) : "formal";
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

/**
 * Resolves a human-friendly speaker label from `speakerLabels` or falls back to `Speaker N`.
 */
export function resolveSpeakerLabel(
  speaker: number | string | null | undefined,
  speakerLabels?: Record<string, string>,
): string {
  if (speaker === null || speaker === undefined || speaker === "") {
    const fallback = speakerLabels?.["0"]?.trim();
    return fallback || "Speaker 1";
  }
  const key = String(speaker).trim();
  const custom = speakerLabels?.[key]?.trim();
  if (custom) return custom;
  const num = Number(key);
  if (Number.isInteger(num) && num >= 0) {
    return `Speaker ${num + 1}`;
  }
  return key === "unknown" ? "Speaker" : key;
}

/**
 * Deterministically computes speaking duration, word count, and share percentage per speaker.
 */
export function computeSpeakerOccupancy(
  segments: NotulenSegment[],
  speakerLabels?: Record<string, string>,
): SpeakerOccupancy[] {
  if (!Array.isArray(segments) || segments.length === 0) return [];

  const hasExplicitSpeakers = segments.some(
    (s) => typeof s.speaker === "number" && Number.isFinite(s.speaker),
  );

  const buckets = new Map<string, { seconds: number; words: number }>();

  for (const seg of segments) {
    const key =
      typeof seg.speaker === "number" && Number.isFinite(seg.speaker)
        ? String(seg.speaker)
        : hasExplicitSpeakers
          ? "unknown"
          : "0";

    const dur =
      isFiniteNonNeg(seg.start) && isFiniteNonNeg(seg.end) && seg.end >= seg.start
        ? seg.end - seg.start
        : 0;
    const wordCount =
      Array.isArray(seg.words) && seg.words.length > 0
        ? seg.words.length
        : String(seg.text || "").trim().split(/\s+/).filter(Boolean).length;

    const prev = buckets.get(key) ?? { seconds: 0, words: 0 };
    prev.seconds += dur;
    prev.words += wordCount;
    buckets.set(key, prev);
  }

  let totalSeconds = 0;
  let totalWords = 0;
  for (const b of buckets.values()) {
    totalSeconds += b.seconds;
    totalWords += b.words;
  }

  const rows: SpeakerOccupancy[] = [];
  for (const [speaker, b] of buckets.entries()) {
    const rawPct =
      totalSeconds > 0
        ? (b.seconds / totalSeconds) * 100
        : totalWords > 0
          ? (b.words / totalWords) * 100
          : 0;

    rows.push({
      speaker,
      label: resolveSpeakerLabel(speaker, speakerLabels),
      seconds: Math.round(b.seconds * 100) / 100,
      words: b.words,
      percent: Math.round(rawPct * 10) / 10,
    });
  }

  rows.sort((a, b) => {
    if (b.seconds !== a.seconds) return b.seconds - a.seconds;
    if (b.words !== a.words) return b.words - a.words;
    return a.speaker.localeCompare(b.speaker);
  });

  return rows;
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

/**
 * Sanitizes a speakerLabels dictionary (`{ "0": "Budi", "1": "Ani" }`).
 */
export function parseSpeakerLabels(raw: unknown): Record<string, string> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const entries = Object.entries(raw as Record<string, unknown>);
  const out: Record<string, string> = {};
  for (const [k, v] of entries) {
    const cleanKey = k.trim().slice(0, 32);
    const cleanVal = typeof v === "string" ? v.trim().slice(0, 80) : "";
    if (!cleanKey || !cleanVal) continue;
    out[cleanKey] = cleanVal;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Sanitizes an array of meeting highlights (`{ id, sec, tag, note, imagePath? }`).
 */
export function parseHighlights(raw: unknown): MeetingHighlight[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: MeetingHighlight[] = [];
  for (const item of raw.slice(0, 100)) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const id = typeof obj.id === "string" && obj.id.trim() ? obj.id.trim().slice(0, 64) : "";
    const sec = isFiniteNonNeg(obj.sec) ? roundSec(obj.sec) : 0;
    const tag = typeof obj.tag === "string" && obj.tag.trim() ? obj.tag.trim().slice(0, 40) : "Highlight";
    const note = typeof obj.note === "string" ? obj.note.trim().slice(0, 500) : "";
    const imagePath =
      typeof obj.imagePath === "string" && obj.imagePath.trim()
        ? obj.imagePath.trim().slice(0, 300)
        : undefined;
    if (!id) continue;
    out.push({ id, sec, tag, note, ...(imagePath ? { imagePath } : {}) });
  }
  return out;
}

function parseOccupancy(raw: unknown): SpeakerOccupancy[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: SpeakerOccupancy[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    if (
      typeof obj.speaker !== "string" ||
      typeof obj.label !== "string" ||
      !isFiniteNonNeg(obj.seconds) ||
      !isFiniteNonNeg(obj.words) ||
      !isFiniteNonNeg(obj.percent)
    ) {
      continue;
    }
    out.push({
      speaker: obj.speaker,
      label: obj.label,
      seconds: obj.seconds,
      words: obj.words,
      percent: obj.percent,
    });
  }
  return out;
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
  const speakerLabels = parseSpeakerLabels(obj.speakerLabels);
  const highlights = parseHighlights(obj.highlights);
  const occupancy =
    parseOccupancy(obj.occupancy) ??
    (segments.length > 0 ? computeSpeakerOccupancy(segments, speakerLabels) : undefined);
  const momStyle =
    typeof obj.momStyle === "string" && obj.momStyle.trim()
      ? normalizeMomStyle(obj.momStyle)
      : undefined;
  const projectId =
    obj.projectId === null
      ? null
      : typeof obj.projectId === "string" && obj.projectId.trim()
        ? obj.projectId.trim()
        : undefined;
  const noteId =
    obj.noteId === null
      ? null
      : typeof obj.noteId === "string" && obj.noteId.trim()
        ? obj.noteId.trim()
        : undefined;
  const language =
    typeof obj.language === "string" && obj.language.trim() ? obj.language.trim() : undefined;
  const shareToken =
    obj.shareToken === null
      ? null
      : typeof obj.shareToken === "string" && obj.shareToken.trim()
        ? obj.shareToken.trim()
        : undefined;
  const shareEnabled =
    typeof obj.shareEnabled === "boolean" ? obj.shareEnabled : undefined;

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
    ...(speakerLabels ? { speakerLabels } : {}),
    ...(highlights ? { highlights } : {}),
    ...(occupancy ? { occupancy } : {}),
    ...(momStyle ? { momStyle } : {}),
    ...(projectId !== undefined ? { projectId } : {}),
    ...(noteId !== undefined ? { noteId } : {}),
    ...(language ? { language } : {}),
    ...(shareToken !== undefined ? { shareToken } : {}),
    ...(shareEnabled !== undefined ? { shareEnabled } : {}),
  };
}

function safeJsonParse<T>(raw: string | null | undefined): T | undefined {
  if (!raw || typeof raw !== "string") return undefined;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return undefined;
  }
}

/**
 * Persists a meeting's metadata, transcript, segments, labels, highlights, and occupancy
 * into PostgreSQL via `prisma.meeting.upsert`.
 */
export async function syncMeetingToDb(
  record: NotulenRecord,
  extra?: {
    audioMime?: string | null;
    language?: string;
    noteId?: string | null;
  },
): Promise<void> {
  if (!record.ownerId) return;

  const occupancy =
    record.occupancy ?? computeSpeakerOccupancy(record.segments, record.speakerLabels);
  const audioFile = findMeetingAudioFile(record.id);
  const resolvedAudioMime = extra?.audioMime ?? audioFile?.mime ?? null;
  const resolvedLanguage = extra?.language ?? record.language ?? "multi";
  const resolvedNoteId = extra?.noteId !== undefined ? extra.noteId : (record.noteId ?? null);
  const resolvedMomStyle = normalizeMomStyle(record.momStyle);
  const resolvedShareToken =
    typeof record.shareToken === "string" && record.shareToken.trim()
      ? record.shareToken.trim()
      : null;

  await prisma.meeting.upsert({
    where: { id: record.id },
    create: {
      id: record.id,
      userId: record.ownerId,
      projectId: record.projectId ?? null,
      noteId: resolvedNoteId,
      title: record.title.slice(0, 200),
      summaryMarkdown: record.summary,
      momStyle: resolvedMomStyle,
      transcriptText: record.transcript,
      segmentsJson: JSON.stringify(record.segments),
      speakerLabelsJson: record.speakerLabels ? JSON.stringify(record.speakerLabels) : null,
      highlightsJson: record.highlights ? JSON.stringify(record.highlights) : null,
      occupancyJson: occupancy.length > 0 ? JSON.stringify(occupancy) : null,
      audioPath: record.audioUrl || null,
      audioMime: resolvedAudioMime,
      durationSec: record.duration,
      language: resolvedLanguage,
      sourceTitle: record.sourceTitle ?? null,
      shareToken: resolvedShareToken,
      shareEnabled: Boolean(record.shareEnabled),
    },
    update: {
      projectId: record.projectId ?? null,
      ...(resolvedNoteId !== null ? { noteId: resolvedNoteId } : {}),
      title: record.title.slice(0, 200),
      summaryMarkdown: record.summary,
      momStyle: resolvedMomStyle,
      transcriptText: record.transcript,
      segmentsJson: JSON.stringify(record.segments),
      speakerLabelsJson: record.speakerLabels ? JSON.stringify(record.speakerLabels) : null,
      highlightsJson: record.highlights ? JSON.stringify(record.highlights) : null,
      occupancyJson: occupancy.length > 0 ? JSON.stringify(occupancy) : null,
      audioPath: record.audioUrl || null,
      ...(resolvedAudioMime !== null ? { audioMime: resolvedAudioMime } : {}),
      durationSec: record.duration,
      language: resolvedLanguage,
      sourceTitle: record.sourceTitle ?? null,
      shareToken: resolvedShareToken,
      shareEnabled: Boolean(record.shareEnabled),
    },
  });
}

/**
 * Atomically writes a validated `NotulenRecord` JSON file to `<meetingsDir>/<id>.json`
 * and syncs metadata into PostgreSQL `Meeting` when `ownerId` is present.
 */
export async function saveNotulenRecord(record: NotulenRecord): Promise<NotulenRecord> {
  const validated = parseNotulenRecord(record);
  if (!validated) throw new Error("Invalid notulen record");

  const dir = getMeetingsDir();
  const targetPath = path.join(dir, `${validated.id}.json`);
  const tmpPath = path.join(dir, `${validated.id}.${process.pid}.${Date.now()}.tmp`);
  await writeFile(tmpPath, JSON.stringify(validated, null, 2), "utf8");
  await rename(tmpPath, targetPath);

  if (validated.ownerId) {
    try {
      await syncMeetingToDb(validated);
    } catch (err) {
      console.warn(
        "[meeting-store] gagal sinkron ke DB Meeting:",
        err instanceof Error ? err.message : "unknown error",
      );
    }
  }

  return validated;
}

/**
 * Converts a PostgreSQL `Meeting` row into a `NotulenRecord` fallback when disk JSON is missing.
 */
export async function getNotulenRecordFromDb(meetingId: string): Promise<NotulenRecord | null> {
  const safeId = sanitizeMeetingId(meetingId);
  if (!safeId) return null;

  try {
    const row = await prisma.meeting.findUnique({ where: { id: safeId } });
    if (!row) return null;

    const rawSegments = safeJsonParse<unknown[]>(row.segmentsJson);
    const segments: NotulenSegment[] = [];
    if (Array.isArray(rawSegments)) {
      for (const s of rawSegments) {
        const parsed = parseSegment(s);
        if (parsed) segments.push(parsed);
      }
    }

    const speakerLabels = parseSpeakerLabels(safeJsonParse<unknown>(row.speakerLabelsJson));
    const highlights = parseHighlights(safeJsonParse<unknown>(row.highlightsJson));
    const occupancy =
      parseOccupancy(safeJsonParse<unknown>(row.occupancyJson)) ??
      computeSpeakerOccupancy(segments, speakerLabels);

    return {
      id: row.id,
      ownerId: row.userId,
      title: row.title,
      ...(row.sourceTitle ? { sourceTitle: row.sourceTitle } : {}),
      mode: "offline",
      createdAt: row.createdAt.toISOString(),
      duration: Number.isFinite(row.durationSec) ? row.durationSec : 0,
      audioUrl: row.audioPath || "",
      summary: row.summaryMarkdown || "",
      transcript: row.transcriptText || "",
      segments,
      createdTasks: [],
      createdEvents: [],
      ...(speakerLabels ? { speakerLabels } : {}),
      ...(highlights ? { highlights } : {}),
      ...(occupancy.length > 0 ? { occupancy } : {}),
      momStyle: normalizeMomStyle(row.momStyle),
      projectId: row.projectId,
      noteId: row.noteId,
      language: row.language,
      shareToken: row.shareToken,
      shareEnabled: row.shareEnabled,
    };
  } catch {
    return null;
  }
}

/**
 * Loads and schema-validates a `NotulenRecord` by `meetingId` from disk, falling back to
 * PostgreSQL `Meeting` when the JSON file is absent.
 */
export async function getNotulenRecord(meetingId: string): Promise<NotulenRecord | null> {
  const safeId = sanitizeMeetingId(meetingId);
  if (!safeId) return null;

  const targetPath = path.join(getMeetingsDir(), `${safeId}.json`);
  try {
    const raw = await readFile(targetPath, "utf8");
    const parsed = parseNotulenRecord(JSON.parse(raw), safeId);
    if (parsed) return parsed;
  } catch {
    // Fall through to PostgreSQL Meeting lookup.
  }

  return getNotulenRecordFromDb(safeId);
}

/**
 * Deletes local disk artifacts (`<id>.json`, `<id>.<ext>`, and `<id>-hl-*`) for a meeting.
 */
export async function deleteLocalMeetingFiles(meetingId: string): Promise<void> {
  const safeId = sanitizeMeetingId(meetingId);
  if (!safeId) return;

  const dir = getMeetingsDir();
  const entries = await readdir(dir).catch(() => [] as string[]);
  const targets = entries.filter(
    (name) =>
      name === `${safeId}.json` ||
      name.startsWith(`${safeId}.`) ||
      name.startsWith(`${safeId}-hl-`),
  );

  await Promise.all(
    targets.map((name) => unlink(path.join(dir, name)).catch(() => {})),
  );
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

/**
 * Strips internal `ownerId` from a `NotulenRecord` before returning to API clients.
 */
export function toPublicNotulenRecord(record: NotulenRecord): Omit<NotulenRecord, "ownerId"> {
  const clone: NotulenRecord = { ...record };
  delete clone.ownerId;
  return clone;
}
