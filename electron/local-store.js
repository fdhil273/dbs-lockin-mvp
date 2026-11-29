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

function writeJsonAtomic(filePath, data, mode = 0o600) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  const json = JSON.stringify(data, null, 2);
  fs.writeFileSync(tmp, json, { encoding: "utf8", mode });
  try {
    fs.renameSync(tmp, filePath);
  } catch {
    fs.writeFileSync(filePath, json, { encoding: "utf8", mode });
    try {
      fs.unlinkSync(tmp);
    } catch {}
  }
  try {
    fs.chmodSync(filePath, mode);
  } catch {}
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

function getGeminiModelName() {
  return String(process.env.GEMINI_MODEL || "gemini-3.5-flash-lite").trim() || "gemini-3.5-flash-lite";
}

async function transcribeWithDeepgram(buf, dgLang, deepgramKey) {
  const lang = ["id", "en", "multi"].includes(dgLang) ? dgLang : "multi";
  const url =
    `https://api.deepgram.com/v1/listen?model=nova-3&language=${encodeURIComponent(lang)}` +
    "&utterances=true&diarize=true&smart_format=true&punctuate=true";

  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: "Token " + deepgramKey,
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

async function transcribeWithGemini(buf, dgLang, geminiKey) {
  const model = getGeminiModelName();
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(geminiKey)}`;
  const langHint =
    dgLang === "en"
      ? "English"
      : dgLang === "id"
        ? "Indonesian"
        : "Indonesian or English (whichever is spoken)";
  const prompt =
    `Transcribe the spoken audio verbatim in ${langHint}. ` +
    "Return ONLY the plain spoken transcript text with proper punctuation. " +
    "If there is no intelligible speech, return an empty string.";

  const audioB64 = Buffer.isBuffer(buf) ? buf.toString("base64") : Buffer.from(buf).toString("base64");
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal: AbortSignal.timeout(60000),
    body: JSON.stringify({
      contents: [
        {
          role: "user",
          parts: [
            { inlineData: { mimeType: "audio/webm", data: audioB64 } },
            { text: prompt },
          ],
        },
      ],
      generationConfig: { temperature: 0.1 },
    }),
  });
  if (!res.ok) throw new Error("Gemini STT " + res.status);

  const json = await res.json();
  const parts = json?.candidates?.[0]?.content?.parts;
  const rawText = Array.isArray(parts)
    ? parts.map((p) => (typeof p?.text === "string" ? p.text : "")).join(" ").trim()
    : "";
  const transcript = rawText.replace(/^["'`]+|["'`]+$/g, "").trim();
  const segments = transcript ? buildFallbackSegments(transcript, 0) : [];
  const duration = roundTime(segments.reduce((m, s) => Math.max(m, Number(s.end) || 0), 0));

  return {
    transcript,
    duration,
    segments,
  };
}

const LOCALHOST_WHISPER_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

/**
 * Validates that a local Whisper base URL targets localhost / loopback ONLY
 * to prevent SSRF against LAN, private subnets, or cloud metadata endpoints.
 */
function validateLocalWhisperUrl(rawUrl) {
  const clean = String(rawUrl || "").trim().replace(/\/+$/, "");
  if (!clean) throw new Error("URL Local Whisper kosong");
  if (clean.length > 300) throw new Error("URL Local Whisper terlalu panjang");
  let parsed;
  try {
    parsed = new URL(clean);
  } catch {
    throw new Error("URL Local Whisper tidak valid");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("URL Local Whisper harus http:// atau https://");
  }
  if (parsed.username || parsed.password) {
    throw new Error("URL Local Whisper tidak boleh memuat kredensial");
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!LOCALHOST_WHISPER_HOSTS.has(host)) {
    throw new Error("Local Whisper hanya diizinkan pada localhost / 127.0.0.1 / ::1");
  }
  return clean;
}

function parseWhisperSpeaker(raw) {
  if (typeof raw === "number" && Number.isFinite(raw) && raw >= 0) return Math.floor(raw);
  if (typeof raw === "string") {
    const m = /(\d+)$/.exec(raw.trim());
    if (m) return Number(m[1]);
  }
  return null;
}

/**
 * Calls a user-configured localhost OpenAI-compatible Whisper server (`/v1/audio/transcriptions`)
 * with strict localhost-only SSRF validation and redirect blocking.
 */
async function transcribeWithLocalWhisper(buf, dgLang, localBaseUrl, localModel = "whisper-1") {
  const validBase = validateLocalWhisperUrl(localBaseUrl);
  const baseParsed = new URL(validBase);
  const targetUrl = new URL(validBase + "/v1/audio/transcriptions");
  if (targetUrl.origin !== baseParsed.origin || targetUrl.username || targetUrl.password) {
    throw new Error("Endpoint Local Whisper tidak valid");
  }

  const form = new FormData();
  const audioBlob = new Blob([Buffer.isBuffer(buf) ? new Uint8Array(buf) : buf], {
    type: "audio/webm",
  });
  form.append("file", audioBlob, "audio.webm");
  form.append("model", String(localModel || "whisper-1").trim() || "whisper-1");
  form.append("response_format", "verbose_json");
  if (dgLang === "id" || dgLang === "en") {
    form.append("language", dgLang);
  }

  const res = await fetch(targetUrl.toString(), {
    method: "POST",
    body: form,
    redirect: "error",
    signal: AbortSignal.timeout(90000),
  });
  if (!res.ok) throw new Error("Local Whisper HTTP " + res.status);

  const json = await res.json();
  const rawText = typeof json?.text === "string" ? json.text.trim() : "";
  const metaDur =
    typeof json?.duration === "number" && Number.isFinite(json.duration) && json.duration > 0
      ? roundTime(json.duration)
      : 0;
  const topWords = Array.isArray(json?.words) ? json.words : [];
  const rawSegs = Array.isArray(json?.segments) ? json.segments : [];

  let segments = [];
  if (rawSegs.length > 0) {
    segments = rawSegs
      .map((seg, idx) => {
        if (!seg || typeof seg !== "object") return null;
        const segText = String(seg.text || "").trim();
        const sStart = roundTime(seg.start ?? 0);
        const sEnd = roundTime(Math.max(sStart, Number(seg.end ?? sStart)));
        const segWordsRaw =
          Array.isArray(seg.words) && seg.words.length > 0
            ? seg.words
            : topWords.filter((wd) => {
                const ws = Number(wd?.start ?? wd?.s ?? -1);
                return ws >= sStart - 0.05 && ws <= sEnd + 0.05;
              });
        const words = mapWordList(segWordsRaw);
        const text = segText || words.map((w) => w.w).join(" ").trim();
        if (!text) return null;
        return {
          id: idx + 1,
          speaker: parseWhisperSpeaker(seg.speaker),
          start: words.length ? Math.min(sStart, words[0].s) : sStart,
          end: words.length ? Math.max(sEnd, words[words.length - 1].e) : sEnd,
          text,
          words,
        };
      })
      .filter(Boolean);
  } else if (topWords.length > 0) {
    segments = groupWordsIntoSegments(
      topWords.map((wd) => ({
        word: wd?.word ?? wd?.w,
        start: wd?.start ?? wd?.s ?? 0,
        end: wd?.end ?? wd?.e ?? 0,
        speaker: parseWhisperSpeaker(wd?.speaker),
      }))
    );
  } else if (rawText) {
    segments = buildFallbackSegments(rawText, metaDur);
  }

  const maxSegEnd = segments.reduce((m, s) => Math.max(m, Number(s.end) || 0), 0);
  const duration = roundTime(metaDur || maxSegEnd || 0);
  const transcript = rawText || segments.map((s) => s.text).join(" ").trim();

  return {
    transcript,
    duration,
    segments,
    provider: "lokal",
  };
}

/**
 * Calls Local Whisper first when `sttProvider === "lokal"`, otherwise Deepgram nova-3 first;
 * falls back cleanly to Deepgram / Gemini multimodal audio transcription when available.
 */
async function transcribeDetailed(buf, dgLang = "multi", deepgramKey = "", geminiKey = "", opts = {}) {
  const dKey = String(deepgramKey || "").trim();
  const gKey = String(geminiKey || "").trim();
  const rawProvider = String(opts?.sttProvider || process.env.STT_PROVIDER || "").trim().toLowerCase();
  const useLocal = rawProvider === "lokal" || rawProvider === "local" || rawProvider === "whisper";
  const localUrl = String(opts?.sttBaseUrl || process.env.STT_BASE_URL || "").trim();
  const localModel = String(opts?.sttModel || process.env.STT_MODEL || "whisper-1").trim() || "whisper-1";
  const allowFallback = opts?.allowFallback !== false;

  if (!useLocal && !dKey && !gKey) throw new Error("kunci Deepgram & Gemini kosong");

  let localErr = null;
  if (useLocal) {
    if (!localUrl) {
      localErr = new Error("URL Local Whisper belum diatur");
      if (!allowFallback || (!dKey && !gKey)) throw localErr;
    } else {
      try {
        const localRes = await transcribeWithLocalWhisper(buf, dgLang, localUrl, localModel);
        if (localRes && localRes.transcript) return localRes;
      } catch (err) {
        localErr = err;
        if (!allowFallback || (!dKey && !gKey)) throw err;
      }
    }
  }

  let dgErr = null;
  if (dKey) {
    try {
      const dgResult = await transcribeWithDeepgram(buf, dgLang, dKey);
      if (dgResult && dgResult.transcript) return dgResult;
    } catch (err) {
      dgErr = err;
    }
  }

  if (gKey) {
    try {
      const gmResult = await transcribeWithGemini(buf, dgLang, gKey);
      if (gmResult) return gmResult;
    } catch (err) {
      if (dgErr) throw dgErr;
      if (localErr) throw localErr;
      throw err;
    }
  }

  if (dgErr) throw dgErr;
  if (localErr) throw localErr;
  return { transcript: "", duration: 0, segments: [] };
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

function classifyConversationalIntent(text) {
  const raw = String(text || "").trim();
  const lower = raw.toLowerCase();
  const hasCreateVerb = /\b(buat(?:kan)?|tambah(?:kan)?|jadwalkan|ingatkan|catat|simpan|masukkan|bikin|add|create|schedule|remind|save|set\s+(?:a\s+)?(?:task|event|meeting|reminder)|todo)\b/i.test(
    lower
  );
  const isGreeting =
    !hasCreateVerb &&
    /^(?:hai|halo|hi|hello|hey|selamat\s+(?:pagi|siang|sore|malam)|good\s+(?:morning|afternoon|evening)|apa\s+kabar|how\s+are\s+you)(?:[!.,?\s]*$|\s+(?:lockin|ai|bot|teman)[!.,?\s]*$)/i.test(
      lower
    );
  const startsQuestion = /^(?:apakah|apa|kapan|berapa|siapa|dimana|di\s+mana|bagaimana|gimana|kenapa|mengapa|cek|lihat|tampilkan|ada\s+(?:acara|jadwal|tugas|rapat)|what|when|where|who|why|how|do\s+i|am\s+i|is\s+there|are\s+there|show|list|tell\s+me|can\s+you)\b/i.test(
    lower
  );
  const endsQuestion = /\?\s*$/.test(lower);
  const isQuestion = !hasCreateVerb && (startsQuestion || endsQuestion);
  return {
    isGreeting,
    isQuestion,
    isConversational: isGreeting || isQuestion,
  };
}

function detectIndonesianQuery(text, defaultLang = "en") {
  if (/\b(hai|halo|selamat|apakah|apa|kapan|berapa|siapa|dimana|bagaimana|gimana|kenapa|mengapa|besok|lusa|hari\s+ini|acara|jadwal|tugas|rapat|aku|saya|ada)\b/i.test(text)) {
    return true;
  }
  if (/\b(hello|hi|hey|good\s+morning|what|when|where|who|why|how|do\s+i|tomorrow|today|schedule|meeting|task|events?)\b/i.test(text)) {
    return false;
  }
  return defaultLang === "id";
}

function formatLocalItemBrief(item, isId) {
  const timePart = item.dueDate
    ? new Date(item.dueDate).toLocaleString(isId ? "id-ID" : "en-US", {
        timeZone: JAKARTA_TZ,
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      })
    : "";
  return timePart ? `${item.title} (${timePart})` : item.title;
}

function answerFromLocalItems(text, items = [], { now = new Date(), lang = "en", isGreeting = false } = {}) {
  const isId = detectIndonesianQuery(text, lang);
  if (isGreeting) {
    return isId
      ? "Halo! Saya LockIn AI. Kamu bisa tanya jadwal atau tugasmu, atau minta saya catat tugas & acara baru."
      : "Hi! I'm LockIn AI. Ask me about your schedule or tasks, or tell me to create a new task or reminder.";
  }

  const active = (Array.isArray(items) ? items : []).filter(
    (it) => it && !it.synced && (it.type === "EVENT" || it.status !== "DONE")
  );
  const dt = extractDateTimeFromText(text, now);
  const wantsEvents = /\b(acara|jadwal|rapat|meeting|event|schedule)\b/i.test(text);
  const wantsTasks = /\b(tugas|task|todo|pr)\b/i.test(text);

  let pool = active;
  if (wantsEvents && !wantsTasks) {
    pool = active.filter((it) => it.type === "EVENT");
  } else if (wantsTasks && !wantsEvents) {
    pool = active.filter((it) => it.type !== "EVENT");
  }

  if (dt.hasDate && dt.dueDate) {
    const targetYmd = dt.dueDate.slice(0, 10);
    const matches = pool
      .filter((it) => it.dueDate && formatLocalYmd(it.dueDate, JAKARTA_TZ) === targetYmd)
      .slice(0, 5);
    if (matches.length > 0) {
      const listStr = matches.map((it) => formatLocalItemBrief(it, isId)).join("; ");
      return isId
        ? `Untuk ${targetYmd}, ada ${matches.length} agenda/tugas lokal: ${listStr}.`
        : `For ${targetYmd}, you have ${matches.length} local item(s): ${listStr}.`;
    }
    return isId
      ? `Tidak ada agenda atau tugas lokal tersimpan untuk ${targetYmd}.`
      : `You have no local tasks or events scheduled for ${targetYmd}.`;
  }

  const upcoming = pool
    .slice()
    .sort((a, b) => {
      const ta = a.dueDate ? new Date(a.dueDate).getTime() : Number.MAX_SAFE_INTEGER;
      const tb = b.dueDate ? new Date(b.dueDate).getTime() : Number.MAX_SAFE_INTEGER;
      return ta - tb;
    })
    .slice(0, 5);

  if (upcoming.length > 0) {
    const listStr = upcoming.map((it) => formatLocalItemBrief(it, isId)).join("; ");
    return isId
      ? `Berikut ${upcoming.length} item lokal aktif: ${listStr}.`
      : `Here are ${upcoming.length} active local item(s): ${listStr}.`;
  }

  return isId
    ? "Belum ada tugas atau jadwal lokal yang tersimpan saat ini."
    : "You have no local tasks or events saved right now.";
}

/**
 * Deterministic Indonesian + English NLP parser used when offline or Gemini is unavailable.
 */
function parseVoiceDeterministic(transcript, now = new Date(), opts = {}) {
  const raw = String(transcript || "").trim();
  if (!raw) return { type: "chat", message: "", tasks: [], events: [] };

  const intent = classifyConversationalIntent(raw);
  if (intent.isConversational) {
    return {
      type: "chat",
      message: answerFromLocalItems(raw, opts.items || [], {
        now,
        lang: opts.lang || "en",
        isGreeting: intent.isGreeting,
      }),
      tasks: [],
      events: [],
    };
  }

  const clauses = raw
    .split(/\s*[;\n]+\s*|\s+(?:lalu|kemudian|and then)\s+/i)
    .map((c) => c.trim())
    .filter((c) => c.length >= 2);

  const tasks = [];
  const events = [];

  for (const clause of clauses) {
    const clauseIntent = classifyConversationalIntent(clause);
    if (clauseIntent.isConversational) continue;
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
    type: "triage",
    message:
      opts.lang === "id"
        ? "Disimpan secara lokal (sinkron otomatis saat aplikasi utama terbuka)."
        : "Saved locally (syncs automatically when the main app opens).",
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
  const model = getGeminiModelName();
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`;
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

const VALID_MOM_STYLES = new Set(["formal", "executive", "standup", "lecture", "brief"]);

function normalizeMomStyleLocal(raw) {
  const clean = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  return VALID_MOM_STYLES.has(clean) ? clean : "formal";
}

/**
 * Splits a transcript of arbitrary length into overlapping ~10,000-char chunks
 * along paragraph/sentence boundaries (zero hard truncation cap).
 */
function splitTranscriptChunks(text, targetChars = 10000, overlapChars = 500) {
  const clean = String(text || "").trim();
  if (!clean) return [];
  if (clean.length <= targetChars) return [clean];

  const chunks = [];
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
          clean.lastIndexOf("! ", idealEnd)
        );
        if (sentenceIdx >= minBound) {
          splitEnd = sentenceIdx + 2;
        } else {
          const spaceIdx = clean.lastIndexOf(" ", idealEnd);
          if (spaceIdx >= minBound) splitEnd = spaceIdx + 1;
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

function dedupeItemsByTitle(items, limit) {
  const seen = new Set();
  const out = [];
  for (const item of items) {
    const key = String(item?.title || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
    if (out.length >= limit) break;
  }
  return out;
}

function extractMeetingDeterministic(
  transcript,
  { sourceTitle = "", lang = "id", now = new Date(), momStyle = "formal" } = {}
) {
  const clean = String(transcript || "").trim();
  const style = normalizeMomStyleLocal(momStyle);
  const chunks = splitTranscriptChunks(clean, 10000, 500);
  const effectiveChunks = chunks.length ? chunks : clean ? [clean] : [];

  const allTasks = [];
  const allEvents = [];
  const keyPointCandidates = [];
  const decisionCandidates = [];
  const introSentences = [];

  for (const chunk of effectiveChunks) {
    const sentences = chunk
      .split(/(?<=[.!?])\s+|\r?\n+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 4);

    if (sentences.length > 0 && introSentences.length < 3) {
      introSentences.push(sentences[0]);
    }
    if (sentences.length > 0) {
      keyPointCandidates.push(sentences[0]);
      if (sentences.length > 2) {
        keyPointCandidates.push(sentences[Math.floor(sentences.length / 2)]);
      }
    }

    for (const s of sentences) {
      const looksDecision =
        /\b(sepakat|disepakati|diputuskan|keputusan|final|setuju|disetujui|approved|decided|agreed|decision|confirmed)\b/i.test(
          s
        );
      if (looksDecision && decisionCandidates.length < 10) {
        decisionCandidates.push(s);
      }

      const looksTask =
        /\b(tugas|task|todo|tolong|harus|perlu|akan|kerjakan|selesaikan|kirim|buat|siapkan|follow[\s-]?up|action|need to|will|must|please|send|finish|prepare|review|fix|Q[1-4])\b/i.test(
          s
        );
      const dt = extractDateTimeFromText(s, now);
      const looksEvent =
        /\b(rapat|meeting|jadwal|schedule|sync|call|demo|presentasi|interview|ketemu|pertemuan)\b/i.test(s) &&
        (dt.hasDate || dt.hasTime);

      if (looksEvent) {
        allEvents.push({
          title: cleanParsedTitle(s) || s.slice(0, 90),
          dueDate: dt.dueDate || formatJakartaDateTime(now),
        });
      } else if (looksTask) {
        allTasks.push({
          title: cleanParsedTitle(s) || s.slice(0, 90),
          quadrant: detectQuadrant(s, false, dt.hasDate),
          dueDate: dt.dueDate,
        });
      }
    }
  }

  const tasks = dedupeItemsByTitle(allTasks, 25);
  const events = dedupeItemsByTitle(allEvents, 15);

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

  const uniquePoints = [...new Set(keyPointCandidates)].slice(0, style === "brief" ? 4 : 8);
  const uniqueDecisions = [...new Set(decisionCandidates)].slice(0, 6);
  const lead = introSentences.slice(0, 2).join(" ") || clean.slice(0, 280);
  const bullets = uniquePoints.map((s) => `- ${s}`);
  const decBullets = uniqueDecisions.map((s) => `- ${s}`);

  let summary = "";
  if (lang === "en") {
    if (style === "brief") {
      summary = `## TL;DR\n${lead}\n\n## Takeaways\n${bullets.slice(0, 4).join("\n") || "- Recorded locally"}`;
    } else if (style === "executive") {
      summary = `## Executive Summary\n${lead}\n\n## Impact & Risks\n${bullets.slice(0, 5).join("\n") || "- Recorded locally"}\n\n## Key Decisions\n${decBullets.join("\n") || "- Saved locally for sync"}`;
    } else if (style === "standup") {
      summary = `## Done / Progress\n${bullets.slice(0, 4).join("\n") || "- Recorded locally"}\n\n## Next Up\n${tasks.slice(0, 5).map((t) => `- ${t.title}`).join("\n") || "- Pending follow-up"}\n\n## Blockers\n- None noted offline`;
    } else if (style === "lecture") {
      summary = `## Main Topics\n${lead}\n\n## Key Concepts & Notes\n${bullets.join("\n") || "- Recorded locally"}\n\n## Study Tasks & Open Questions\n${tasks.slice(0, 5).map((t) => `- ${t.title}`).join("\n") || "- Review full transcript"}`;
    } else {
      summary = `## Summary\n${lead}\n\n## Key Points\n${bullets.join("\n") || "- Recorded locally"}\n\n## Decisions\n${decBullets.join("\n") || "- Saved locally for sync"}`;
    }
  } else {
    if (style === "brief") {
      summary = `## TL;DR\n${lead}\n\n## Intisari\n${bullets.slice(0, 4).join("\n") || "- Tersimpan secara lokal"}`;
    } else if (style === "executive") {
      summary = `## Ringkasan Eksekutif\n${lead}\n\n## Dampak & Risiko\n${bullets.slice(0, 5).join("\n") || "- Tersimpan secara lokal"}\n\n## Keputusan Kunci\n${decBullets.join("\n") || "- Menunggu sinkronisasi ke aplikasi utama"}`;
    } else if (style === "standup") {
      summary = `## Selesai / Kemajuan\n${bullets.slice(0, 4).join("\n") || "- Tersimpan secara lokal"}\n\n## Rencana Berikutnya\n${tasks.slice(0, 5).map((t) => `- ${t.title}`).join("\n") || "- Menunggu tindak lanjut"}\n\n## Hambatan (Blockers)\n- Belum ada hambatan tercatat`;
    } else if (style === "lecture") {
      summary = `## Topik Utama\n${lead}\n\n## Konsep & Penjelasan Penting\n${bullets.join("\n") || "- Tersimpan secara lokal"}\n\n## Pertanyaan / Tugas Belajar\n${tasks.slice(0, 5).map((t) => `- ${t.title}`).join("\n") || "- Tinjau ulang transkrip penuh"}`;
    } else {
      summary = `## Ringkasan\n${lead}\n\n## Poin Penting\n${bullets.join("\n") || "- Tersimpan secara lokal"}\n\n## Keputusan\n${decBullets.join("\n") || "- Menunggu sinkronisasi ke aplikasi utama"}`;
    }
  }

  return { title, summary, tasks, events, chunkCount: effectiveChunks.length };
}

function bersihkanUser(u) {
  return String(u || "").replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 80);
}

function createLocalStore({ sharedDir, protect = null, unprotect = null, userId = "" }) {
  if (!sharedDir) throw new Error("sharedDir is required for local-store");
  const meetingsDir = path.join(sharedDir, "uploads", "meetings");
  let aktifUser = bersihkanUser(userId);

  // ponytail: satu berkas per akun supaya data tidak tercampur antar akun.
  // Sebelum login dipakai `_anon`; berkas lama `local-store.json` sengaja
  // diabaikan (isinya cermin DB, aman dibuat ulang).
  function storePath() {
    return path.join(
      sharedDir,
      aktifUser ? `local-store.${aktifUser}.json` : "local-store._anon.json"
    );
  }

  function setUser(next) {
    const n = bersihkanUser(next);
    if (n === aktifUser) return false;
    aktifUser = n;

    return true;
  }

  function getUser() {
    return aktifUser;
  }

  function ensureDirs() {
    fs.mkdirSync(sharedDir, { recursive: true });
    fs.mkdirSync(meetingsDir, { recursive: true });
  }

  function normalizeStorePayload(raw) {
    return {
      items: Array.isArray(raw?.items) ? raw.items : [],
      pendingOps: Array.isArray(raw?.pendingOps) ? raw.pendingOps : [],
      meetings: Array.isArray(raw?.meetings) ? raw.meetings : [],
    };
  }

  function readStore() {
    try {
      if (fs.existsSync(storePath())) {
        const raw = JSON.parse(fs.readFileSync(storePath(), "utf8"));
        if (raw && raw.v === 2 && typeof raw.enc === "string") {
          if (typeof unprotect !== "function") return { items: [], pendingOps: [], meetings: [] };
          const plain = unprotect(raw.enc);
          if (!plain) return { items: [], pendingOps: [], meetings: [] };
          return normalizeStorePayload(JSON.parse(plain));
        }
        return normalizeStorePayload(raw);
      }
    } catch {}
    return { items: [], pendingOps: [], meetings: [] };
  }

  function writeStore(data) {
    ensureDirs();
    const payload = normalizeStorePayload(data);
    if (typeof protect === "function") {
      try {
        const enc = protect(JSON.stringify(payload));
        if (typeof enc === "string" && enc.length > 0) {
          writeJsonAtomic(storePath(), { v: 2, enc }, 0o600);
          return;
        }
      } catch {}
    }
    writeJsonAtomic(storePath(), payload, 0o600);
  }

  function clearAllData() {
    try {
      fs.rmSync(storePath(), { force: true });
    } catch {}
    try {
      if (fs.existsSync(meetingsDir)) {
        for (const entry of fs.readdirSync(meetingsDir)) {
          fs.rmSync(path.join(meetingsDir, entry), { recursive: true, force: true });
        }
      }
    } catch {}
    return { ok: true };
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

  async function processVoiceOffline(transcript, { geminiKey = "", lang = "en" } = {}) {
    const text = String(transcript || "").trim();
    if (!text) return { transcript: "", message: "", created: [], offline: true };

    const now = new Date();
    const store = readStore();
    const intent = classifyConversationalIntent(text);
    let parsed = null;

    if (geminiKey) {
      const localContext = store.items
        .filter((it) => it && !it.synced && (it.type === "EVENT" || it.status !== "DONE"))
        .slice(0, 30)
        .map((it) => ({
          title: it.title,
          type: it.type,
          quadrant: it.quadrant,
          dueDate: it.dueDate,
        }));
      const replyLang = detectIndonesianQuery(text, lang) ? "Indonesian" : "English";
      const prompt = [
        `Waktu sekarang (Asia/Jakarta): ${formatJakartaDateTime(now)} (${formatLocalYmd(now)}).`,
        `Reply conversationally in ${replyLang}.`,
        "If the user is greeting or asking a question about their schedule/tasks or general chat, set \"type\": \"chat\", answer in \"message\" using [LOCAL DATA], and keep \"tasks\": [] and \"events\": [].",
        "Only set \"type\": \"triage\" and add tasks/events when the user clearly wants to record a new task or schedule.",
        `[LOCAL DATA]: ${JSON.stringify(localContext)}`,
        "Balas HANYA JSON valid:",
        '{ "type": "chat|triage", "message": "jawaban ramah", "tasks": [ { "title": "...", "quadrant": "Q1|Q2|Q3|Q4", "dueDate": "YYYY-MM-DDTHH:mm:00+07:00" | null } ], "events": [ { "title": "...", "date": "YYYY-MM-DDTHH:mm:00+07:00" } ] }',
        `Kalimat: """${text.replace(/"/g, "'")}"""`,
      ].join("\n");
      try {
        parsed = await callGeminiJson(prompt, geminiKey, 8000);
      } catch {
        parsed = null;
      }
    }

    const fallback = parseVoiceDeterministic(text, now, { items: store.items, lang });
    const parsedHasItems =
      parsed &&
      ((Array.isArray(parsed.tasks) && parsed.tasks.length > 0) ||
        (Array.isArray(parsed.events) && parsed.events.length > 0));
    const parsedIsChat =
      parsed &&
      (parsed.type === "chat" || intent.isConversational) &&
      typeof parsed.message === "string" &&
      parsed.message.trim().length > 0;
    const useGemini = Boolean(parsed && (parsedIsChat || parsedHasItems));
    const source = useGemini ? parsed : fallback;

    const forceChatOnly = intent.isConversational || source.type === "chat";
    const created = [];
    const localItemIds = [];

    const rawTasks = !forceChatOnly && Array.isArray(source.tasks) ? source.tasks.slice(0, 10) : [];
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

    const rawEvents = !forceChatOnly && Array.isArray(source.events) ? source.events.slice(0, 10) : [];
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

    if (localItemIds.length > 0) {
      store.pendingOps.push({
        id: "op-" + crypto.randomUUID(),
        kind: "quick-add",
        payload: { transcript: text },
        localItemIds,
        createdAt: new Date().toISOString(),
      });
      writeStore(store);
    }

    const msg =
      (typeof source.message === "string" && source.message.trim()) ||
      (typeof fallback.message === "string" && fallback.message.trim()) ||
      (lang === "id"
        ? "Disimpan lokal (otomatis sinkron saat app utama dibuka)."
        : "Saved locally (syncs automatically when app opens).");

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
    projectId = null,
    momStyle = "formal",
    highlights = [],
  } = {}) {
    ensureDirs();
    const id = sanitizeMeetingId(meetingId) || crypto.randomUUID();
    const ext = sanitizeExt(audioExt);
    const cleanTranscript = String(transcript || "").trim();
    const normMode = mode === "online" ? "online" : "offline";
    const normLang = lang === "en" ? "en" : "id";
    const normStyle = normalizeMomStyleLocal(momStyle);
    const cleanProjectId = typeof projectId === "string" && projectId.trim() ? projectId.trim() : null;
    const cleanHighlights = Array.isArray(highlights)
      ? highlights.slice(0, 50).map((h) => ({
          sec: roundTime(h?.sec || 0),
          tag: String(h?.tag || "Highlight").trim().slice(0, 40) || "Highlight",
          note: String(h?.note || "").trim().slice(0, 500),
          ...(typeof h?.imageDataUrl === "string" && h.imageDataUrl.startsWith("data:image/")
            ? { imageDataUrl: h.imageDataUrl }
            : {}),
        }))
      : [];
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
      const transcriptChunks = splitTranscriptChunks(cleanTranscript, 10000, 500);
      if (transcriptChunks.length <= 1) {
        const prompt = [
          normLang === "en"
            ? `Analyze this meeting transcript (MoM style: ${normStyle}). Current Asia/Jakarta time: ${formatJakartaDateTime(now)} (${formatLocalYmd(now)}).`
            : `Analisis transkrip rapat ini (gaya MoM: ${normStyle}). Waktu sekarang (Asia/Jakarta): ${formatJakartaDateTime(now)} (${formatLocalYmd(now)}).`,
          sourceTitle ? `Source: ${sourceTitle}` : "",
          "Return ONLY valid JSON:",
          '{ "title": "...", "summaryMarkdown": "## Ringkasan\\n...\\n\\n## Poin Penting\\n- ...", "tasks": [ { "title": "...", "quadrant": "Q1|Q2|Q3|Q4", "dueDate": "YYYY-MM-DDTHH:mm:00+07:00" | null } ], "events": [ { "title": "...", "date": "YYYY-MM-DDTHH:mm:00+07:00" } ] }',
          `Transcript:\n${cleanTranscript}`,
        ]
          .filter(Boolean)
          .join("\n");
        try {
          aiResult = await callGeminiJson(prompt, geminiKey, 12000);
        } catch {
          aiResult = null;
        }
      } else {
        // Offline Map-Reduce chunked summarization without any 12,000-char cap
        const mapParts = [];
        for (let i = 0; i < transcriptChunks.length; i++) {
          const mapPrompt = [
            normLang === "en"
              ? `Analyze segment ${i + 1} of ${transcriptChunks.length} of this meeting. Current Asia/Jakarta time: ${formatJakartaDateTime(now)} (${formatLocalYmd(now)}).`
              : `Analisis potongan ${i + 1} dari ${transcriptChunks.length} transkrip rapat ini. Waktu sekarang (Asia/Jakarta): ${formatJakartaDateTime(now)} (${formatLocalYmd(now)}).`,
            "Return ONLY valid JSON:",
            '{ "sectionSummary": "...", "keyPoints": ["..."], "decisions": ["..."], "tasks": [ { "title": "...", "quadrant": "Q1|Q2|Q3|Q4", "dueDate": "YYYY-MM-DDTHH:mm:00+07:00" | null } ], "events": [ { "title": "...", "date": "YYYY-MM-DDTHH:mm:00+07:00" } ] }',
            `Segment:\n${transcriptChunks[i]}`,
          ].join("\n");
          try {
            const part = await callGeminiJson(mapPrompt, geminiKey, 12000);
            if (part) mapParts.push({ part: i + 1, ...part });
          } catch {}
        }

        if (mapParts.length > 0) {
          const reducePrompt = [
            normLang === "en"
              ? `Synthesize these ${mapParts.length} meeting segment analyses into one unified MoM (style: ${normStyle}).`
              : `Gabungkan ${mapParts.length} analisis potongan rapat berikut menjadi satu notulen utuh (gaya: ${normStyle}).`,
            sourceTitle ? `Source: ${sourceTitle}` : "",
            "Return ONLY valid JSON:",
            '{ "title": "...", "summaryMarkdown": "## Ringkasan\\n...\\n\\n## Poin Penting\\n- ...", "tasks": [ { "title": "...", "quadrant": "Q1|Q2|Q3|Q4", "dueDate": "YYYY-MM-DDTHH:mm:00+07:00" | null } ], "events": [ { "title": "...", "date": "YYYY-MM-DDTHH:mm:00+07:00" } ] }',
            `Segments JSON:\n${JSON.stringify(mapParts)}`,
          ]
            .filter(Boolean)
            .join("\n");
          try {
            aiResult = await callGeminiJson(reducePrompt, geminiKey, 15000);
          } catch {
            aiResult = null;
          }
          if (!aiResult) {
            aiResult = {
              summaryMarkdown: mapParts
                .map((p) => String(p.sectionSummary || "").trim())
                .filter(Boolean)
                .join("\n\n"),
              tasks: dedupeItemsByTitle(
                mapParts.flatMap((p) => (Array.isArray(p.tasks) ? p.tasks : [])),
                25
              ),
              events: dedupeItemsByTitle(
                mapParts.flatMap((p) => (Array.isArray(p.events) ? p.events : [])),
                15
              ),
            };
          }
        }
      }
    }

    const fallback = extractMeetingDeterministic(cleanTranscript, {
      sourceTitle,
      lang: normLang,
      now,
      momStyle: normStyle,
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

    for (const t of rawTasks.slice(0, 25)) {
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

    for (const ev of rawEvents.slice(0, 15)) {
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
      userId: aktifUser || "",
      title,
      sourceTitle: String(sourceTitle || "").trim(),
      mode: normMode,
      momStyle: normStyle,
      projectId: cleanProjectId,
      createdAt: now.toISOString(),
      duration: computedDur,
      audioUrl: hasAudio ? `/api/file/meetings/${id}.${ext}` : "",
      summary,
      transcript: cleanTranscript,
      segments: normalizedSegments,
      highlights: cleanHighlights,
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
      momStyle: record.momStyle,
      projectId: record.projectId,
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
        momStyle: normStyle,
        projectId: cleanProjectId || undefined,
        highlights: cleanHighlights.length > 0 ? cleanHighlights : undefined,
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
    try {
      const metaPath = path.join(meetingsDir, `${safeId}.json`);
      if (fs.existsSync(metaPath)) {
        const meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
        if (String(meta?.userId || "") !== String(aktifUser || "")) return null;
      }
    } catch {}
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
          // ponytail: rekaman milik akun lain tidak ditampilkan. Batas: rekaman
          // lama tanpa userId (sebelum pemisahan akun) tidak muncul lagi.
          if (rec && rec.id && String(rec.userId || "") === String(aktifUser || "")) {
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
    setUser,
    getUser,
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
    clearAllData,
  };
}

module.exports = {
  createLocalStore,
  transcribeDetailed,
  transcribeWithLocalWhisper,
  validateLocalWhisperUrl,
  splitTranscriptChunks,
  extractMeetingDeterministic,
  buildFallbackSegments,
  parseVoiceDeterministic,
  formatLocalYmd,
  formatJakartaDateTime,
  parseJakartaDate,
  sanitizeMeetingId,
};
