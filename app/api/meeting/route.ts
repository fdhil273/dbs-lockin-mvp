import crypto from "node:crypto";
import { unlink } from "node:fs/promises";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { prisma } from "@/lib/prisma";
import { getSessionUserId } from "@/lib/session";
import { periksaBaseUrl } from "@/lib/ai-url";
import {
  formatJakartaDateTime,
  formatLocalYmd,
  invalidateTaskCaches,
  parseJakartaDate,
} from "@/lib/date-local";
import {
  MEETING_MARKER_PREFIX,
  NotulenRecord,
  NotulenSegment,
  NotulenWord,
  buildFallbackSegments,
  findMeetingAudioFile,
  sanitizeMeetingId,
  saveMeetingAudio,
  saveNotulenRecord,
} from "@/lib/meeting-store";

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY || "");
const VALID_QUADRANTS = new Set(["Q1", "Q2", "Q3", "Q4"]);
const MAX_AUDIO_BYTES = 100 * 1024 * 1024; // 100 MB

type MeetingAiPayload = {
  title?: unknown;
  summaryMarkdown?: unknown;
  summary?: unknown;
  tasks?: unknown;
  events?: unknown;
};

type CreatedTaskDto = {
  id: string;
  title: string;
  quadrant: string;
  dueDate: string | null;
};

type CreatedEventDto = {
  id: string;
  title: string;
  dueDate: string | null;
};

type DeepgramWord = {
  word?: unknown;
  punctuated_word?: unknown;
  start?: unknown;
  end?: unknown;
  speaker?: unknown;
};

type DeepgramUtterance = {
  speaker?: unknown;
  start?: unknown;
  end?: unknown;
  transcript?: unknown;
  words?: unknown;
};

function roundSec(n: number): number {
  return Math.round(n * 1000) / 1000;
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
    const start = typeof obj.start === "number" && Number.isFinite(obj.start) && obj.start >= 0 ? obj.start : 0;
    const end = typeof obj.end === "number" && Number.isFinite(obj.end) && obj.end >= start ? obj.end : start;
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
        const s = typeof wObj.s === "number" && Number.isFinite(wObj.s) && wObj.s >= 0 ? wObj.s : start;
        const e = typeof wObj.e === "number" && Number.isFinite(wObj.e) && wObj.e >= s ? wObj.e : s;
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

function mapDeepgramWords(
  rawWords: unknown,
  fallbackStart: number,
  fallbackEnd: number,
  fallbackText: string,
): { words: NotulenWord[]; firstSpeaker: number | null } {
  const words: NotulenWord[] = [];
  let firstSpeaker: number | null = null;

  if (Array.isArray(rawWords)) {
    for (const entry of rawWords) {
      if (!entry || typeof entry !== "object") continue;
      const wd = entry as DeepgramWord;
      const token = String(wd.punctuated_word || wd.word || "").trim();
      if (!token) continue;
      const s =
        typeof wd.start === "number" && Number.isFinite(wd.start) && wd.start >= 0
          ? roundSec(wd.start)
          : roundSec(fallbackStart);
      const e =
        typeof wd.end === "number" && Number.isFinite(wd.end) && wd.end >= s
          ? roundSec(wd.end)
          : s;
      if (firstSpeaker === null && typeof wd.speaker === "number" && Number.isFinite(wd.speaker)) {
        firstSpeaker = wd.speaker;
      }
      words.push({ w: token, s, e });
    }
  }

  if (words.length === 0 && fallbackText.trim()) {
    const dur = Math.max(0, fallbackEnd - fallbackStart);
    const fb = buildFallbackSegments(fallbackText, dur)[0];
    if (fb) {
      return {
        words: fb.words.map((wd) => ({
          w: wd.w,
          s: roundSec(fallbackStart + wd.s),
          e: roundSec(fallbackStart + wd.e),
        })),
        firstSpeaker,
      };
    }
  }

  return { words, firstSpeaker };
}

function groupAltWordsIntoSegments(rawWords: unknown): NotulenSegment[] {
  if (!Array.isArray(rawWords) || rawWords.length === 0) return [];
  const items: Array<{ w: string; s: number; e: number; speaker: number | null }> = [];
  for (const entry of rawWords) {
    if (!entry || typeof entry !== "object") continue;
    const wd = entry as DeepgramWord;
    const w = String(wd.punctuated_word || wd.word || "").trim();
    if (!w) continue;
    const s = typeof wd.start === "number" && Number.isFinite(wd.start) && wd.start >= 0 ? roundSec(wd.start) : 0;
    const e = typeof wd.end === "number" && Number.isFinite(wd.end) && wd.end >= s ? roundSec(wd.end) : s;
    const speaker = typeof wd.speaker === "number" && Number.isFinite(wd.speaker) ? wd.speaker : null;
    items.push({ w, s, e, speaker });
  }
  if (items.length === 0) return [];

  const segments: NotulenSegment[] = [];
  let bucket: typeof items = [];

  const flush = () => {
    if (bucket.length === 0) return;
    segments.push({
      id: segments.length,
      speaker: bucket[0].speaker,
      start: bucket[0].s,
      end: bucket[bucket.length - 1].e,
      text: bucket.map((x) => x.w).join(" "),
      words: bucket.map(({ w, s, e }) => ({ w, s, e })),
    });
    bucket = [];
  };

  for (const item of items) {
    const prev = bucket[bucket.length - 1];
    const speakerChanged = prev && item.speaker !== null && prev.speaker !== null && item.speaker !== prev.speaker;
    const longPause = prev && item.s - prev.e > 1.0;
    const sentenceEnd = prev && /[.!?]$/.test(prev.w) && bucket.length >= 6;
    if (speakerChanged || longPause || sentenceEnd || bucket.length >= 22) {
      flush();
    }
    bucket.push(item);
  }
  flush();
  return segments;
}

async function transcribeMeetingAudio(
  buf: Buffer,
  contentType: string,
  dgLang: "id" | "en" | "multi",
): Promise<{ transcript: string; segments: NotulenSegment[]; duration: number } | null> {
  const key = process.env.DEEPGRAM_API_KEY;
  if (!key || buf.length < 1000) return null;

  try {
    const url =
      `https://api.deepgram.com/v1/listen?model=nova-3` +
      `&utterances=true&diarize=true&smart_format=true&punctuate=true` +
      `&language=${encodeURIComponent(dgLang)}`;

    const res = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Token ${key}`,
        "Content-Type": contentType,
      },
      body: new Uint8Array(buf),
      signal: AbortSignal.timeout(90000),
    });

    if (!res.ok) {
      console.warn("MEETING Deepgram HTTP:", res.status);
      return null;
    }

    const json = await res.json();
    const metaDuration =
      typeof json?.metadata?.duration === "number" &&
      Number.isFinite(json.metadata.duration) &&
      json.metadata.duration > 0
        ? roundSec(json.metadata.duration)
        : 0;

    const alt = json?.results?.channels?.[0]?.alternatives?.[0];
    const altTranscript = typeof alt?.transcript === "string" ? alt.transcript.trim() : "";
    const utterances = Array.isArray(json?.results?.utterances) ? json.results.utterances : [];

    let segments: NotulenSegment[] = [];
    if (utterances.length > 0) {
      for (const rawU of utterances) {
        if (!rawU || typeof rawU !== "object") continue;
        const u = rawU as DeepgramUtterance;
        const uText = typeof u.transcript === "string" ? u.transcript.trim() : "";
        const uStart = typeof u.start === "number" && Number.isFinite(u.start) && u.start >= 0 ? roundSec(u.start) : 0;
        const uEnd = typeof u.end === "number" && Number.isFinite(u.end) && u.end >= uStart ? roundSec(u.end) : uStart;
        const { words, firstSpeaker } = mapDeepgramWords(u.words, uStart, uEnd, uText);
        const text = uText || words.map((x) => x.w).join(" ").trim();
        if (!text) continue;
        const speaker =
          typeof u.speaker === "number" && Number.isFinite(u.speaker) ? u.speaker : firstSpeaker;
        segments.push({
          id: segments.length,
          speaker,
          start: words.length > 0 ? Math.min(uStart, words[0].s) : uStart,
          end: words.length > 0 ? Math.max(uEnd, words[words.length - 1].e) : uEnd,
          text,
          words,
        });
      }
    } else if (Array.isArray(alt?.words) && alt.words.length > 0) {
      segments = groupAltWordsIntoSegments(alt.words);
    } else if (altTranscript) {
      segments = buildFallbackSegments(altTranscript, metaDuration);
    }

    const transcript = altTranscript || segments.map((s) => s.text).join(" ").trim();
    const duration =
      metaDuration > 0
        ? metaDuration
        : segments.length > 0
          ? roundSec(Math.max(...segments.map((s) => s.end)))
          : 0;

    return { transcript, segments, duration };
  } catch (err) {
    console.warn("MEETING Deepgram fallback:", err instanceof Error ? err.message : String(err));
    return null;
  }
}

async function jalankanAi(userId: string, prompt: string, lang: "id" | "en"): Promise<string> {
  const u = await prisma.user.findUnique({
    where: { id: userId },
    select: { aiProvider: true, aiBaseUrl: true, aiModel: true },
  });

  const systemInstruction =
    lang === "en"
      ? "You are a meeting assistant. Reply ONLY with valid JSON, without markdown code fences or extra prose."
      : "Kamu asisten rapat. Balas HANYA JSON valid, tanpa code fence atau penjelasan tambahan.";

  if (u?.aiProvider === "lokal") {
    let base: string;
    try {
      base = periksaBaseUrl(u.aiBaseUrl || "http://127.0.0.1:8080", { izinkanLokal: true });
    } catch (e: unknown) {
      throw new Error(e instanceof Error ? e.message : "Alamat server AI tidak sah.");
    }
    const r = await fetch(base + "/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(45000),
      body: JSON.stringify({
        model: u.aiModel || "local",
        temperature: 0.2,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: systemInstruction },
          { role: "user", content: prompt },
        ],
      }),
    });
    if (!r.ok) throw new Error("AI lokal HTTP " + r.status);
    const j = await r.json();
    return j?.choices?.[0]?.message?.content || "";
  }

  const model = genAI.getGenerativeModel({
    model: "gemini-3.5-flash-lite",
    generationConfig: { responseMimeType: "application/json" },
  });
  const result = await model.generateContent(prompt);
  return result.response.text();
}

function stripCodeFences(raw: string): string {
  return raw
    .trim()
    .replace(/^```(?:json|markdown|md)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
}

function parseMeetingJson(raw: string): MeetingAiPayload | null {
  const unfenced = stripCodeFences(raw);
  try {
    const parsed = JSON.parse(unfenced);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as MeetingAiPayload)
      : null;
  } catch {
    const start = unfenced.indexOf("{");
    const end = unfenced.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        const parsed = JSON.parse(unfenced.slice(start, end + 1));
        return parsed && typeof parsed === "object" && !Array.isArray(parsed)
          ? (parsed as MeetingAiPayload)
          : null;
      } catch {
        return null;
      }
    }
    return null;
  }
}

function buildMeetingPrompt(
  transcript: string,
  now: Date,
  lang: "id" | "en",
  sourceTitle: string,
): string {
  const nowIsoWib = formatJakartaDateTime(now);
  const todayYmd = formatLocalYmd(now);
  const weekday = new Intl.DateTimeFormat(lang === "en" ? "en-US" : "id-ID", {
    timeZone: "Asia/Jakarta",
    weekday: "long",
  }).format(now);

  const sourceLine = sourceTitle
    ? lang === "en"
      ? `Meeting source / window title: ${sourceTitle}`
      : `Sumber / judul rapat: ${sourceTitle}`
    : "";

  if (lang === "en") {
    return [
      "Analyze this meeting transcript (auto-transcribed, may contain minor speech recognition typos).",
      `Current Asia/Jakarta date/time: ${nowIsoWib} (${weekday}, ${todayYmd}, UTC+07:00).`,
      sourceLine,
      "",
      "Return ONLY a single valid JSON object with this exact schema:",
      "{",
      '  "title": "concise meeting title (max 80 chars)",',
      '  "summaryMarkdown": "## Summary\\n2-3 sentences...\\n\\n## Key Points\\n- ...\\n\\n## Decisions\\n- ...",',
      '  "tasks": [ { "title": "concrete action item", "quadrant": "Q1|Q2|Q3|Q4", "dueDate": "YYYY-MM-DDTHH:mm:00+07:00" | null } ],',
      '  "events": [ { "title": "scheduled meeting/event", "date": "YYYY-MM-DDTHH:mm:00+07:00" } ]',
      "}",
      "",
      "RULES:",
      "1. Write title and summaryMarkdown in English. Use bullet points (max 6 key points).",
      "2. Convert relative dates/times like 'tomorrow at 10am', 'this Friday', 'besok jam 10' into ISO-8601 timestamps with '+07:00' offset using the current Asia/Jakarta date/time above.",
      "3. Eisenhower quadrant: Q1 urgent+important, Q2 important+not urgent, Q3 urgent+not important, Q4 neither (default Q2 if unclear).",
      "4. Put concrete follow-up tasks/deliverables in 'tasks' and scheduled calls/meetings/appointments in 'events'.",
      "5. Never fabricate tasks, events, or decisions not present in the transcript; return [] when none exist.",
      "",
      "TRANSCRIPT:",
      transcript.slice(0, 12000),
    ]
      .filter(Boolean)
      .join("\n");
  }

  return [
    "Analisis transkrip rapat ini (Bahasa Indonesia / campuran, hasil mesin STT, mungkin ada salah dengar).",
    `Waktu sekarang (Asia/Jakarta): ${nowIsoWib} (${weekday}, ${todayYmd}, UTC+07:00).`,
    sourceLine,
    "",
    "Balas HANYA satu objek JSON valid dengan skema PERSIS ini:",
    "{",
    '  "title": "ringkasan judul rapat singkat (maks 80 karakter)",',
    '  "summaryMarkdown": "## Ringkasan\\n2-3 kalimat...\\n\\n## Poin Penting\\n- ...\\n\\n## Keputusan\\n- ...",',
    '  "tasks": [ { "title": "tugas konkret", "quadrant": "Q1|Q2|Q3|Q4", "dueDate": "YYYY-MM-DDTHH:mm:00+07:00" | null } ],',
    '  "events": [ { "title": "judul acara/rapat terjadwal", "date": "YYYY-MM-DDTHH:mm:00+07:00" } ]',
    "}",
    "",
    "ATURAN:",
    "1. Tulis title dan summaryMarkdown dalam Bahasa Indonesia. Poin Penting maks 6 bullet; pada Keputusan tulis 'Belum ada keputusan' jika tidak ada.",
    "2. Ubah waktu relatif seperti 'besok jam 10', 'Jumat ini', 'lusa jam 2 siang' menjadi timestamp ISO-8601 dengan offset '+07:00' berdasarkan waktu Asia/Jakarta sekarang di atas.",
    "3. Kuadran Eisenhower: Q1 penting+mendesak, Q2 penting+tidak mendesak, Q3 mendesak+tidak penting, Q4 tidak keduanya (default Q2 bila ragu).",
    "4. Masukkan tindak lanjut/pekerjaan ke 'tasks', dan jadwal rapat/pertemuan/agenda mendatang ke 'events'.",
    "5. Jangan mengarang tugas, acara, atau keputusan yang tidak ada di transkrip; kembalikan array kosong [] bila tidak ada.",
    "",
    "TRANSKRIP:",
    transcript.slice(0, 12000),
  ]
    .filter(Boolean)
    .join("\n");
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

// Transkrip / rekaman audio rapat -> transkripsi Deepgram + ringkasan terstruktur + deteksi otomatis tugas/jadwal + simpan Note & Notulen.
export async function POST(req: NextRequest) {
  let savedAudioAbsPath: string | null = null;
  let savedAudioFreshly = false;

  try {
    const userId = await getSessionUserId();
    if (!userId) return NextResponse.json({ error: "belum login" }, { status: 401 });

    const contentType = (req.headers.get("content-type") || "").toLowerCase();

    let audioBlob: Blob | null = null;
    let rawTranscript = "";
    let sourceTitle = "";
    let mode: "online" | "offline" = "offline";
    let lang: "id" | "en" = "id";
    let dgLang: "id" | "en" | "multi" = "multi";
    let autoCreate = true;
    let rawMeetingId = "";
    let providedSegments: NotulenSegment[] = [];
    let providedDuration = 0;

    if (contentType.includes("multipart/form-data")) {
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
      rawTranscript = typeof form.get("transcript") === "string" ? String(form.get("transcript")).trim() : "";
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
      rawMeetingId = typeof form.get("meetingId") === "string" ? String(form.get("meetingId")).trim() : "";
      providedSegments = parseProvidedSegments(form.get("segments"));
      const parsedDur = Number(form.get("duration"));
      if (Number.isFinite(parsedDur) && parsedDur > 0) providedDuration = roundSec(parsedDur);
    } else {
      const body = await req.json().catch(() => ({}));
      rawTranscript = typeof body?.transcript === "string" ? body.transcript.trim() : "";
      sourceTitle =
        typeof body?.sourceTitle === "string" ? body.sourceTitle.trim().slice(0, 120) : "";
      mode = body?.mode === "online" ? "online" : "offline";
      const rawLang = typeof body?.lang === "string" ? body.lang.trim() : "";
      lang = rawLang === "en" ? "en" : "id";
      dgLang = rawLang === "id" || rawLang === "en" || rawLang === "multi" ? rawLang : "multi";
      autoCreate = body?.autoCreate !== false;
      rawMeetingId = typeof body?.meetingId === "string" ? body.meetingId.trim() : "";
      providedSegments = parseProvidedSegments(body?.segments);
      if (typeof body?.duration === "number" && Number.isFinite(body.duration) && body.duration > 0) {
        providedDuration = roundSec(body.duration);
      }
    }

    const meetingId = sanitizeMeetingId(rawMeetingId) || crypto.randomUUID();

    let dgResult: { transcript: string; segments: NotulenSegment[]; duration: number } | null = null;
    if (audioBlob) {
      if (audioBlob.size > MAX_AUDIO_BYTES) {
        return NextResponse.json(
          { error: lang === "en" ? "Audio file is too large" : "ukuran audio terlalu besar" },
          { status: 413 },
        );
      }
      const audioBuf = Buffer.from(await audioBlob.arrayBuffer());
      if (audioBuf.length > 0) {
        const fmt = detectAudioFormat(audioBlob);
        const saved = await saveMeetingAudio(meetingId, audioBuf, fmt.ext);
        savedAudioAbsPath = saved.absPath;
        savedAudioFreshly = true;

        if (providedSegments.length === 0) {
          dgResult = await transcribeMeetingAudio(audioBuf, fmt.contentType, dgLang);
        }
      }
    }

    const transcript = (dgResult?.transcript || rawTranscript).trim();
    if (transcript.length < 15) {
      if (savedAudioFreshly && savedAudioAbsPath) {
        await unlink(savedAudioAbsPath).catch(() => {});
      }
      return NextResponse.json(
        { error: lang === "en" ? "Transcript is too short" : "transkrip terlalu pendek" },
        { status: 400 },
      );
    }

    const dgSegments = dgResult?.segments || [];
    const durationCandidate =
      providedDuration > 0
        ? providedDuration
        : dgResult?.duration && dgResult.duration > 0
          ? dgResult.duration
          : 0;

    const segments: NotulenSegment[] =
      providedSegments.length > 0
        ? providedSegments
        : dgSegments.length > 0
          ? dgSegments
          : buildFallbackSegments(transcript, durationCandidate);

    const duration =
      durationCandidate > 0
        ? durationCandidate
        : segments.length > 0
          ? roundSec(Math.max(...segments.map((s) => s.end)))
          : 0;

    const now = new Date();
    const prompt = buildMeetingPrompt(transcript, now, lang, sourceTitle);
    const rawAi = await jalankanAi(userId, prompt, lang);
    const parsed = parseMeetingJson(rawAi);

    const fallbackSummary = stripCodeFences(rawAi) || transcript.slice(0, 600);
    const summaryMarkdown =
      parsed && typeof parsed.summaryMarkdown === "string" && parsed.summaryMarkdown.trim()
        ? parsed.summaryMarkdown.trim()
        : parsed && typeof parsed.summary === "string" && parsed.summary.trim()
          ? parsed.summary.trim()
          : fallbackSummary;

    const stamp = now.toLocaleString(lang === "en" ? "en-US" : "id-ID", {
      timeZone: "Asia/Jakarta",
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
    const aiTitle =
      parsed && typeof parsed.title === "string" ? parsed.title.trim().slice(0, 120) : "";
    const title = (
      aiTitle ||
      (sourceTitle
        ? `${sourceTitle} — ${stamp}`
        : `${lang === "en" ? "Meeting" : "Rapat"} ${stamp}`)
    ).slice(0, 120);

    const createdTasks: CreatedTaskDto[] = [];
    const createdEvents: CreatedEventDto[] = [];
    const allDates: Date[] = [];

    if (autoCreate && parsed) {
      const rawTasks = Array.isArray(parsed.tasks) ? parsed.tasks.slice(0, 15) : [];
      for (const item of rawTasks) {
        if (!item || typeof item !== "object") continue;
        const t = item as Record<string, unknown>;
        const taskTitle = String(t.title || "").trim().slice(0, 200);
        if (!taskTitle) continue;
        const quadrant = VALID_QUADRANTS.has(String(t.quadrant || ""))
          ? String(t.quadrant)
          : "Q2";
        const dueDate = t.dueDate ? parseJakartaDate(t.dueDate) : null;

        const row = await prisma.task.create({
          data: {
            userId,
            title: taskTitle,
            quadrant,
            status: "TODO",
            type: "TASK",
            dueDate,
          },
        });
        if (row.dueDate) allDates.push(row.dueDate);
        createdTasks.push({
          id: row.id,
          title: row.title,
          quadrant: row.quadrant,
          dueDate: row.dueDate ? row.dueDate.toISOString() : null,
        });
      }

      const rawEvents = Array.isArray(parsed.events) ? parsed.events.slice(0, 10) : [];
      for (const item of rawEvents) {
        if (!item || typeof item !== "object") continue;
        const ev = item as Record<string, unknown>;
        const eventTitle = String(ev.title || "").trim().slice(0, 200);
        if (!eventTitle) continue;
        const dueDate = parseJakartaDate(ev.date ?? ev.dueDate);

        const row = await prisma.task.create({
          data: {
            userId,
            title: eventTitle,
            quadrant: "Q2",
            status: "TODO",
            type: "EVENT",
            dueDate,
          },
        });
        if (row.dueDate) allDates.push(row.dueDate);
        createdEvents.push({
          id: row.id,
          title: row.title,
          dueDate: row.dueDate ? row.dueDate.toISOString() : null,
        });
      }

      if (createdTasks.length > 0 || createdEvents.length > 0) {
        await invalidateTaskCaches(userId, ...allDates);
      }
    }

    const actionsMarkdown = buildActionMarkdown(lang, createdTasks, createdEvents);
    const transcriptHeading = lang === "en" ? "## Transcript" : "## Transkrip";
    const contentParts = [summaryMarkdown];
    if (actionsMarkdown) contentParts.push(actionsMarkdown);
    contentParts.push(`---\n\n${transcriptHeading}\n\n${transcript}`);
    const noteContent = `${contentParts.join("\n\n")}\n\n${MEETING_MARKER_PREFIX}${meetingId} -->`;

    const note = await prisma.note.create({
      data: {
        title,
        content: noteContent,
        aiSummary: summaryMarkdown,
        userId,
      },
    });

    const audioFile = findMeetingAudioFile(meetingId);
    const hasAudio = Boolean(audioFile);
    const audioUrl = hasAudio && audioFile ? `/api/file/meetings/${meetingId}.${audioFile.ext}` : "";

    const record: NotulenRecord = {
      id: meetingId,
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
    };
    await saveNotulenRecord(record);

    return NextResponse.json({
      ...record,
      noteId: note.id,
      meetingId,
    });
  } catch (e: unknown) {
    console.error("MEETING gagal:", e);
    const m = e instanceof Error ? e.message : String(e);
    const pesan = m.includes("AI lokal")
      ? "Ringkasan gagal: AI lokal tidak menjawab. Cek Setting → Mesin AI → Uji mesin."
      : "Ringkasan gagal dibuat. Transkrip masih bisa disimpan ulang.";
    return NextResponse.json({ error: pesan }, { status: 503 });
  }
}
