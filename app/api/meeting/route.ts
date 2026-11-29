import crypto from "node:crypto";
import { unlink } from "node:fs/promises";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import {
  invokeAiJson,
  parseAiJsonObject,
  stripMarkdownCodeFences,
} from "@/lib/ai-prompt";
import {
  formatJakartaDateTime,
  formatLocalYmd,
  invalidateTaskCachesForUsers,
  parseJakartaDate,
} from "@/lib/date-local";
import {
  MEETING_MARKER_PREFIX,
  type MeetingHighlight,
  type MomStyle,
  type NotulenRecord,
  type NotulenSegment,
  type NotulenWord,
  buildFallbackSegments,
  computeSpeakerOccupancy,
  findMeetingAudioFile,
  getNotulenRecord,
  normalizeMomStyle,
  parseHighlights,
  parseSpeakerLabels,
  sanitizeMeetingId,
  saveMeetingAudio,
  saveNotulenRecord,
  syncMeetingToDb,
  toPublicNotulenRecord,
} from "@/lib/meeting-store";
import { prisma } from "@/lib/prisma";
import {
  assertProjectAccess,
  assertProjectEditor,
  isUuid,
} from "@/lib/project-access";
import { checkAiQuota } from "@/lib/rate-limit";
import { PayloadTooLargeError, readBodyWithLimit } from "@/lib/read-body";
import { getSessionUserId } from "@/lib/session";
import { type TranscribeAudioResult, transcribeAudioBuffer } from "@/lib/stt";
import { recordUsage } from "@/lib/usage-ledger";

const VALID_QUADRANTS = new Set(["Q1", "Q2", "Q3", "Q4"]);
const MAX_AUDIO_BYTES = 100 * 1024 * 1024; // 100 MB
const MAX_MULTIPART_BYTES = MAX_AUDIO_BYTES + 2 * 1024 * 1024;
const MAX_JSON_BYTES = 2 * 1024 * 1024;
const SINGLE_PASS_MAX_CHARS = 12000;
const CHUNK_TARGET_CHARS = 10000;
const CHUNK_OVERLAP_CHARS = 500;
const MAP_CONCURRENCY = 3;

type CreatedTaskDto = {
  id: string;
  title: string;
  quadrant: string;
  dueDate: string | null;
  assigneeId?: string | null;
};

type CreatedEventDto = {
  id: string;
  title: string;
  dueDate: string | null;
};

type ProjectMemberInfo = {
  id: string;
  name: string;
  email: string;
};

type RawExtractedTask = {
  title: string;
  quadrant: string;
  dueDate: string | null;
  assigneeName?: string;
  assigneeEmail?: string;
};

type RawExtractedEvent = {
  title: string;
  date: string | null;
};

type MapChunkResult = {
  index: number;
  sectionSummary: string;
  keyPoints: string[];
  decisions: string[];
  tasks: RawExtractedTask[];
  events: RawExtractedEvent[];
};

function roundSec(n: number): number {
  return Math.round(n * 1000) / 1000;
}

async function readBlobWithLimit(blob: Blob, maxBytes: number): Promise<Buffer> {
  if (blob.size > maxBytes) {
    throw new PayloadTooLargeError("Audio file exceeds limit");
  }
  const reader = blob.stream().getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new PayloadTooLargeError("Audio file exceeds limit");
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total);
}

function detectAudioFormat(file: Blob): { ext: string; contentType: string } {
  const mime = String(file.type || "").split(";")[0].trim().toLowerCase();
  const byMime: Record<string, { ext: string; contentType: string }> = {
    "audio/webm": { ext: "webm", contentType: "audio/webm" },
    "video/webm": { ext: "webm", contentType: "audio/webm" },
    "audio/ogg": { ext: "ogg", contentType: "audio/ogg" },
    "application/ogg": { ext: "ogg", contentType: "audio/ogg" },
    "audio/mp4": { ext: "m4a", contentType: "audio/mp4" },
    "audio/x-m4a": { ext: "m4a", contentType: "audio/mp4" },
    "audio/m4a": { ext: "m4a", contentType: "audio/mp4" },
    "video/mp4": { ext: "mp4", contentType: "audio/mp4" },
    "audio/wav": { ext: "wav", contentType: "audio/wav" },
    "audio/wave": { ext: "wav", contentType: "audio/wav" },
    "audio/x-wav": { ext: "wav", contentType: "audio/wav" },
    "audio/mpeg": { ext: "mp3", contentType: "audio/mpeg" },
    "audio/mp3": { ext: "mp3", contentType: "audio/mpeg" },
  };
  if (mime && byMime[mime]) {
    if (mime === "audio/mp4" || mime === "video/mp4") {
      const name = "name" in file && typeof file.name === "string" ? file.name : "";
      if (path.extname(name).toLowerCase() === ".mp4") {
        return { ext: "mp4", contentType: "audio/mp4" };
      }
    }
    return byMime[mime];
  }

  const name = "name" in file && typeof file.name === "string" ? file.name : "";
  const fileExt = path.extname(name).toLowerCase();
  const byExt: Record<string, { ext: string; contentType: string }> = {
    ".webm": { ext: "webm", contentType: "audio/webm" },
    ".ogg": { ext: "ogg", contentType: "audio/ogg" },
    ".m4a": { ext: "m4a", contentType: "audio/mp4" },
    ".mp4": { ext: "mp4", contentType: "audio/mp4" },
    ".wav": { ext: "wav", contentType: "audio/wav" },
    ".mp3": { ext: "mp3", contentType: "audio/mpeg" },
  };
  return byExt[fileExt] || { ext: "webm", contentType: "audio/webm" };
}

function parseProvidedSegments(raw: unknown): NotulenSegment[] {
  let list: unknown = raw;
  if (typeof raw === "string") {
    if (!raw.trim()) return [];
    try {
      list = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(list)) return [];

  const out: NotulenSegment[] = [];
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const start =
      typeof obj.start === "number" && Number.isFinite(obj.start) && obj.start >= 0 ? obj.start : 0;
    const end =
      typeof obj.end === "number" && Number.isFinite(obj.end) && obj.end >= start ? obj.end : start;
    const text = typeof obj.text === "string" ? obj.text.trim() : "";
    const speaker =
      typeof obj.speaker === "number" && Number.isFinite(obj.speaker) ? obj.speaker : null;

    const words: NotulenWord[] = [];
    if (Array.isArray(obj.words)) {
      for (const wItem of obj.words) {
        if (!wItem || typeof wItem !== "object" || Array.isArray(wItem)) continue;
        const wObj = wItem as Record<string, unknown>;
        const w = typeof wObj.w === "string" ? wObj.w.trim() : "";
        if (!w) continue;
        const s =
          typeof wObj.s === "number" && Number.isFinite(wObj.s) && wObj.s >= 0 ? wObj.s : start;
        const e =
          typeof wObj.e === "number" && Number.isFinite(wObj.e) && wObj.e >= s ? wObj.e : s;
        words.push({ w, s: roundSec(s), e: roundSec(e) });
      }
    }

    const finalText = text || words.map((x) => x.w).join(" ");
    if (!finalText) continue;

    const finalWords =
      words.length > 0
        ? words
        : buildFallbackSegments(finalText, Math.max(0, end - start))[0]?.words.map((wd) => ({
            w: wd.w,
            s: roundSec(start + wd.s),
            e: roundSec(start + wd.e),
          })) || [];

    out.push({
      id: typeof obj.id === "number" && Number.isFinite(obj.id) ? obj.id : i,
      speaker,
      start: roundSec(start),
      end: roundSec(end),
      text: finalText,
      words: finalWords,
    });
  }
  return out;
}

function parseJsonField<T>(raw: unknown): T | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return undefined;
    try {
      return JSON.parse(trimmed) as T;
    } catch {
      return undefined;
    }
  }
  return raw as T;
}

function getMomStyleSpec(style: MomStyle, lang: "id" | "en"): { formatHint: string; rules: string } {
  if (lang === "en") {
    switch (style) {
      case "executive":
        return {
          formatHint:
            "## Executive Summary\\nConcise C-level takeaways (max 3 bullets)\\n\\n## Impact & Risks\\n- ...\\n\\n## Key Decisions\\n- ...",
          rules:
            "Write an executive-grade summary focused on strategic impact, risks, blockers, and final decisions (max 3 summary bullets, crisp business prose).",
        };
      case "standup":
        return {
          formatHint:
            "## Done / Progress\\n- ...\\n\\n## Next Up\\n- ...\\n\\n## Blockers\\n- ...",
          rules:
            "Structure as an agile standup update grouped clearly by Completed/Progress, Next Up, and Blockers per speaker/topic.",
        };
      case "lecture":
        return {
          formatHint:
            "## Main Topics\\n- ...\\n\\n## Key Concepts & Notes\\n- ...\\n\\n## Study Tasks & Open Questions\\n- ...",
          rules:
            "Structure as clear study/lecture notes capturing core concepts, definitions, examples, and follow-up questions.",
        };
      case "brief":
        return {
          formatHint: "## TL;DR\\n2 sentences summary...\\n\\n## Takeaways\\n- ... (max 4 bullets)",
          rules: "Keep summaryMarkdown ultra-brief: 2-sentence TL;DR plus at most 4 short bullet takeaways.",
        };
      case "formal":
      default:
        return {
          formatHint:
            "## Summary\\n2-3 sentences...\\n\\n## Key Points\\n- ...\\n\\n## Decisions\\n- ...",
          rules:
            "Write formal meeting minutes in English with Summary, Key Points (max 8 bullets), and Decisions.",
        };
    }
  }

  switch (style) {
    case "executive":
      return {
        formatHint:
          "## Ringkasan Eksekutif\\nMaks 3 poin strategis...\\n\\n## Dampak & Risiko\\n- ...\\n\\n## Keputusan Kunci\\n- ...",
        rules:
          "Tulis ringkasan tingkat eksekutif yang ringkas dan padat: dampak bisnis, risiko utama, dan keputusan kunci (maks 3 poin eksekutif).",
      };
    case "standup":
      return {
        formatHint:
          "## Selesai / Kemajuan\\n- ...\\n\\n## Rencana Berikutnya\\n- ...\\n\\n## Hambatan (Blockers)\\n- ...",
        rules:
          "Susun sebagai catatan daily/weekly standup dengan bagian Selesai/Kemajuan, Rencana Berikutnya, dan Hambatan (Blockers).",
      };
    case "lecture":
      return {
        formatHint:
          "## Topik Utama\\n- ...\\n\\n## Konsep & Penjelasan Penting\\n- ...\\n\\n## Pertanyaan / Tugas Belajar\\n- ...",
        rules:
          "Susun sebagai catatan materi/kuliah/workshop yang menyoroti topik utama, konsep penting, contoh, serta pertanyaan tindak lanjut.",
      };
    case "brief":
      return {
        formatHint: "## TL;DR\\nRingkasan 2 kalimat...\\n\\n## Intisari\\n- ... (maks 4 poin)",
        rules:
          "Buat summaryMarkdown super ringkas: TL;DR maksimal 2 kalimat dan maksimal 4 bullet intisari.",
      };
    case "formal":
    default:
      return {
        formatHint:
          "## Ringkasan\\n2-3 kalimat...\\n\\n## Poin Penting\\n- ...\\n\\n## Keputusan\\n- ...",
        rules:
          "Tulis notulen resmi dalam Bahasa Indonesia (Ringkasan, Poin Penting maks 8 bullet, dan Keputusan — tulis 'Belum ada keputusan' jika tidak ada).",
      };
  }
}

function buildMembersPromptBlock(members: ProjectMemberInfo[], lang: "id" | "en"): string {
  if (members.length === 0) return "";
  const list = members
    .map((m) => `- ${m.name} (${m.email})`)
    .join("\n");
  return lang === "en"
    ? `Project Members (assign tasks ONLY to matching members via assigneeName/assigneeEmail when clear, else null):\n${list}`
    : `Anggota Proyek (isi assigneeName/assigneeEmail HANYA jika penanggung jawab cocok dengan daftar ini, selain itu null):\n${list}`;
}

function buildSinglePassPrompt(
  transcript: string,
  now: Date,
  lang: "id" | "en",
  sourceTitle: string,
  momStyle: MomStyle,
  projectMembers: ProjectMemberInfo[],
): string {
  const nowIsoWib = formatJakartaDateTime(now);
  const todayYmd = formatLocalYmd(now);
  const weekday = new Intl.DateTimeFormat(lang === "en" ? "en-US" : "id-ID", {
    timeZone: "Asia/Jakarta",
    weekday: "long",
  }).format(now);
  const styleSpec = getMomStyleSpec(momStyle, lang);
  const membersBlock = buildMembersPromptBlock(projectMembers, lang);

  const sourceLine = sourceTitle
    ? lang === "en"
      ? `Meeting source / window title: ${sourceTitle}`
      : `Sumber / judul rapat: ${sourceTitle}`
    : "";

  const assigneeSchema =
    projectMembers.length > 0
      ? ', "assigneeName": "member name or null", "assigneeEmail": "member email or null"'
      : "";

  if (lang === "en") {
    return [
      "Analyze this meeting transcript (auto-transcribed, may contain minor speech recognition typos).",
      `Current Asia/Jakarta date/time: ${nowIsoWib} (${weekday}, ${todayYmd}, UTC+07:00).`,
      sourceLine,
      membersBlock,
      "",
      "Return ONLY a single valid JSON object with this exact schema:",
      "{",
      '  "title": "concise meeting title (max 80 chars)",',
      `  "summaryMarkdown": "${styleSpec.formatHint}",`,
      `  "tasks": [ { "title": "concrete action item", "quadrant": "Q1|Q2|Q3|Q4", "dueDate": "YYYY-MM-DDTHH:mm:00+07:00" | null${assigneeSchema} } ],`,
      '  "events": [ { "title": "scheduled meeting/event", "date": "YYYY-MM-DDTHH:mm:00+07:00" } ]',
      "}",
      "",
      "RULES:",
      `1. MoM Style (${momStyle}): ${styleSpec.rules}`,
      "2. Convert relative dates/times like 'tomorrow at 10am', 'this Friday', 'besok jam 10' into ISO-8601 timestamps with '+07:00' offset using the current Asia/Jakarta date/time above.",
      "3. Eisenhower quadrant: Q1 urgent+important, Q2 important+not urgent, Q3 urgent+not important, Q4 neither (default Q2 if unclear).",
      "4. Put concrete follow-up tasks/deliverables in 'tasks' and scheduled calls/meetings/appointments in 'events'.",
      "5. Never fabricate tasks, events, or decisions not present in the transcript; return [] when none exist.",
      "",
      "TRANSCRIPT:",
      transcript,
    ]
      .filter(Boolean)
      .join("\n");
  }

  return [
    "Analisis transkrip rapat ini (Bahasa Indonesia / campuran, hasil mesin STT, mungkin ada salah dengar).",
    `Waktu sekarang (Asia/Jakarta): ${nowIsoWib} (${weekday}, ${todayYmd}, UTC+07:00).`,
    sourceLine,
    membersBlock,
    "",
    "Balas HANYA satu objek JSON valid dengan skema PERSIS ini:",
    "{",
    '  "title": "ringkasan judul rapat singkat (maks 80 karakter)",',
    `  "summaryMarkdown": "${styleSpec.formatHint}",`,
    `  "tasks": [ { "title": "tugas konkret", "quadrant": "Q1|Q2|Q3|Q4", "dueDate": "YYYY-MM-DDTHH:mm:00+07:00" | null${assigneeSchema} } ],`,
    '  "events": [ { "title": "judul acara/rapat terjadwal", "date": "YYYY-MM-DDTHH:mm:00+07:00" } ]',
    "}",
    "",
    "ATURAN:",
    `1. Gaya MoM (${momStyle}): ${styleSpec.rules}`,
    "2. Ubah waktu relatif seperti 'besok jam 10', 'Jumat ini', 'lusa jam 2 siang' menjadi timestamp ISO-8601 dengan offset '+07:00' berdasarkan waktu Asia/Jakarta sekarang di atas.",
    "3. Kuadran Eisenhower: Q1 penting+mendesak, Q2 penting+tidak mendesak, Q3 mendesak+tidak penting, Q4 tidak keduanya (default Q2 bila ragu).",
    "4. Masukkan tindak lanjut/pekerjaan ke 'tasks', dan jadwal rapat/pertemuan/agenda mendatang ke 'events'.",
    "5. Jangan mengarang tugas, acara, atau keputusan yang tidak ada di transkrip; kembalikan array kosong [] bila tidak ada.",
    "",
    "TRANSKRIP:",
    transcript,
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * Splits a long transcript into overlapping ~10,000-char chunks with 500-char overlap,
 * preferring newline and sentence boundaries.
 */
function splitTranscriptIntoChunks(
  text: string,
  targetChars = CHUNK_TARGET_CHARS,
  overlapChars = CHUNK_OVERLAP_CHARS,
): string[] {
  const clean = text.trim();
  if (clean.length <= targetChars) return [clean];

  const chunks: string[] = [];
  let cursor = 0;

  while (cursor < clean.length) {
    const idealEnd = Math.min(clean.length, cursor + targetChars);
    let splitEnd = idealEnd;

    if (idealEnd < clean.length) {
      const minBound = cursor + Math.floor(targetChars * 0.65);
      const newlineIdx = clean.lastIndexOf("\n", idealEnd);
      if (newlineIdx >= minBound) {
        splitEnd = newlineIdx + 1;
      } else {
        const sentenceIdx = Math.max(
          clean.lastIndexOf(". ", idealEnd),
          clean.lastIndexOf("? ", idealEnd),
          clean.lastIndexOf("! ", idealEnd),
        );
        if (sentenceIdx >= minBound) {
          splitEnd = sentenceIdx + 2;
        } else {
          const spaceIdx = clean.lastIndexOf(" ", idealEnd);
          if (spaceIdx >= minBound) {
            splitEnd = spaceIdx + 1;
          }
        }
      }
    }

    const slice = clean.slice(cursor, splitEnd).trim();
    if (slice) chunks.push(slice);
    if (splitEnd >= clean.length) break;

    let nextCursor = Math.max(cursor + 1, splitEnd - overlapChars);
    const nextBreak = clean.indexOf("\n", nextCursor);
    if (nextBreak > nextCursor && nextBreak < splitEnd) {
      nextCursor = nextBreak + 1;
    } else {
      const nextSpace = clean.indexOf(" ", nextCursor);
      if (nextSpace > nextCursor && nextSpace - nextCursor < 80) {
        nextCursor = nextSpace + 1;
      }
    }
    cursor = nextCursor;
  }

  return chunks;
}

async function runWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIdx = 0;

  const runner = async () => {
    while (true) {
      const current = nextIdx;
      nextIdx += 1;
      if (current >= items.length) break;
      results[current] = await worker(items[current], current);
    }
  };

  const workers = Array.from({ length: Math.min(limit, items.length) }, () => runner());
  await Promise.all(workers);
  return results;
}

function normalizeRawTasks(raw: unknown): RawExtractedTask[] {
  if (!Array.isArray(raw)) return [];
  const out: RawExtractedTask[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const t = item as Record<string, unknown>;
    const title = String(t.title || "").trim().slice(0, 200);
    if (!title) continue;
    const quadrant = VALID_QUADRANTS.has(String(t.quadrant || "")) ? String(t.quadrant) : "Q2";
    const dueDate = typeof t.dueDate === "string" && t.dueDate.trim() ? t.dueDate.trim() : null;
    const assigneeName =
      typeof t.assigneeName === "string" && t.assigneeName.trim()
        ? t.assigneeName.trim().slice(0, 100)
        : typeof t.assignee === "string" && t.assignee.trim()
          ? t.assignee.trim().slice(0, 100)
          : undefined;
    const assigneeEmail =
      typeof t.assigneeEmail === "string" && t.assigneeEmail.trim()
        ? t.assigneeEmail.trim().slice(0, 120)
        : undefined;
    out.push({ title, quadrant, dueDate, assigneeName, assigneeEmail });
  }
  return out;
}

function normalizeRawEvents(raw: unknown): RawExtractedEvent[] {
  if (!Array.isArray(raw)) return [];
  const out: RawExtractedEvent[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const ev = item as Record<string, unknown>;
    const title = String(ev.title || "").trim().slice(0, 200);
    if (!title) continue;
    const rawDate = ev.date ?? ev.dueDate;
    const date = typeof rawDate === "string" && rawDate.trim() ? rawDate.trim() : null;
    out.push({ title, date });
  }
  return out;
}

function deduplicateRawTasks(tasks: RawExtractedTask[], limit: number): RawExtractedTask[] {
  const seen = new Set<string>();
  const out: RawExtractedTask[] = [];
  for (const t of tasks) {
    const key = t.title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(t);
    if (out.length >= limit) break;
  }
  return out;
}

function deduplicateRawEvents(events: RawExtractedEvent[], limit: number): RawExtractedEvent[] {
  const seen = new Set<string>();
  const out: RawExtractedEvent[] = [];
  for (const ev of events) {
    const key = `${ev.title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()}|${ev.date || ""}`;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(ev);
    if (out.length >= limit) break;
  }
  return out;
}

function buildMapChunkPrompt(
  chunk: string,
  chunkIndex: number,
  totalChunks: number,
  now: Date,
  lang: "id" | "en",
  sourceTitle: string,
  projectMembers: ProjectMemberInfo[],
): string {
  const nowIsoWib = formatJakartaDateTime(now);
  const todayYmd = formatLocalYmd(now);
  const membersBlock = buildMembersPromptBlock(projectMembers, lang);
  const assigneeSchema =
    projectMembers.length > 0
      ? ', "assigneeName": "member name or null", "assigneeEmail": "member email or null"'
      : "";

  if (lang === "en") {
    return [
      `Analyze transcript segment ${chunkIndex + 1} of ${totalChunks}.`,
      `Current Asia/Jakarta date/time: ${nowIsoWib} (${todayYmd}, UTC+07:00).`,
      sourceTitle ? `Meeting source: ${sourceTitle}` : "",
      membersBlock,
      "",
      "Return ONLY valid JSON with this exact schema:",
      "{",
      '  "sectionSummary": "concise summary of this segment (2-4 sentences)",',
      '  "keyPoints": ["bullet point"],',
      '  "decisions": ["explicit decision"],',
      `  "tasks": [ { "title": "action item", "quadrant": "Q1|Q2|Q3|Q4", "dueDate": "YYYY-MM-DDTHH:mm:00+07:00" | null${assigneeSchema} } ],`,
      '  "events": [ { "title": "scheduled event", "date": "YYYY-MM-DDTHH:mm:00+07:00" } ]',
      "}",
      "",
      "Extract only facts present in this segment. Return [] for empty arrays.",
      "",
      "SEGMENT:",
      chunk,
    ]
      .filter(Boolean)
      .join("\n");
  }

  return [
    `Analisis potongan transkrip rapat bagian ${chunkIndex + 1} dari ${totalChunks}.`,
    `Waktu sekarang (Asia/Jakarta): ${nowIsoWib} (${todayYmd}, UTC+07:00).`,
    sourceTitle ? `Sumber rapat: ${sourceTitle}` : "",
    membersBlock,
    "",
    "Balas HANYA objek JSON valid dengan skema ini:",
    "{",
    '  "sectionSummary": "ringkasan singkat bagian ini (2-4 kalimat)",',
    '  "keyPoints": ["poin penting"],',
    '  "decisions": ["keputusan eksplisit"],',
    `  "tasks": [ { "title": "tugas konkret", "quadrant": "Q1|Q2|Q3|Q4", "dueDate": "YYYY-MM-DDTHH:mm:00+07:00" | null${assigneeSchema} } ],`,
    '  "events": [ { "title": "agenda terjadwal", "date": "YYYY-MM-DDTHH:mm:00+07:00" } ]',
    "}",
    "",
    "Ekstrak hanya fakta yang ada di potongan ini. Kembalikan [] bila tidak ada.",
    "",
    "POTONGAN TRANSKRIP:",
    chunk,
  ]
    .filter(Boolean)
    .join("\n");
}

function buildReducePrompt(
  chunks: MapChunkResult[],
  now: Date,
  lang: "id" | "en",
  sourceTitle: string,
  momStyle: MomStyle,
  projectMembers: ProjectMemberInfo[],
): string {
  const nowIsoWib = formatJakartaDateTime(now);
  const styleSpec = getMomStyleSpec(momStyle, lang);
  const membersBlock = buildMembersPromptBlock(projectMembers, lang);
  const assigneeSchema =
    projectMembers.length > 0
      ? ', "assigneeName": "member name or null", "assigneeEmail": "member email or null"'
      : "";

  const packedChunks = chunks.map((c) => ({
    part: c.index + 1,
    summary: c.sectionSummary,
    keyPoints: c.keyPoints.slice(0, 6),
    decisions: c.decisions.slice(0, 5),
    tasks: c.tasks.slice(0, 10),
    events: c.events.slice(0, 6),
  }));

  if (lang === "en") {
    return [
      "Synthesize all chronological meeting segment analyses into ONE unified final meeting report.",
      `Current Asia/Jakarta date/time: ${nowIsoWib}.`,
      sourceTitle ? `Meeting source: ${sourceTitle}` : "",
      membersBlock,
      "",
      "Return ONLY valid JSON:",
      "{",
      '  "title": "concise unified meeting title (max 80 chars)",',
      `  "summaryMarkdown": "${styleSpec.formatHint}",`,
      `  "tasks": [ { "title": "deduplicated action item", "quadrant": "Q1|Q2|Q3|Q4", "dueDate": "YYYY-MM-DDTHH:mm:00+07:00" | null${assigneeSchema} } ],`,
      '  "events": [ { "title": "deduplicated event", "date": "YYYY-MM-DDTHH:mm:00+07:00" } ]',
      "}",
      "",
      "RULES:",
      `1. MoM Style (${momStyle}): ${styleSpec.rules}`,
      "2. Merge and deduplicate tasks across overlapping chunks (keep up to 25 most concrete tasks) and events (up to 15).",
      "3. Preserve exact ISO-8601 +07:00 timestamps and project member assignees.",
      "",
      "SEGMENT ANALYSES:",
      JSON.stringify(packedChunks),
    ]
      .filter(Boolean)
      .join("\n");
  }

  return [
    "Gabungkan seluruh analisis potongan transkrip rapat menjadi SATU laporan notulen rapat yang utuh.",
    `Waktu sekarang (Asia/Jakarta): ${nowIsoWib}.`,
    sourceTitle ? `Sumber rapat: ${sourceTitle}` : "",
    membersBlock,
    "",
    "Balas HANYA JSON valid:",
    "{",
    '  "title": "judul rapat ringkas (maks 80 karakter)",',
    `  "summaryMarkdown": "${styleSpec.formatHint}",`,
    `  "tasks": [ { "title": "tugas terdeduplikasi", "quadrant": "Q1|Q2|Q3|Q4", "dueDate": "YYYY-MM-DDTHH:mm:00+07:00" | null${assigneeSchema} } ],`,
    '  "events": [ { "title": "jadwal terdeduplikasi", "date": "YYYY-MM-DDTHH:mm:00+07:00" } ]',
    "}",
    "",
    "ATURAN:",
    `1. Gaya MoM (${momStyle}): ${styleSpec.rules}`,
    "2. Gabungkan dan deduplikasi tugas yang muncul berulang karena overlap (maks 25 tugas paling konkret) dan jadwal (maks 15).",
    "3. Pertahankan timestamp ISO-8601 +07:00 dan penanggung jawab anggota proyek yang tepat.",
    "",
    "HASIL ANALISIS PER POTONGAN:",
    JSON.stringify(packedChunks),
  ]
    .filter(Boolean)
    .join("\n");
}

async function runMeetingSummarization(params: {
  userId: string;
  transcript: string;
  now: Date;
  lang: "id" | "en";
  sourceTitle: string;
  momStyle: MomStyle;
  projectMembers: ProjectMemberInfo[];
}): Promise<{
  title: string;
  summaryMarkdown: string;
  tasks: RawExtractedTask[];
  events: RawExtractedEvent[];
  chunkCount: number;
  mapReduceUsed: boolean;
}> {
  const { userId, transcript, now, lang, sourceTitle, momStyle, projectMembers } = params;
  const systemInstruction =
    lang === "en"
      ? "You are a meeting assistant. Reply ONLY with valid JSON, without markdown code fences or extra prose."
      : "Kamu asisten rapat. Balas HANYA JSON valid, tanpa code fence atau penjelasan tambahan.";

  const stamp = now.toLocaleString(lang === "en" ? "en-US" : "id-ID", {
    timeZone: "Asia/Jakarta",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
  const fallbackTitle = (
    sourceTitle
      ? `${sourceTitle} — ${stamp}`
      : `${lang === "en" ? "Meeting" : "Rapat"} ${stamp}`
  ).slice(0, 120);

  if (transcript.length <= SINGLE_PASS_MAX_CHARS) {
    const prompt = buildSinglePassPrompt(
      transcript,
      now,
      lang,
      sourceTitle,
      momStyle,
      projectMembers,
    );
    const rawAi = await invokeAiJson(userId, prompt, systemInstruction);
    const parsed = parseAiJsonObject(rawAi);
    const fallbackSummary = stripMarkdownCodeFences(rawAi) || transcript.slice(0, 600);
    const summaryMarkdown =
      parsed && typeof parsed.summaryMarkdown === "string" && parsed.summaryMarkdown.trim()
        ? parsed.summaryMarkdown.trim()
        : parsed && typeof parsed.summary === "string" && parsed.summary.trim()
          ? parsed.summary.trim()
          : fallbackSummary;
    const aiTitle =
      parsed && typeof parsed.title === "string" ? parsed.title.trim().slice(0, 120) : "";

    return {
      title: (aiTitle || fallbackTitle).slice(0, 120),
      summaryMarkdown,
      tasks: deduplicateRawTasks(normalizeRawTasks(parsed?.tasks), 25),
      events: deduplicateRawEvents(normalizeRawEvents(parsed?.events), 15),
      chunkCount: 1,
      mapReduceUsed: false,
    };
  }

  // M-01 Map-Reduce pipeline for long transcripts (> 12,000 chars)
  const chunks = splitTranscriptIntoChunks(transcript, CHUNK_TARGET_CHARS, CHUNK_OVERLAP_CHARS);
  const mapResults = await runWithConcurrency(chunks, MAP_CONCURRENCY, async (chunk, idx) => {
    const mapPrompt = buildMapChunkPrompt(
      chunk,
      idx,
      chunks.length,
      now,
      lang,
      sourceTitle,
      projectMembers,
    );
    try {
      const raw = await invokeAiJson(userId, mapPrompt, systemInstruction);
      const parsed = parseAiJsonObject(raw);
      if (!parsed) {
        return {
          index: idx,
          sectionSummary: stripMarkdownCodeFences(raw).slice(0, 800),
          keyPoints: [],
          decisions: [],
          tasks: [],
          events: [],
        } satisfies MapChunkResult;
      }
      return {
        index: idx,
        sectionSummary:
          typeof parsed.sectionSummary === "string" ? parsed.sectionSummary.trim() : "",
        keyPoints: Array.isArray(parsed.keyPoints)
          ? parsed.keyPoints.map((x) => String(x || "").trim()).filter(Boolean)
          : [],
        decisions: Array.isArray(parsed.decisions)
          ? parsed.decisions.map((x) => String(x || "").trim()).filter(Boolean)
          : [],
        tasks: normalizeRawTasks(parsed.tasks),
        events: normalizeRawEvents(parsed.events),
      } satisfies MapChunkResult;
    } catch {
      return {
        index: idx,
        sectionSummary: "",
        keyPoints: [],
        decisions: [],
        tasks: [],
        events: [],
      } satisfies MapChunkResult;
    }
  });

  const nonEmptyMaps = mapResults.filter(
    (m) =>
      m.sectionSummary ||
      m.keyPoints.length > 0 ||
      m.decisions.length > 0 ||
      m.tasks.length > 0 ||
      m.events.length > 0,
  );

  const collectedTasks = deduplicateRawTasks(
    mapResults.flatMap((m) => m.tasks),
    25,
  );
  const collectedEvents = deduplicateRawEvents(
    mapResults.flatMap((m) => m.events),
    15,
  );

  if (nonEmptyMaps.length === 0) {
    throw new Error("Map phase produced no summaries");
  }

  const reducePrompt = buildReducePrompt(
    nonEmptyMaps,
    now,
    lang,
    sourceTitle,
    momStyle,
    projectMembers,
  );

  let reduceParsed: Record<string, unknown> | null = null;
  let reduceRaw = "";
  try {
    reduceRaw = await invokeAiJson(userId, reducePrompt, systemInstruction);
    reduceParsed = parseAiJsonObject(reduceRaw);
  } catch {
    reduceParsed = null;
  }

  const buildMergedFallbackSummary = () => {
    const summaryHeading = lang === "en" ? "## Summary" : "## Ringkasan";
    const pointsHeading = lang === "en" ? "## Key Points" : "## Poin Penting";
    const decisionsHeading = lang === "en" ? "## Decisions" : "## Keputusan";

    const sectionBodies = nonEmptyMaps.map((m) => m.sectionSummary).filter(Boolean).join("\n\n");
    const points = [...new Set(nonEmptyMaps.flatMap((m) => m.keyPoints))].slice(0, 12);
    const decisions = [...new Set(nonEmptyMaps.flatMap((m) => m.decisions))].slice(0, 8);

    const blocks = [`${summaryHeading}\n${sectionBodies || transcript.slice(0, 600)}`];
    if (points.length > 0) {
      blocks.push(`${pointsHeading}\n${points.map((p) => `- ${p}`).join("\n")}`);
    }
    if (decisions.length > 0) {
      blocks.push(`${decisionsHeading}\n${decisions.map((d) => `- ${d}`).join("\n")}`);
    }
    return blocks.join("\n\n");
  };

  const summaryMarkdown =
    reduceParsed &&
    typeof reduceParsed.summaryMarkdown === "string" &&
    reduceParsed.summaryMarkdown.trim()
      ? reduceParsed.summaryMarkdown.trim()
      : reduceParsed && typeof reduceParsed.summary === "string" && reduceParsed.summary.trim()
        ? reduceParsed.summary.trim()
        : stripMarkdownCodeFences(reduceRaw) || buildMergedFallbackSummary();

  const aiTitle =
    reduceParsed && typeof reduceParsed.title === "string"
      ? reduceParsed.title.trim().slice(0, 120)
      : "";

  const finalTasks =
    reduceParsed && Array.isArray(reduceParsed.tasks)
      ? deduplicateRawTasks(normalizeRawTasks(reduceParsed.tasks), 25)
      : collectedTasks;
  const finalEvents =
    reduceParsed && Array.isArray(reduceParsed.events)
      ? deduplicateRawEvents(normalizeRawEvents(reduceParsed.events), 15)
      : collectedEvents;

  return {
    title: (aiTitle || fallbackTitle).slice(0, 120),
    summaryMarkdown,
    tasks: finalTasks.length > 0 ? finalTasks : collectedTasks,
    events: finalEvents.length > 0 ? finalEvents : collectedEvents,
    chunkCount: chunks.length,
    mapReduceUsed: true,
  };
}

function resolveProjectAssignee(
  task: RawExtractedTask,
  members: ProjectMemberInfo[],
): string | null {
  if (members.length === 0) return null;

  const emailNeedle = task.assigneeEmail?.toLowerCase().trim() || "";
  if (emailNeedle) {
    const byEmail = members.find((m) => m.email.toLowerCase() === emailNeedle);
    if (byEmail) return byEmail.id;
  }

  const nameNeedle = task.assigneeName?.toLowerCase().trim() || "";
  if (!nameNeedle) return null;

  const exactName = members.find((m) => m.name.toLowerCase() === nameNeedle);
  if (exactName) return exactName.id;

  const partialMatch = members.find((m) => {
    const mName = m.name.toLowerCase();
    const localEmail = m.email.toLowerCase().split("@")[0] || "";
    return (
      (mName && (mName.includes(nameNeedle) || nameNeedle.includes(mName))) ||
      (localEmail && localEmail === nameNeedle)
    );
  });

  return partialMatch ? partialMatch.id : null;
}

function buildActionMarkdown(
  lang: "id" | "en",
  createdTasks: CreatedTaskDto[],
  createdEvents: CreatedEventDto[],
): string {
  const sections: string[] = [];
  if (createdTasks.length > 0) {
    const heading = lang === "en" ? "## Auto-Created Tasks" : "## Tugas Dibuat Otomatis";
    const items = createdTasks.map((t) => {
      const dueLabel = t.dueDate ? ` (${formatLocalYmd(new Date(t.dueDate))})` : "";
      return `- [${t.quadrant}] ${t.title}${dueLabel}`;
    });
    sections.push(`${heading}\n${items.join("\n")}`);
  }
  if (createdEvents.length > 0) {
    const heading = lang === "en" ? "## Auto-Created Schedules" : "## Jadwal Dibuat Otomatis";
    const items = createdEvents.map((ev) => {
      const dateLabel = ev.dueDate
        ? ` (${new Date(ev.dueDate).toLocaleString(lang === "en" ? "en-US" : "id-ID", {
            timeZone: "Asia/Jakarta",
            day: "numeric",
            month: "short",
            hour: "2-digit",
            minute: "2-digit",
          })})`
        : "";
      return `- ${ev.title}${dateLabel}`;
    });
    sections.push(`${heading}\n${items.join("\n")}`);
  }
  return sections.join("\n\n");
}

/**
 * Lists recent meetings owned by the current user (or scoped to an authorized `projectId`).
 */
export async function GET(req: NextRequest) {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "belum login" }, { status: 401 });

  const rawProjectId = req.nextUrl.searchParams.get("projectId")?.trim() || "";
  if (rawProjectId) {
    if (!isUuid(rawProjectId)) {
      return NextResponse.json({ error: "Project tidak valid" }, { status: 400 });
    }
    try {
      await assertProjectAccess(rawProjectId);
    } catch {
      return NextResponse.json({ error: "akses ditolak" }, { status: 403 });
    }
  }

  const meetings = await prisma.meeting.findMany({
    where: rawProjectId ? { projectId: rawProjectId } : { userId },
    orderBy: { createdAt: "desc" },
    take: 50,
    select: {
      id: true,
      title: true,
      projectId: true,
      noteId: true,
      momStyle: true,
      durationSec: true,
      language: true,
      sourceTitle: true,
      audioPath: true,
      shareEnabled: true,
      shareToken: true,
      createdAt: true,
      updatedAt: true,
    },
  });

  return NextResponse.json({ meetings });
}

// Transkrip / rekaman audio rapat -> transkripsi STT + ringkasan Map-Reduce + deteksi otomatis tugas/jadwal + simpan Note, Meeting & Notulen.
export async function POST(req: NextRequest) {
  let savedAudioAbsPath: string | null = null;
  let savedAudioFreshly = false;

  try {
    const userId = await getSessionUserId();
    if (!userId) return NextResponse.json({ error: "belum login" }, { status: 401 });

    const quota = checkAiQuota(userId);
    if (!quota.allowed) {
      return NextResponse.json(
        { error: quota.reason || "Terlalu banyak permintaan AI. Coba lagi sebentar." },
        { status: 429, headers: { "Retry-After": String(quota.retryAfterSec) } },
      );
    }

    const contentType = (req.headers.get("content-type") || "").toLowerCase();

    let audioBlob: Blob | null = null;
    let audioBuf: Buffer | null = null;
    let rawTranscript = "";
    let sourceTitle = "";
    let mode: "online" | "offline" = "offline";
    let lang: "id" | "en" = "id";
    let dgLang: "id" | "en" | "multi" = "multi";
    let autoCreate = true;
    let rawMeetingId = "";
    let providedSegments: NotulenSegment[] = [];
    let providedDuration = 0;
    let rawProjectId = "";
    let momStyle: MomStyle = "formal";
    let sttProviderOverride: string | undefined;
    let speakerLabels: Record<string, string> | undefined;
    let highlights: MeetingHighlight[] | undefined;

    if (contentType.includes("multipart/form-data")) {
      const declaredLen = Number(req.headers.get("content-length") || 0);
      if (Number.isFinite(declaredLen) && declaredLen > MAX_MULTIPART_BYTES) {
        return NextResponse.json(
          { error: "ukuran audio terlalu besar" },
          { status: 413 },
        );
      }

      const form = await req.formData();
      const audioEntry = form.get("audio");
      if (
        audioEntry &&
        typeof audioEntry === "object" &&
        "arrayBuffer" in audioEntry &&
        audioEntry.size > 0
      ) {
        audioBlob = audioEntry;
      }
      rawTranscript =
        typeof form.get("transcript") === "string" ? String(form.get("transcript")).trim() : "";
      sourceTitle =
        typeof form.get("sourceTitle") === "string"
          ? String(form.get("sourceTitle")).trim().slice(0, 120)
          : "";
      mode = form.get("mode") === "online" ? "online" : "offline";
      const rawLang = typeof form.get("lang") === "string" ? String(form.get("lang")).trim() : "";
      lang = rawLang === "en" ? "en" : "id";
      dgLang = rawLang === "id" || rawLang === "en" || rawLang === "multi" ? rawLang : "multi";
      const autoRaw = form.get("autoCreate");
      autoCreate = autoRaw !== "false" && autoRaw !== "0";
      rawMeetingId =
        typeof form.get("meetingId") === "string" ? String(form.get("meetingId")).trim() : "";
      providedSegments = parseProvidedSegments(form.get("segments"));
      const parsedDur = Number(form.get("duration"));
      if (Number.isFinite(parsedDur) && parsedDur > 0) providedDuration = roundSec(parsedDur);

      rawProjectId =
        typeof form.get("projectId") === "string" ? String(form.get("projectId")).trim() : "";
      momStyle = normalizeMomStyle(form.get("momStyle"));
      if (typeof form.get("sttProvider") === "string" && String(form.get("sttProvider")).trim()) {
        sttProviderOverride = String(form.get("sttProvider")).trim();
      }
      speakerLabels = parseSpeakerLabels(parseJsonField(form.get("speakerLabels")));
      highlights = parseHighlights(parseJsonField(form.get("highlights")));

      if (audioBlob) {
        audioBuf = await readBlobWithLimit(audioBlob, MAX_AUDIO_BYTES);
      }
    } else {
      const rawBody = await readBodyWithLimit(req, MAX_JSON_BYTES);
      let body: Record<string, unknown> = {};
      try {
        const parsedBody = JSON.parse(rawBody.toString("utf8"));
        if (parsedBody && typeof parsedBody === "object" && !Array.isArray(parsedBody)) {
          body = parsedBody as Record<string, unknown>;
        }
      } catch {
        body = {};
      }
      rawTranscript = typeof body.transcript === "string" ? body.transcript.trim() : "";
      sourceTitle =
        typeof body.sourceTitle === "string" ? body.sourceTitle.trim().slice(0, 120) : "";
      mode = body.mode === "online" ? "online" : "offline";
      const rawLang = typeof body.lang === "string" ? body.lang.trim() : "";
      lang = rawLang === "en" ? "en" : "id";
      dgLang = rawLang === "id" || rawLang === "en" || rawLang === "multi" ? rawLang : "multi";
      autoCreate = body.autoCreate !== false;
      rawMeetingId = typeof body.meetingId === "string" ? body.meetingId.trim() : "";
      providedSegments = parseProvidedSegments(body.segments);
      if (typeof body.duration === "number" && Number.isFinite(body.duration) && body.duration > 0) {
        providedDuration = roundSec(body.duration);
      }
      rawProjectId = typeof body.projectId === "string" ? body.projectId.trim() : "";
      momStyle = normalizeMomStyle(body.momStyle);
      if (typeof body.sttProvider === "string" && body.sttProvider.trim()) {
        sttProviderOverride = body.sttProvider.trim();
      }
      speakerLabels = parseSpeakerLabels(parseJsonField(body.speakerLabels));
      highlights = parseHighlights(parseJsonField(body.highlights));
    }

    // M-04: Validate projectId and load project members when project routing is requested.
    let validProjectId: string | null = null;
    let projectMembers: ProjectMemberInfo[] = [];
    if (rawProjectId) {
      if (!isUuid(rawProjectId)) {
        return NextResponse.json({ error: "Project tidak valid." }, { status: 400 });
      }
      try {
        await assertProjectEditor(rawProjectId);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : "Akses project ditolak.";
        const status = msg.toLowerCase().includes("tidak ditemukan") ? 404 : 403;
        return NextResponse.json({ error: msg }, { status });
      }

      const projectRow = await prisma.project.findUnique({
        where: { id: rawProjectId },
        select: {
          id: true,
          owner: { select: { id: true, name: true, email: true } },
          members: { select: { user: { select: { id: true, name: true, email: true } } } },
        },
      });
      if (!projectRow) {
        return NextResponse.json({ error: "Project tidak ditemukan." }, { status: 404 });
      }
      validProjectId = projectRow.id;
      const memberMap = new Map<string, ProjectMemberInfo>();
      const allUsers = [projectRow.owner, ...projectRow.members.map((m) => m.user)];
      for (const u of allUsers) {
        if (!u || !u.id) continue;
        memberMap.set(u.id, {
          id: u.id,
          name: u.name?.trim() || u.email.split("@")[0] || "Member",
          email: u.email,
        });
      }
      projectMembers = Array.from(memberMap.values());
    }

    // P0 Fix: never allow overwriting a foreign or unowned meetingId/audio file.
    const candidate = sanitizeMeetingId(rawMeetingId);
    const existing = candidate ? await getNotulenRecord(candidate) : null;
    const existingAudio = candidate ? findMeetingAudioFile(candidate) : null;
    const hasOrphanedAudio = Boolean(existingAudio && !existing);
    const meetingId =
      candidate && existing && existing.ownerId === userId && !hasOrphanedAudio
        ? candidate
        : crypto.randomUUID();

    let sttResult: TranscribeAudioResult | null = null;

    if (audioBlob && audioBuf && audioBuf.length > 0) {
      const fmt = detectAudioFormat(audioBlob);
      const saved = await saveMeetingAudio(meetingId, audioBuf, fmt.ext);
      savedAudioAbsPath = saved.absPath;
      savedAudioFreshly = true;

      if (providedSegments.length === 0) {
        sttResult = await transcribeAudioBuffer(audioBuf, {
          contentType: fmt.contentType,
          lang: dgLang,
          detailed: true,
          userId,
          sttProvider: sttProviderOverride,
          durationHintSec: providedDuration,
        });
      }
    }

    const transcript = (sttResult?.transcript || rawTranscript).trim();
    if (transcript.length < 15) {
      if (savedAudioFreshly && savedAudioAbsPath) {
        await unlink(savedAudioAbsPath).catch(() => {});
      }
      return NextResponse.json(
        { error: lang === "en" ? "Transcript is too short" : "transkrip terlalu pendek" },
        { status: 400 },
      );
    }

    const sttSegments = sttResult?.segments || [];
    const durationCandidate =
      providedDuration > 0
        ? providedDuration
        : sttResult?.duration && sttResult.duration > 0
          ? sttResult.duration
          : 0;

    const segments: NotulenSegment[] =
      providedSegments.length > 0
        ? providedSegments
        : sttSegments.length > 0
          ? sttSegments
          : buildFallbackSegments(transcript, durationCandidate);

    const duration =
      durationCandidate > 0
        ? durationCandidate
        : segments.length > 0
          ? roundSec(Math.max(...segments.map((s) => s.end)))
          : 0;

    const now = new Date();
    const aiResult = await runMeetingSummarization({
      userId,
      transcript,
      now,
      lang,
      sourceTitle,
      momStyle,
      projectMembers,
    });

    const { title, summaryMarkdown } = aiResult;

    const { createdTasks, createdEvents, allDates, note } = await prisma.$transaction(
      async (tx) => {
        const tasksOut: CreatedTaskDto[] = [];
        const eventsOut: CreatedEventDto[] = [];
        const datesOut: Date[] = [];

        if (autoCreate) {
          for (const t of aiResult.tasks.slice(0, 25)) {
            const parsedDue = t.dueDate ? parseJakartaDate(t.dueDate) : null;
            const dueDate = parsedDue && !Number.isNaN(parsedDue.getTime()) ? parsedDue : null;
            const assigneeId = resolveProjectAssignee(t, projectMembers);
            const fallbackNote =
              !assigneeId && t.assigneeName
                ? `Ditugaskan kepada: ${t.assigneeName.slice(0, 100)}`
                : null;

            const row = await tx.task.create({
              data: {
                userId,
                projectId: validProjectId,
                assigneeId,
                title: t.title,
                quadrant: t.quadrant,
                status: "TODO",
                workflowState: "TODO",
                type: "TASK",
                note: fallbackNote,
                dueDate,
              },
            });
            if (row.dueDate) datesOut.push(row.dueDate);
            tasksOut.push({
              id: row.id,
              title: row.title,
              quadrant: row.quadrant,
              dueDate: row.dueDate ? row.dueDate.toISOString() : null,
              ...(row.assigneeId ? { assigneeId: row.assigneeId } : {}),
            });
          }

          for (const ev of aiResult.events.slice(0, 15)) {
            const parsedDue = parseJakartaDate(ev.date);
            const dueDate = parsedDue && !Number.isNaN(parsedDue.getTime()) ? parsedDue : null;

            const row = await tx.task.create({
              data: {
                userId,
                projectId: validProjectId,
                title: ev.title,
                quadrant: "Q2",
                status: "TODO",
                workflowState: "TODO",
                type: "EVENT",
                dueDate,
              },
            });
            if (row.dueDate) datesOut.push(row.dueDate);
            eventsOut.push({
              id: row.id,
              title: row.title,
              dueDate: row.dueDate ? row.dueDate.toISOString() : null,
            });
          }
        }

        const actionsMarkdown = buildActionMarkdown(lang, tasksOut, eventsOut);
        const transcriptHeading = lang === "en" ? "## Transcript" : "## Transkrip";
        const contentParts = [summaryMarkdown];
        if (actionsMarkdown) contentParts.push(actionsMarkdown);
        contentParts.push(`---\n\n${transcriptHeading}\n\n${transcript}`);
        const noteContent = `${contentParts.join("\n\n")}\n\n${MEETING_MARKER_PREFIX}${meetingId} -->`;

        const createdNote = await tx.note.create({
          data: {
            title,
            content: noteContent,
            aiSummary: summaryMarkdown,
            userId,
            projectId: validProjectId,
          },
        });

        return {
          createdTasks: tasksOut,
          createdEvents: eventsOut,
          allDates: datesOut,
          note: createdNote,
        };
      },
    );

    if (createdTasks.length > 0 || createdEvents.length > 0) {
      const affectedUsers = validProjectId
        ? [userId, ...projectMembers.map((m) => m.id)]
        : [userId];
      await invalidateTaskCachesForUsers(affectedUsers, ...allDates);
    }

    const audioFile = findMeetingAudioFile(meetingId);
    const audioUrl = audioFile ? `/api/file/meetings/${meetingId}.${audioFile.ext}` : "";
    const occupancy = computeSpeakerOccupancy(segments, speakerLabels);

    const record: NotulenRecord = {
      id: meetingId,
      ownerId: userId,
      title,
      ...(sourceTitle ? { sourceTitle } : {}),
      mode,
      createdAt: now.toISOString(),
      duration,
      audioUrl,
      summary: summaryMarkdown,
      transcript,
      segments,
      createdTasks,
      createdEvents,
      ...(speakerLabels ? { speakerLabels } : {}),
      ...(highlights ? { highlights } : {}),
      ...(occupancy.length > 0 ? { occupancy } : {}),
      momStyle,
      projectId: validProjectId,
      noteId: note.id,
      language: dgLang,
      shareToken: existing?.shareToken ?? null,
      shareEnabled: existing?.shareEnabled ?? false,
    };

    await saveNotulenRecord(record);
    await syncMeetingToDb(record, {
      audioMime: audioFile?.mime ?? null,
      language: dgLang,
      noteId: note.id,
    });

    const userAi = await prisma.user
      .findUnique({ where: { id: userId }, select: { aiProvider: true } })
      .catch(() => null);
    const aiProviderLabel = userAi?.aiProvider === "lokal" ? "lokal" : "gemini";

    await recordUsage({
      userId,
      category: "MEETING_SUMMARY",
      provider: aiProviderLabel,
      units: aiResult.mapReduceUsed ? aiResult.chunkCount + 1 : 1,
      meta: {
        meetingId,
        momStyle,
        projectId: validProjectId,
        mapReduce: aiResult.mapReduceUsed,
        chunks: aiResult.chunkCount,
        tasksCount: createdTasks.length,
      },
    });

    try {
      const { dispatchWebhookEvent } = await import("@/lib/webhooks");
      void dispatchWebhookEvent(userId, "meeting.completed", {
        meetingId,
        title,
        projectId: validProjectId,
        tasksCount: createdTasks.length,
        eventsCount: createdEvents.length,
        duration,
        momStyle,
      }).catch(() => {});
    } catch {
      // Non-blocking: webhook module unavailable or failed.
    }

    const publicRecord = toPublicNotulenRecord(record);
    return NextResponse.json({
      ...publicRecord,
      noteId: note.id,
      meetingId,
    });
  } catch (e: unknown) {
    if (savedAudioFreshly && savedAudioAbsPath) {
      await unlink(savedAudioAbsPath).catch(() => {});
    }
    if (e instanceof PayloadTooLargeError) {
      return NextResponse.json({ error: "ukuran audio terlalu besar" }, { status: 413 });
    }
    console.error("MEETING gagal:", e);
    const m = e instanceof Error ? e.message : String(e);
    const pesan = m.includes("AI lokal")
      ? "Ringkasan gagal: AI lokal tidak menjawab. Cek Setting → Mesin AI → Uji mesin."
      : "Ringkasan gagal dibuat. Transkrip masih bisa disimpan ulang.";
    return NextResponse.json({ error: pesan }, { status: 503 });
  }
}
