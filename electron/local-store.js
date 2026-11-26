const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const JAKARTA_TZ = "Asia/Jakarta";
const VALID_QUADRANTS = new Set(["Q1", "Q2", "Q3", "Q4"]);
const VALID_EXTS = new Set(["webm", "ogg", "m4a", "mp4", "wav", "mp3"]);

function roundTime(val) {
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.round(n * 1000) / 1000;
}

function formatLocalYmd(dateInput = new Date(), tz = JAKARTA_TZ) {
  const dt = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(dt.getTime())) return "";
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(dt);
}

function formatJakartaDateTime(dateInput = new Date()) {
  const dt = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(dt.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: JAKARTA_TZ,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(dt);
  const get = (type) => (parts.find((p) => p.type === type) || {}).value || "00";
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}:${get("second")}+07:00`;
}

function parseJakartaDate(raw) {
  if (raw instanceof Date) return Number.isNaN(raw.getTime()) ? null : raw;
  const s = typeof raw === "string" ? raw.trim() : "";
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const d = new Date(`${s}T09:00:00+07:00`);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(s) ? s.replace(" ", "T") : s;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(normalized)) {
    const withSec = normalized.length === 16 ? `${normalized}:00` : normalized;
    const d = new Date(`${withSec}+07:00`);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

function sanitizeMeetingId(id) {
  const s = typeof id === "string" ? id.trim() : "";
  return /^[a-zA-Z0-9_-]{4,64}$/.test(s) ? s : null;
}

function sanitizeExt(ext) {
  const clean = String(ext || "webm")
    .trim()
    .toLowerCase()
    .replace(/^\./, "");
  return VALID_EXTS.has(clean) ? clean : "webm";
}

function writeJsonAtomic(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  const json = JSON.stringify(data, null, 2);
  fs.writeFileSync(tmp, json, "utf8");
  try {
    fs.renameSync(tmp, filePath);
  } catch {
    fs.writeFileSync(filePath, json, "utf8");
    try {
      fs.unlinkSync(tmp);
    } catch {}
  }
}

/**
 * Builds fallback timestamped segments when word-level STT timestamps are unavailable.
 */
function buildFallbackSegments(transcript, duration = 0) {
  const text = String(transcript || "").trim();
  if (!text) return [];
  const rawChunks = text
    .split(/(?<=[.!?])\s+|\r?\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const chunks = rawChunks.length ? rawChunks : [text];

  const allWordsCount = chunks.reduce((acc, c) => acc + c.split(/\s+/).filter(Boolean).length, 0);
  const totalDur = Number(duration) > 0 ? Number(duration) : Math.max(1, allWordsCount * 0.42);
  const step = totalDur / Math.max(1, allWordsCount);

  let cursor = 0;
  return chunks.map((chunk, idx) => {
    const tokens = chunk.split(/\s+/).filter(Boolean);
    const words = tokens.map((w) => {
      const s = roundTime(cursor);
      cursor += step;
      const e = roundTime(cursor);
      return { w, s, e };
    });
    return {
      id: idx + 1,
      speaker: null,
      start: words.length ? words[0].s : roundTime(cursor),
      end: words.length ? words[words.length - 1].e : roundTime(cursor),
      text: chunk,
      words,
    };
  });
}

function mapWordList(rawWords) {
  if (!Array.isArray(rawWords)) return [];
  const mapped = [];
  for (const w of rawWords) {
    const token = String((w && (w.punctuated_word || w.word || w.w)) || "").trim();
    if (!token) continue;
    const s = roundTime(w.start ?? w.s ?? 0);
    const e = roundTime(Math.max(s, Number(w.end ?? w.e ?? s)));
    mapped.push({ w: token, s, e });
  }
  return mapped;
}

function groupWordsIntoSegments(rawWords) {
  const segments = [];
  let bucket = [];
  let bucketSpeaker = null;
  let lastEnd = 0;

  const flush = () => {
    if (!bucket.length) return;
    const words = bucket.map((item) => ({ w: item.w, s: item.s, e: item.e }));
    segments.push({
      id: segments.length + 1,
      speaker: bucketSpeaker,
      start: words[0].s,
      end: words[words.length - 1].e,
      text: words.map((x) => x.w).join(" "),
      words,
    });
    bucket = [];
  };

  for (const raw of rawWords) {
    const token = String((raw && (raw.punctuated_word || raw.word)) || "").trim();
    if (!token) continue;
    const s = roundTime(raw.start ?? 0);
    const e = roundTime(Math.max(s, Number(raw.end ?? s)));
    const sp = typeof raw.speaker === "number" ? raw.speaker : null;

    const speakerChanged = bucket.length > 0 && sp !== bucketSpeaker;
    const longPause = bucket.length > 0 && s - lastEnd > 1.25;
    if (speakerChanged || longPause || bucket.length >= 20) {
      flush();
    }

    if (!bucket.length) bucketSpeaker = sp;
    bucket.push({ w: token, s, e });
    lastEnd = e;

    if (/[.!?]$/.test(token) && bucket.length >= 4) {
      flush();
    }
  }
  flush();
  return segments;
}

/**
 * Calls Deepgram nova-3 with utterances, diarization, smart_format, and word timestamps.
 */
async function transcribeDetailed(buf, dgLang = "multi", deepgramKey = "") {
  const key = String(deepgramKey || "").trim();
  if (!key) throw new Error("kunci Deepgram kosong di .env");
  const lang = ["id", "en", "multi"].includes(dgLang) ? dgLang : "multi";
  const url =
    `https://api.deepgram.com/v1/listen?model=nova-3&language=${encodeURIComponent(lang)}` +
    "&utterances=true&diarize=true&smart_format=true&punctuate=true";

  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: "Token " + key,
      "Content-Type": "audio/webm",
    },
    body: buf,
    signal: AbortSignal.timeout(60000),
  });
  if (!res.ok) throw new Error("Deepgram " + res.status);

  const json = await res.json();
  const alt = json?.results?.channels?.[0]?.alternatives?.[0] || {};
  const transcript = String(alt.transcript || "").trim();
  const utterances = Array.isArray(json?.results?.utterances) ? json.results.utterances : [];

  let segments = [];
  if (utterances.length > 0) {
    segments = utterances
      .map((u, idx) => {
        const words = mapWordList(u.words);
        const text = String(u.transcript || "").trim() || words.map((w) => w.w).join(" ");
        if (!text) return null;
        return {
          id: idx + 1,
          speaker: typeof u.speaker === "number" ? u.speaker : null,
          start: roundTime(u.start ?? (words[0] ? words[0].s : 0)),
          end: roundTime(u.end ?? (words.length ? words[words.length - 1].e : 0)),
          text,
          words,
        };
      })
      .filter(Boolean);
  } else if (Array.isArray(alt.words) && alt.words.length > 0) {
    segments = groupWordsIntoSegments(alt.words);
  } else if (transcript) {
    segments = buildFallbackSegments(transcript, Number(json?.metadata?.duration) || 0);
  }

  const maxSegEnd = segments.reduce((m, s) => Math.max(m, Number(s.end) || 0), 0);
  const duration = roundTime(Number(json?.metadata?.duration) || maxSegEnd || 0);
  const fullTranscript = transcript || segments.map((s) => s.text).join(" ").trim();

  return {
    transcript: fullTranscript,
    duration,
    segments,
  };
}

const NUMBER_WORDS = {
  satu: 1,
  one: 1,
  dua: 2,
  two: 2,
  tiga: 3,
  three: 3,
  empat: 4,
  four: 4,
  lima: 5,
  five: 5,
  enam: 6,
  six: 6,
  tujuh: 7,
  seven: 7,
  delapan: 8,
  eight: 8,
  sembilan: 9,
  nine: 9,
  sepuluh: 10,
  ten: 10,
  sebelas: 11,
  eleven: 11,
  duabelas: 12,
  "dua belas": 12,
  twelve: 12,
};

const WEEKDAY_MAP = {
  minggu: 0,
  sunday: 0,
  senin: 1,
  monday: 1,
  selasa: 2,
  tuesday: 2,
  rabu: 3,
  wednesday: 3,
  kamis: 4,
  thursday: 4,
  jumat: 5,
  "jum'at": 5,
  friday: 5,
  sabtu: 6,
  saturday: 6,
};

function getJakartaNowParts(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: JAKARTA_TZ,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(now);
  const get = (t) => Number((parts.find((p) => p.type === t) || {}).value || 0);
  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
    hour: get("hour"),
    minute: get("minute"),
  };
}

function addDaysYmd(baseYmd, offsetDays) {
  const [y, m, d] = baseYmd.split("-").map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d + offsetDays));
  const yy = utc.getUTCFullYear();
  const mm = String(utc.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(utc.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

function extractDateTimeFromText(text, now = new Date()) {
  const lower = String(text || "").toLowerCase();
  const todayYmd = formatLocalYmd(now, JAKARTA_TZ);
  let targetYmd = null;
  let explicitDate = false;

  if (/\b(day after tomorrow|lusa)\b/i.test(lower)) {
    targetYmd = addDaysYmd(todayYmd, 2);
    explicitDate = true;
  } else if (/\b(besok|tomorrow|tmrw)\b/i.test(lower)) {
    targetYmd = addDaysYmd(todayYmd, 1);
    explicitDate = true;
  } else if (/\b(hari ini|today|malam ini|tonight)\b/i.test(lower)) {
    targetYmd = todayYmd;
    explicitDate = true;
  } else {
    const isoMatch = /\b(\d{4}-\d{2}-\d{2})\b/.exec(lower);
    if (isoMatch) {
      targetYmd = isoMatch[1];
      explicitDate = true;
    } else {
      for (const [name, targetDay] of Object.entries(WEEKDAY_MAP)) {
        const re = new RegExp(`\\b${name}(?:\\s+(?:depan|next))?\\b`, "i");
        if (re.test(lower)) {
          const [y, m, d] = todayYmd.split("-").map(Number);
          const curDow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
          let diff = (targetDay - curDow + 7) % 7;
          if (diff === 0 && /\b(depan|next)\b/i.test(lower)) diff = 7;
          targetYmd = addDaysYmd(todayYmd, diff);
          explicitDate = true;
          break;
        }
      }
    }
  }

  let hour = null;
  let minute = 0;
  let explicitTime = false;

  const numTimeMatch = /(?:jam|pukul|at|@)\s*(\d{1,2})(?:[:.](\d{2}))?(?![\d-])\s*(am|pm|pagi|siang|sore|malam|petang)?/i.exec(lower);
  const amPmMatch = /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i.exec(lower);
  const bareClockMatch = /\b([01]?\d|2[0-3]):([0-5]\d)\b/.exec(lower);

  const chosenMatch = numTimeMatch || amPmMatch || bareClockMatch;
  if (chosenMatch) {
    hour = Number(chosenMatch[1]);
    minute = chosenMatch[2] ? Number(chosenMatch[2]) : 0;
    const period = (chosenMatch[3] || "").toLowerCase();
    if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
      if ((period === "pm" || period === "sore" || period === "malam" || period === "petang") && hour < 12) {
        hour += 12;
      } else if (period === "siang" && hour >= 1 && hour <= 4) {
        hour += 12;
      } else if (period === "am" && hour === 12) {
        hour = 0;
      } else if (!period && hour < 12 && /\b(sore|malam|petang)\b/i.test(lower)) {
        hour += 12;
      }
      explicitTime = true;
    } else {
      hour = null;
    }
  } else {
    const wordMatch = /(?:jam|pukul|at)\s+(dua belas|[a-z]+)\s*(am|pm|pagi|siang|sore|malam|petang)?/i.exec(lower);
    if (wordMatch && NUMBER_WORDS[wordMatch[1]] !== undefined) {
      hour = NUMBER_WORDS[wordMatch[1]];
      const period = (wordMatch[2] || "").toLowerCase();
      if ((period === "pm" || period === "sore" || period === "malam" || period === "petang") && hour < 12) {
        hour += 12;
      } else if (!period && hour < 12 && /\b(sore|malam|petang)\b/i.test(lower)) {
        hour += 12;
      }
      explicitTime = true;
    }
  }

  if (!targetYmd && explicitTime) {
    targetYmd = todayYmd;
  }

  if (!targetYmd) {
    return { dueDate: null, hasDate: false, hasTime: false };
  }

  const finalHour = hour !== null ? hour : 9;
  const finalMin = hour !== null ? minute : 0;
  const hh = String(finalHour).padStart(2, "0");
  const mm = String(finalMin).padStart(2, "0");
  return {
    dueDate: `${targetYmd}T${hh}:${mm}:00+07:00`,
    hasDate: explicitDate,
    hasTime: explicitTime,
  };
}

function cleanParsedTitle(rawText) {
  let s = String(rawText || "").trim();
  s = s
    .replace(/\bQ[1-4]\b/gi, " ")
    .replace(/\b(day after tomorrow|tomorrow|tmrw|today|tonight|hari ini|besok|lusa|malam ini)\b/gi, " ")
    .replace(/\b(senin|selasa|rabu|kamis|jumat|jum'at|sabtu|minggu|monday|tuesday|wednesday|thursday|friday|saturday|sunday)(?:\s+(?:depan|next))?\b/gi, " ")
    .replace(
      /(?:jam|pukul|at|@)\s*(?:\d{1,2}(?:[:.]\d{2})?(?![\d-])|dua belas|duabelas|satu|dua|tiga|empat|lima|enam|tujuh|delapan|sembilan|sepuluh|sebelas|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b\s*(?:am|pm|pagi|siang|sore|malam|petang)?/gi,
      " "
    )
    .replace(/\b\d{1,2}(?::\d{2})?\s*(?:am|pm)\b/gi, " ")
    .replace(/\b([01]?\d|2[0-3]):[0-5]\d\b/g, " ")
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, " ")
    .replace(/^(?:tolong|please|ingatkan(?:\s+saya)?|remind\s+me(?:\s+to)?|buat(?:kan)?|tambah(?:kan)?|add|catat|aku\s+ada|saya\s+ada|ada)\s+/i, "")
    .replace(/\b(pagi|siang|sore|malam|petang)\b/gi, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s,.:;-]+|[\s,.:;-]+$/g, "")
    .trim();

  if (!s) s = String(rawText || "").trim().slice(0, 120);
  if (!s) return "";
  return s.charAt(0).toUpperCase() + s.slice(1, 140);
}

function detectQuadrant(text, isEvent, hasDate) {
  const qMatch = /\b(Q[1-4])\b/i.exec(text);
  if (qMatch) return qMatch[1].toUpperCase();
  if (/\b(urgent|mendesak|segera|asap|darurat|deadline|hari ini|today|kritis|critical)\b/i.test(text)) {
    return "Q1";
  }
  if (/\b(delegate|delegasi|titip)\b/i.test(text)) return "Q3";
  if (isEvent || hasDate || /\b(penting|important|belajar|study|rencana|plan|project|laporan|report)\b/i.test(text)) {
    return "Q2";
  }
  return "Q4";
}

function classifyTaskOrEvent(text, hasTime) {
  const hasTaskVerb =
    /\b(tugas|task|todo|pr|kerjakan|selesaikan|kirim|submit|upload|bayar|beli|perbaiki|fix|finish|complete|send|prepare|siapkan|buat|bikin|review|cek|tulis|baca|belajar|study|pelajari)\b/i.test(
      text
    );
  const hasEventNoun =
    /\b(rapat|meeting|jadwal|schedule|acara|event|ketemu|temu|pertemuan|zoom|gmeet|google meet|teams|call|sync|standup|sprint|demo|presentasi|interview|wawancara|kuliah|kelas|seminar|webinar|dokter|dentist|appointment|lunch|dinner)\b/i.test(
      text
    );
  if (hasEventNoun && !/\b(siapkan|prepare|kirim|send|buat materi)\b/i.test(text)) return "EVENT";
  if (hasTaskVerb) return "TASK";
  if (hasEventNoun || hasTime) return "EVENT";
  return "TASK";
}

/**
 * Deterministic Indonesian + English NLP parser used when offline or Gemini is unavailable.
 */
function parseVoiceDeterministic(transcript, now = new Date()) {
  const raw = String(transcript || "").trim();
  if (!raw) return { message: "", tasks: [], events: [] };

  const clauses = raw
    .split(/\s*[;\n]+\s*|\s+(?:lalu|kemudian|and then)\s+/i)
    .map((c) => c.trim())
    .filter((c) => c.length >= 2);

  const tasks = [];
  const events = [];

  for (const clause of clauses) {
    const dt = extractDateTimeFromText(clause, now);
    const kind = classifyTaskOrEvent(clause, dt.hasTime);
    const title = cleanParsedTitle(clause) || clause.slice(0, 100);
    const quadrant = detectQuadrant(clause, kind === "EVENT", dt.hasDate);

    if (kind === "EVENT") {
      events.push({
        title,
        dueDate: dt.dueDate || formatJakartaDateTime(now),
      });
    } else {
      tasks.push({
        title,
        quadrant,
        dueDate: dt.dueDate,
      });
    }
  }

  return {
    message: "Disimpan secara lokal (sinkron otomatis saat aplikasi utama terbuka).",
    tasks,
    events,
  };
}

function stripJsonFences(raw) {
  return String(raw || "")
    .trim()
    .replace(/^```(?:json|markdown|md)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
}

function parseJsonObjectSafe(raw) {
  const unfenced = stripJsonFences(raw);
  try {
    const parsed = JSON.parse(unfenced);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    const start = unfenced.indexOf("{");
    const end = unfenced.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        const parsed = JSON.parse(unfenced.slice(start, end + 1));
        return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
      } catch {
        return null;
      }
    }
    return null;
  }
}

async function callGeminiJson(prompt, geminiKey, timeoutMs = 8000) {
  const key = String(geminiKey || "").trim();
  if (!key) return null;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(key)}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal: AbortSignal.timeout(timeoutMs),
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig: {
        responseMimeType: "application/json",
        temperature: 0.2,
      },
    }),
  });
  if (!res.ok) return null;
  const j = await res.json();
  const text = j?.candidates?.[0]?.content?.parts?.[0]?.text || "";
  return parseJsonObjectSafe(text);
}

function extractMeetingDeterministic(transcript, { sourceTitle = "", lang = "id", now = new Date() } = {}) {
  const clean = String(transcript || "").trim();
  const sentences = clean
    .split(/(?<=[.!?])\s+|\r?\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 4);

  const tasks = [];
  const events = [];

  for (const s of sentences) {
    const looksTask =
      /\b(tugas|task|todo|tolong|harus|perlu|akan|kerjakan|selesaikan|kirim|buat|siapkan|follow[\s-]?up|action|need to|will|must|please|send|finish|prepare|review|fix|Q[1-4])\b/i.test(
        s
      );
    const dt = extractDateTimeFromText(s, now);
    const looksEvent =
      /\b(rapat|meeting|jadwal|schedule|sync|call|demo|presentasi|interview|ketemu|pertemuan)\b/i.test(s) &&
      (dt.hasDate || dt.hasTime);

    if (looksEvent && events.length < 6) {
      events.push({
        title: cleanParsedTitle(s) || s.slice(0, 90),
        dueDate: dt.dueDate || formatJakartaDateTime(now),
      });
    } else if (looksTask && tasks.length < 10) {
      tasks.push({
        title: cleanParsedTitle(s) || s.slice(0, 90),
        quadrant: detectQuadrant(s, false, dt.hasDate),
        dueDate: dt.dueDate,
      });
    }
  }

  const stamp = now.toLocaleString(lang === "en" ? "en-US" : "id-ID", {
    timeZone: JAKARTA_TZ,
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
  const title = (
    sourceTitle
      ? `${sourceTitle} — ${stamp}`
      : `${lang === "en" ? "Meeting" : "Rapat"} ${stamp}`
  ).slice(0, 120);

  const bullets = sentences.slice(0, 5).map((s) => `- ${s}`);
  const summary =
    lang === "en"
      ? `## Summary\n${sentences.slice(0, 2).join(" ") || clean.slice(0, 260)}\n\n## Key Points\n${bullets.join("\n") || "- Recorded locally"}\n\n## Decisions\n- Saved locally for sync`
      : `## Ringkasan\n${sentences.slice(0, 2).join(" ") || clean.slice(0, 260)}\n\n## Poin Penting\n${bullets.join("\n") || "- Tersimpan secara lokal"}\n\n## Keputusan\n- Menunggu sinkronisasi ke aplikasi utama`;

  return { title, summary, tasks, events };
}

function createLocalStore({ sharedDir }) {
  if (!sharedDir) throw new Error("sharedDir is required for local-store");
  const storePath = path.join(sharedDir, "local-store.json");
  const meetingsDir = path.join(sharedDir, "uploads", "meetings");

  function ensureDirs() {
    fs.mkdirSync(sharedDir, { recursive: true });
    fs.mkdirSync(meetingsDir, { recursive: true });
  }

  function readStore() {
    try {
      if (fs.existsSync(storePath)) {
        const raw = JSON.parse(fs.readFileSync(storePath, "utf8"));
        return {
          items: Array.isArray(raw?.items) ? raw.items : [],
          pendingOps: Array.isArray(raw?.pendingOps) ? raw.pendingOps : [],
          meetings: Array.isArray(raw?.meetings) ? raw.meetings : [],
        };
      }
    } catch {}
    return { items: [], pendingOps: [], meetings: [] };
  }

  function writeStore(data) {
    ensureDirs();
    writeJsonAtomic(storePath, {
      items: Array.isArray(data.items) ? data.items : [],
      pendingOps: Array.isArray(data.pendingOps) ? data.pendingOps : [],
      meetings: Array.isArray(data.meetings) ? data.meetings : [],
    });
  }

  function normalizeItemInput(input) {
    const title = String(input?.title || "").trim().slice(0, 200);
    const type = input?.type === "EVENT" ? "EVENT" : "TASK";
    const quadrant = VALID_QUADRANTS.has(input?.quadrant)
      ? input.quadrant
      : type === "EVENT"
        ? "Q2"
        : "Q4";
    const parsedDue = input?.dueDate ? parseJakartaDate(input.dueDate) : input?.when ? parseJakartaDate(input.when) : null;
    const dueIso = parsedDue ? formatJakartaDateTime(parsedDue) : null;
    const nowIso = new Date().toISOString();
    return {
      id: "local-" + crypto.randomUUID(),
      title,
      type,
      quadrant,
      status: input?.status === "DONE" ? "DONE" : "TODO",
      dueDate: dueIso,
      synced: false,
      remoteId: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  }

  function queuePendingOp(kind, payload, extra = {}) {
    const store = readStore();
    const op = {
      id: "op-" + crypto.randomUUID(),
      kind,
      payload,
      ...extra,
      createdAt: new Date().toISOString(),
    };
    store.pendingOps.push(op);
    writeStore(store);
    return op;
  }

  function getPendingOps() {
    return readStore().pendingOps.slice();
  }

  function createLocalItem(input, { queueOp = true } = {}) {
    const item = normalizeItemInput(input);
    if (!item.title) throw new Error("judul kosong");
    const store = readStore();
    store.items.push(item);
    let op = null;
    if (queueOp) {
      op = {
        id: "op-" + crypto.randomUUID(),
        kind: "create",
        payload: {
          title: item.title,
          type: item.type,
          quadrant: item.quadrant,
          when: item.dueDate || undefined,
        },
        localItemIds: [item.id],
        createdAt: new Date().toISOString(),
      };
      store.pendingOps.push(op);
    }
    writeStore(store);
    return { item, op };
  }

  async function processVoiceOffline(transcript, { geminiKey = "", lang = "id" } = {}) {
    const text = String(transcript || "").trim();
    if (!text) return { transcript: "", message: "", created: [], offline: true };

    const now = new Date();
    let parsed = null;

    if (geminiKey) {
      const prompt = [
        `Waktu sekarang (Asia/Jakarta): ${formatJakartaDateTime(now)} (${formatLocalYmd(now)}).`,
        "Ekstrak tugas dan jadwal dari kalimat berikut. Balas HANYA JSON valid:",
        '{ "message": "ringkasan 1 kalimat", "tasks": [ { "title": "...", "quadrant": "Q1|Q2|Q3|Q4", "dueDate": "YYYY-MM-DDTHH:mm:00+07:00" | null } ], "events": [ { "title": "...", "date": "YYYY-MM-DDTHH:mm:00+07:00" } ] }',
        `Kalimat: """${text.replace(/"/g, "'")}"""`,
      ].join("\n");
      try {
        parsed = await callGeminiJson(prompt, geminiKey, 8000);
      } catch {
        parsed = null;
      }
    }

    const fallback = parseVoiceDeterministic(text, now);
    const useFallback =
      !parsed ||
      (!Array.isArray(parsed.tasks) && !Array.isArray(parsed.events)) ||
      ((!parsed.tasks || parsed.tasks.length === 0) && (!parsed.events || parsed.events.length === 0));

    const source = useFallback ? fallback : parsed;
    const store = readStore();
    const created = [];
    const localItemIds = [];

    const rawTasks = Array.isArray(source.tasks) ? source.tasks.slice(0, 10) : [];
    for (const t of rawTasks) {
      const title = String(t?.title || "").trim().slice(0, 200);
      if (!title) continue;
      const item = normalizeItemInput({
        title,
        type: "TASK",
        quadrant: VALID_QUADRANTS.has(t?.quadrant) ? t.quadrant : "Q2",
        dueDate: t?.dueDate || null,
      });
      store.items.push(item);
      localItemIds.push(item.id);
      created.push({
        type: "tugas",
        title: item.title,
        id: item.id,
        quadrant: item.quadrant,
        dueDate: item.dueDate,
      });
    }

    const rawEvents = Array.isArray(source.events) ? source.events.slice(0, 10) : [];
    for (const ev of rawEvents) {
      const title = String(ev?.title || "").trim().slice(0, 200);
      if (!title) continue;
      const item = normalizeItemInput({
        title,
        type: "EVENT",
        quadrant: "Q2",
        dueDate: ev?.date || ev?.dueDate || formatJakartaDateTime(now),
      });
      store.items.push(item);
      localItemIds.push(item.id);
      created.push({
        type: "jadwal",
        title: item.title,
        id: item.id,
        dueDate: item.dueDate,
      });
    }

    store.pendingOps.push({
      id: "op-" + crypto.randomUUID(),
      kind: "quick-add",
      payload: { transcript: text },
      localItemIds,
      createdAt: new Date().toISOString(),
    });

    writeStore(store);

    const msg =
      (typeof source.message === "string" && source.message.trim()) ||
      (lang === "en"
        ? "Saved locally (syncs automatically when app opens)."
        : "Disimpan lokal (otomatis sinkron saat app utama dibuka).");

    return {
      transcript: text,
      message: msg,
      created,
      offline: true,
    };
  }

  async function saveStandaloneMeeting({
    audioBuf = null,
    audioExt = "webm",
    transcript = "",
    segments = null,
    duration = 0,
    sourceTitle = "",
    mode = "offline",
    lang = "id",
    geminiKey = "",
    meetingId = null,
  } = {}) {
    ensureDirs();
    const id = sanitizeMeetingId(meetingId) || crypto.randomUUID();
    const ext = sanitizeExt(audioExt);
    const cleanTranscript = String(transcript || "").trim();
    const normMode = mode === "online" ? "online" : "offline";
    const normLang = lang === "en" ? "en" : "id";
    const now = new Date();

    let hasAudio = false;
    if (audioBuf && Buffer.isBuffer(audioBuf) && audioBuf.length > 0) {
      fs.writeFileSync(path.join(meetingsDir, `${id}.${ext}`), audioBuf);
      hasAudio = true;
    } else if (audioBuf && audioBuf instanceof Uint8Array && audioBuf.byteLength > 0) {
      fs.writeFileSync(path.join(meetingsDir, `${id}.${ext}`), Buffer.from(audioBuf));
      hasAudio = true;
    }

    const normalizedSegments =
      Array.isArray(segments) && segments.length > 0
        ? segments.map((seg, idx) => ({
            id: Number(seg.id) || idx + 1,
            speaker: typeof seg.speaker === "number" ? seg.speaker : null,
            start: roundTime(seg.start || 0),
            end: roundTime(seg.end || 0),
            text: String(seg.text || "").trim(),
            words: mapWordList(seg.words),
          }))
        : buildFallbackSegments(cleanTranscript, duration);

    const computedDur =
      roundTime(duration) ||
      normalizedSegments.reduce((m, s) => Math.max(m, Number(s.end) || 0), 0);

    let aiResult = null;
    if (geminiKey && cleanTranscript.length >= 15) {
      const prompt = [
        normLang === "en"
          ? `Analyze this meeting transcript. Current Asia/Jakarta time: ${formatJakartaDateTime(now)} (${formatLocalYmd(now)}).`
          : `Analisis transkrip rapat ini. Waktu sekarang (Asia/Jakarta): ${formatJakartaDateTime(now)} (${formatLocalYmd(now)}).`,
        sourceTitle ? `Source: ${sourceTitle}` : "",
        "Return ONLY valid JSON:",
        '{ "title": "...", "summaryMarkdown": "## Ringkasan\\n...\\n\\n## Poin Penting\\n- ...", "tasks": [ { "title": "...", "quadrant": "Q1|Q2|Q3|Q4", "dueDate": "YYYY-MM-DDTHH:mm:00+07:00" | null } ], "events": [ { "title": "...", "date": "YYYY-MM-DDTHH:mm:00+07:00" } ] }',
        `Transcript:\n${cleanTranscript.slice(0, 12000)}`,
      ]
        .filter(Boolean)
        .join("\n");
      try {
        aiResult = await callGeminiJson(prompt, geminiKey, 8000);
      } catch {
        aiResult = null;
      }
    }

    const fallback = extractMeetingDeterministic(cleanTranscript, {
      sourceTitle,
      lang: normLang,
      now,
    });

    const title =
      (aiResult && typeof aiResult.title === "string" && aiResult.title.trim().slice(0, 120)) ||
      fallback.title;
    const summary =
      (aiResult &&
        ((typeof aiResult.summaryMarkdown === "string" && aiResult.summaryMarkdown.trim()) ||
          (typeof aiResult.summary === "string" && aiResult.summary.trim()))) ||
      fallback.summary;

    const rawTasks = aiResult && Array.isArray(aiResult.tasks) ? aiResult.tasks : fallback.tasks;
    const rawEvents = aiResult && Array.isArray(aiResult.events) ? aiResult.events : fallback.events;

    const store = readStore();
    const createdTasks = [];
    const createdEvents = [];
    const localItemIds = [];

    for (const t of rawTasks.slice(0, 15)) {
      const tTitle = String(t?.title || "").trim().slice(0, 200);
      if (!tTitle) continue;
      const item = normalizeItemInput({
        title: tTitle,
        type: "TASK",
        quadrant: VALID_QUADRANTS.has(t?.quadrant) ? t.quadrant : "Q2",
        dueDate: t?.dueDate || null,
      });
      store.items.push(item);
      localItemIds.push(item.id);
      createdTasks.push({
        id: item.id,
        title: item.title,
        quadrant: item.quadrant,
        dueDate: item.dueDate,
      });
    }

    for (const ev of rawEvents.slice(0, 10)) {
      const eTitle = String(ev?.title || "").trim().slice(0, 200);
      if (!eTitle) continue;
      const item = normalizeItemInput({
        title: eTitle,
        type: "EVENT",
        quadrant: "Q2",
        dueDate: ev?.date || ev?.dueDate || formatJakartaDateTime(now),
      });
      store.items.push(item);
      localItemIds.push(item.id);
      createdEvents.push({
        id: item.id,
        title: item.title,
        dueDate: item.dueDate,
      });
    }

    const record = {
      id,
      title,
      sourceTitle: String(sourceTitle || "").trim(),
      mode: normMode,
      createdAt: now.toISOString(),
      duration: computedDur,
      audioUrl: hasAudio ? `/api/file/meetings/${id}.${ext}` : "",
      summary,
      transcript: cleanTranscript,
      segments: normalizedSegments,
      createdTasks,
      createdEvents,
    };

    writeJsonAtomic(path.join(meetingsDir, `${id}.json`), record);

    const meetingMeta = {
      id,
      noteId: `local-${id}`,
      title: record.title,
      sourceTitle: record.sourceTitle,
      mode: record.mode,
      createdAt: record.createdAt,
      duration: record.duration,
      audioUrl: record.audioUrl,
      synced: false,
    };
    const existingIdx = store.meetings.findIndex((m) => m.id === id);
    if (existingIdx >= 0) store.meetings[existingIdx] = meetingMeta;
    else store.meetings.unshift(meetingMeta);

    store.pendingOps.push({
      id: "op-" + crypto.randomUUID(),
      kind: "meeting",
      payload: {
        meetingId: id,
        audioExt: hasAudio ? ext : null,
        transcript: cleanTranscript,
        segments: normalizedSegments,
        duration: computedDur,
        sourceTitle: record.sourceTitle || undefined,
        mode: record.mode,
        lang: normLang,
        autoCreate: true,
      },
      localItemIds,
      createdAt: now.toISOString(),
    });

    writeStore(store);

    return {
      ...record,
      noteId: `local-${id}`,
      meetingId: id,
      offline: true,
    };
  }

  function getLocalItemsForToday(ymd) {
    const targetYmd = /^\d{4}-\d{2}-\d{2}$/.test(String(ymd || ""))
      ? String(ymd)
      : formatLocalYmd(new Date(), JAKARTA_TZ);
    const todayYmd = formatLocalYmd(new Date(), JAKARTA_TZ);
    const nowMs = Date.now();
    const store = readStore();
    const unsynced = store.items.filter((it) => !it.synced);

    const todayTasks = [];
    const todayEvents = [];
    const overdue = [];
    const noDate = [];

    for (const item of unsynced) {
      const itemYmd = item.dueDate ? formatLocalYmd(item.dueDate, JAKARTA_TZ) : "";
      const dueMs = item.dueDate ? new Date(item.dueDate).getTime() : NaN;

      if (item.type === "EVENT") {
        if (itemYmd === targetYmd) {
          todayEvents.push({
            id: item.id,
            title: item.title,
            at: item.dueDate,
            dueDate: item.dueDate,
            local: true,
          });
        }
        continue;
      }

      if (item.status === "DONE") continue;

      if (!item.dueDate) {
        noDate.push({
          id: item.id,
          title: item.title,
          quadrant: item.quadrant || "Q4",
          local: true,
        });
        continue;
      }

      if (itemYmd === targetYmd) {
        todayTasks.push({
          id: item.id,
          title: item.title,
          at: item.dueDate,
          dueDate: item.dueDate,
          quadrant: item.quadrant || "Q4",
          status: item.status,
          local: true,
        });
      }

      if (targetYmd === todayYmd && Number.isFinite(dueMs) && dueMs < nowMs) {
        overdue.push({
          id: item.id,
          title: item.title,
          at: item.dueDate,
          dueDate: item.dueDate,
          quadrant: item.quadrant || "Q4",
          local: true,
        });
      }
    }

    return { todayTasks, todayEvents, overdue, noDate };
  }

  function getLocalItemsForMonth(ym) {
    const targetYm = /^\d{4}-\d{2}$/.test(String(ym || ""))
      ? String(ym)
      : formatLocalYmd(new Date(), JAKARTA_TZ).slice(0, 7);
    const store = readStore();
    const hari = {};

    for (const item of store.items) {
      if (item.synced || !item.dueDate) continue;
      const ymd = formatLocalYmd(item.dueDate, JAKARTA_TZ);
      if (!ymd.startsWith(targetYm)) continue;
      if (!hari[ymd]) hari[ymd] = { tugas: [], acara: [] };
      const mapped = {
        id: item.id,
        title: item.title,
        quadrant: item.quadrant || "Q4",
        status: item.status || "TODO",
        at: item.dueDate,
        local: true,
      };
      if (item.type === "EVENT") hari[ymd].acara.push(mapped);
      else hari[ymd].tugas.push(mapped);
    }

    return { ym: targetYm, hari };
  }

  function updateLocalTask(id, patch = {}) {
    const store = readStore();
    const idx = store.items.findIndex((it) => it.id === id);
    if (idx < 0) return null;
    const cur = store.items[idx];
    const next = {
      ...cur,
      ...(typeof patch.title === "string" ? { title: patch.title.trim().slice(0, 200) } : {}),
      ...(patch.status === "DONE" || patch.status === "TODO" ? { status: patch.status } : {}),
      ...(VALID_QUADRANTS.has(patch.quadrant) ? { quadrant: patch.quadrant } : {}),
      ...(patch.dueDate !== undefined ? { dueDate: patch.dueDate } : {}),
      ...(typeof patch.synced === "boolean" ? { synced: patch.synced } : {}),
      updatedAt: new Date().toISOString(),
    };
    store.items[idx] = next;
    writeStore(store);
    return next;
  }

  function deleteLocalTask(id) {
    const store = readStore();
    const before = store.items.length;
    store.items = store.items.filter((it) => it.id !== id);
    const removed = store.items.length < before;

    // Hapus pending create op jika item lokal dihapus sebelum tersinkronisasi.
    store.pendingOps = store.pendingOps.filter((op) => {
      if (op.kind === "create" && Array.isArray(op.localItemIds) && op.localItemIds.includes(id)) {
        return false;
      }
      return true;
    });

    if (removed) writeStore(store);
    return { ok: removed, removed };
  }

  function markSynced(opId, serverResult = null) {
    const store = readStore();
    const op = store.pendingOps.find((o) => o.id === opId);
    store.pendingOps = store.pendingOps.filter((o) => o.id !== opId);

    if (op) {
      const ids = new Set(Array.isArray(op.localItemIds) ? op.localItemIds : []);
      for (const item of store.items) {
        if (ids.has(item.id)) {
          item.synced = true;
          item.updatedAt = new Date().toISOString();
          if (serverResult && typeof serverResult.id === "string" && ids.size === 1) {
            item.remoteId = serverResult.id;
          }
        }
      }

      if (op.kind === "meeting" && op.payload?.meetingId) {
        const mid = op.payload.meetingId;
        const mMeta = store.meetings.find((m) => m.id === mid);
        if (mMeta) {
          mMeta.synced = true;
          if (serverResult?.noteId) mMeta.noteId = serverResult.noteId;
          if (serverResult?.audioUrl) mMeta.audioUrl = serverResult.audioUrl;
        }
      }
    }

    writeStore(store);
    return { ok: true };
  }

  function getMeetingAudioBuffer(meetingId, audioExt = "webm") {
    const safeId = sanitizeMeetingId(meetingId);
    if (!safeId) return null;
    const ext = sanitizeExt(audioExt);
    const candidate = path.join(meetingsDir, `${safeId}.${ext}`);
    if (fs.existsSync(candidate)) {
      return { buf: fs.readFileSync(candidate), ext, fileName: `${safeId}.${ext}` };
    }
    for (const fallbackExt of VALID_EXTS) {
      const p = path.join(meetingsDir, `${safeId}.${fallbackExt}`);
      if (fs.existsSync(p)) {
        return { buf: fs.readFileSync(p), ext: fallbackExt, fileName: `${safeId}.${fallbackExt}` };
      }
    }
    return null;
  }

  function getLocalMeetings() {
    ensureDirs();
    const store = readStore();
    const byId = new Map();

    for (const meta of store.meetings) {
      if (meta && meta.id) byId.set(meta.id, meta);
    }

    try {
      const files = fs.readdirSync(meetingsDir).filter((f) => f.endsWith(".json"));
      for (const file of files) {
        try {
          const rec = JSON.parse(fs.readFileSync(path.join(meetingsDir, file), "utf8"));
          if (rec && rec.id) {
            const existing = byId.get(rec.id) || {};
            byId.set(rec.id, { ...rec, ...existing, ...rec, synced: Boolean(existing.synced) });
          }
        } catch {}
      }
    } catch {}

    return [...byId.values()].sort(
      (a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
    );
  }

  function getItemById(id) {
    return readStore().items.find((it) => it.id === id) || null;
  }

  return {
    storePath,
    meetingsDir,
    transcribeDetailed,
    processVoiceOffline,
    saveStandaloneMeeting,
    createLocalItem,
    getItemById,
    getLocalItemsForToday,
    getLocalItemsForMonth,
    updateLocalTask,
    deleteLocalTask,
    queuePendingOp,
    getPendingOps,
    markSynced,
    getMeetingAudioBuffer,
    getLocalMeetings,
  };
}

module.exports = {
  createLocalStore,
  transcribeDetailed,
  buildFallbackSegments,
  parseVoiceDeterministic,
  formatLocalYmd,
  formatJakartaDateTime,
  parseJakartaDate,
  sanitizeMeetingId,
};
