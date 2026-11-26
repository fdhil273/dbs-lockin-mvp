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
  getNotulenRecord,
  sanitizeMeetingId,
  saveMeetingAudio,
  saveNotulenRecord,
} from "@/lib/meeting-store";
import { prisma } from "@/lib/prisma";
import { checkAiQuota } from "@/lib/rate-limit";
import { PayloadTooLargeError, readBodyWithLimit } from "@/lib/read-body";
import { getSessionUserId } from "@/lib/session";
import { transcribeAudioBuffer } from "@/lib/stt";

const VALID_QUADRANTS = new Set(["Q1", "Q2", "Q3", "Q4"]);
const MAX_AUDIO_BYTES = 100 * 1024 * 1024; // 100 MB
const MAX_MULTIPART_BYTES = MAX_AUDIO_BYTES + 2 * 1024 * 1024;
const MAX_JSON_BYTES = 2 * 1024 * 1024;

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

// Transkrip / rekaman audio rapat -> transkripsi Deepgram/Gemini + ringkasan terstruktur + deteksi otomatis tugas/jadwal + simpan Note & Notulen.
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

    let sttResult: {
      transcript: string;
      segments: NotulenSegment[];
      duration: number;
      provider: "deepgram" | "gemini";
    } | null = null;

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
    const prompt = buildMeetingPrompt(transcript, now, lang, sourceTitle);
    const systemInstruction =
      lang === "en"
        ? "You are a meeting assistant. Reply ONLY with valid JSON, without markdown code fences or extra prose."
        : "Kamu asisten rapat. Balas HANYA JSON valid, tanpa code fence atau penjelasan tambahan.";

    const rawAi = await invokeAiJson(userId, prompt, systemInstruction);
    const parsed = parseAiJsonObject(rawAi);

    const fallbackSummary = stripMarkdownCodeFences(rawAi) || transcript.slice(0, 600);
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

    const { createdTasks, createdEvents, allDates, note } = await prisma.$transaction(
      async (tx) => {
        const tasksOut: CreatedTaskDto[] = [];
        const eventsOut: CreatedEventDto[] = [];
        const datesOut: Date[] = [];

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
            const parsedDue = t.dueDate ? parseJakartaDate(t.dueDate) : null;
            const dueDate = parsedDue && !Number.isNaN(parsedDue.getTime()) ? parsedDue : null;

            const row = await tx.task.create({
              data: {
                userId,
                title: taskTitle,
                quadrant,
                status: "TODO",
                type: "TASK",
                dueDate,
              },
            });
            if (row.dueDate) datesOut.push(row.dueDate);
            tasksOut.push({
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
            const parsedDue = parseJakartaDate(ev.date ?? ev.dueDate);
            const dueDate = parsedDue && !Number.isNaN(parsedDue.getTime()) ? parsedDue : null;

            const row = await tx.task.create({
              data: {
                userId,
                title: eventTitle,
                quadrant: "Q2",
                status: "TODO",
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
      await invalidateTaskCaches(userId, ...allDates);
    }

    const audioFile = findMeetingAudioFile(meetingId);
    const audioUrl = audioFile ? `/api/file/meetings/${meetingId}.${audioFile.ext}` : "";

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
    };
    await saveNotulenRecord(record);

    const { ownerId: _ownerId, ...publicRecord } = record;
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
