import { GoogleGenerativeAI } from "@google/generative-ai";
import { getDeepgramApiKey, getGeminiApiKey, getGeminiModel } from "@/lib/ai-config";
import { fetchAiAman } from "@/lib/ai-url";
import { buildFallbackSegments, type NotulenSegment, type NotulenWord } from "@/lib/meeting-store";
import { prisma } from "@/lib/prisma";
import { recordUsage } from "@/lib/usage-ledger";

export type SttProvider = "deepgram" | "gemini" | "lokal";

export type UserSttConfig = {
  sttProvider: SttProvider;
  sttBaseUrl: string | null;
  sttModel: string | null;
};

export type TranscribeAudioOpts = {
  contentType?: string;
  lang?: "id" | "en" | "multi";
  detailed?: boolean;
  interim?: boolean;
  userId?: string;
  sttProvider?: SttProvider | string;
  sttBaseUrl?: string | null;
  sttModel?: string | null;
  allowFallback?: boolean;
  durationHintSec?: number;
};

export type TranscribeAudioResult = {
  transcript: string;
  segments: NotulenSegment[];
  duration: number;
  provider: SttProvider;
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

type WhisperWord = {
  word?: unknown;
  w?: unknown;
  start?: unknown;
  s?: unknown;
  end?: unknown;
  e?: unknown;
  speaker?: unknown;
};

type WhisperSegment = {
  id?: unknown;
  start?: unknown;
  end?: unknown;
  text?: unknown;
  speaker?: unknown;
  words?: unknown;
};

const SUPPORTED_AUDIO_MIMES: Record<string, string> = {
  "audio/webm": "audio/webm",
  "video/webm": "audio/webm",
  "audio/ogg": "audio/ogg",
  "application/ogg": "audio/ogg",
  "audio/mp4": "audio/mp4",
  "audio/x-m4a": "audio/mp4",
  "audio/m4a": "audio/mp4",
  "video/mp4": "audio/mp4",
  "audio/wav": "audio/wav",
  "audio/wave": "audio/wav",
  "audio/x-wav": "audio/wav",
  "audio/mpeg": "audio/mpeg",
  "audio/mp3": "audio/mpeg",
};

const EXT_BY_MIME: Record<string, string> = {
  "audio/webm": "webm",
  "audio/ogg": "ogg",
  "audio/mp4": "m4a",
  "audio/wav": "wav",
  "audio/mpeg": "mp3",
};

function roundSec(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function normalizeAudioMime(contentType?: string): string {
  const clean = String(contentType || "").split(";")[0].trim().toLowerCase();
  return SUPPORTED_AUDIO_MIMES[clean] || "audio/webm";
}

function estimateSpeechSeconds(transcript: string): number {
  const words = String(transcript || "").trim().split(/\s+/).filter(Boolean).length;
  if (words <= 0) return 1;
  return Math.max(1, Math.round(words / 2.5));
}

/**
 * Normalizes an STT provider string to `"deepgram" | "gemini" | "lokal"`.
 */
export function normalizeSttProvider(raw: unknown): SttProvider {
  const clean = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (clean === "lokal" || clean === "local" || clean === "whisper") return "lokal";
  if (clean === "gemini") return "gemini";
  return "deepgram";
}

/**
 * Loads the user's configured STT provider, base URL, and model from PostgreSQL.
 */
export async function resolveUserSttConfig(userId: string): Promise<UserSttConfig> {
  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { sttProvider: true, sttBaseUrl: true, sttModel: true },
    });
    if (!user) {
      return { sttProvider: "deepgram", sttBaseUrl: null, sttModel: "whisper-1" };
    }
    return {
      sttProvider: normalizeSttProvider(user.sttProvider),
      sttBaseUrl: user.sttBaseUrl?.trim() || null,
      sttModel: user.sttModel?.trim() || "whisper-1",
    };
  } catch {
    return { sttProvider: "deepgram", sttBaseUrl: null, sttModel: "whisper-1" };
  }
}

/**
 * Requests a short-lived Deepgram temporary access token via `/v1/auth/grant`
 * so the browser never receives the long-lived `DEEPGRAM_API_KEY`.
 */
export async function createDeepgramEphemeralToken(
  ttlSeconds = 60,
): Promise<{ token: string; expiresIn: number } | null> {
  const key = getDeepgramApiKey();
  if (!key) return null;

  const safeTtl = Math.min(60, Math.max(10, Math.floor(ttlSeconds)));
  try {
    const res = await fetch("https://api.deepgram.com/v1/auth/grant", {
      method: "POST",
      headers: {
        Authorization: `Token ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ ttl_seconds: safeTtl }),
      redirect: "error",
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return null;

    const json = (await res.json().catch(() => null)) as {
      access_token?: unknown;
      expires_in?: unknown;
    } | null;
    const token =
      typeof json?.access_token === "string" && json.access_token.trim()
        ? json.access_token.trim()
        : "";
    if (!token) return null;

    const expiresIn =
      typeof json?.expires_in === "number" && Number.isFinite(json.expires_in) && json.expires_in > 0
        ? Math.min(60, Math.floor(json.expires_in))
        : safeTtl;

    return { token, expiresIn };
  } catch {
    return null;
  }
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

function parseWhisperSpeaker(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isFinite(raw) && raw >= 0) return Math.floor(raw);
  if (typeof raw === "string") {
    const m = /(\d+)$/.exec(raw.trim());
    if (m) return Number(m[1]);
  }
  return null;
}

function mapWhisperWords(
  rawWords: unknown,
  fallbackStart: number,
  fallbackEnd: number,
  fallbackText: string,
): NotulenWord[] {
  const words: NotulenWord[] = [];
  if (Array.isArray(rawWords)) {
    for (const entry of rawWords) {
      if (!entry || typeof entry !== "object") continue;
      const wd = entry as WhisperWord;
      const token = String(wd.word ?? wd.w ?? "").trim();
      if (!token) continue;
      const rawS = wd.start ?? wd.s;
      const rawE = wd.end ?? wd.e;
      const s =
        typeof rawS === "number" && Number.isFinite(rawS) && rawS >= 0
          ? roundSec(rawS)
          : roundSec(fallbackStart);
      const e =
        typeof rawE === "number" && Number.isFinite(rawE) && rawE >= s
          ? roundSec(rawE)
          : s;
      words.push({ w: token, s, e });
    }
  }

  if (words.length === 0 && fallbackText.trim()) {
    const dur = Math.max(0, fallbackEnd - fallbackStart);
    const fb = buildFallbackSegments(fallbackText, dur)[0];
    if (fb) {
      return fb.words.map((wd) => ({
        w: wd.w,
        s: roundSec(fallbackStart + wd.s),
        e: roundSec(fallbackStart + wd.e),
      }));
    }
  }
  return words;
}

async function transcribeWithLocalWhisper(
  buf: Buffer,
  mimeType: string,
  lang: "id" | "en" | "multi",
  detailed: boolean,
  baseUrl: string | null,
  model: string | null,
): Promise<TranscribeAudioResult | null> {
  if (!baseUrl || !baseUrl.trim()) return null;

  try {
    const form = new FormData();
    const ext = EXT_BY_MIME[mimeType] || "webm";
    form.append("file", new Blob([new Uint8Array(buf)], { type: mimeType }), `audio.${ext}`);
    form.append("model", model?.trim() || "whisper-1");
    form.append("response_format", "verbose_json");
    if (lang === "id" || lang === "en") {
      form.append("language", lang);
    }

    const res = await fetchAiAman(
      baseUrl,
      "/v1/audio/transcriptions",
      {
        method: "POST",
        body: form,
      },
      { izinkanLokal: true, timeoutMs: 90000 },
    );

    if (!res.ok) {
      console.warn("STT Local Whisper HTTP:", res.status);
      return null;
    }

    const json = (await res.json().catch(() => null)) as {
      text?: unknown;
      duration?: unknown;
      segments?: unknown;
      words?: unknown;
    } | null;
    if (!json) return null;

    const rawText = typeof json.text === "string" ? json.text.trim() : "";
    const metaDuration =
      typeof json.duration === "number" && Number.isFinite(json.duration) && json.duration > 0
        ? roundSec(json.duration)
        : 0;

    const topLevelWords = Array.isArray(json.words) ? (json.words as WhisperWord[]) : [];
    const rawSegments = Array.isArray(json.segments) ? json.segments : [];
    let segments: NotulenSegment[] = [];

    if (detailed) {
      if (rawSegments.length > 0) {
        for (const rawSeg of rawSegments) {
          if (!rawSeg || typeof rawSeg !== "object") continue;
          const seg = rawSeg as WhisperSegment;
          const segText = typeof seg.text === "string" ? seg.text.trim() : "";
          const sStart =
            typeof seg.start === "number" && Number.isFinite(seg.start) && seg.start >= 0
              ? roundSec(seg.start)
              : 0;
          const sEnd =
            typeof seg.end === "number" && Number.isFinite(seg.end) && seg.end >= sStart
              ? roundSec(seg.end)
              : sStart;

          const matchedTopWords =
            !Array.isArray(seg.words) && topLevelWords.length > 0
              ? topLevelWords.filter((wd) => {
                  const ws = typeof wd.start === "number" ? wd.start : -1;
                  return ws >= sStart - 0.05 && ws <= sEnd + 0.05;
                })
              : seg.words;

          const words = mapWhisperWords(matchedTopWords, sStart, sEnd, segText);
          const text = segText || words.map((w) => w.w).join(" ").trim();
          if (!text) continue;

          segments.push({
            id: segments.length,
            speaker: parseWhisperSpeaker(seg.speaker),
            start: words.length > 0 ? Math.min(sStart, words[0].s) : sStart,
            end: words.length > 0 ? Math.max(sEnd, words[words.length - 1].e) : sEnd,
            text,
            words,
          });
        }
      } else if (topLevelWords.length > 0) {
        segments = groupAltWordsIntoSegments(
          topLevelWords.map((wd) => ({
            word: wd.word ?? wd.w,
            start: wd.start ?? wd.s,
            end: wd.end ?? wd.e,
            speaker: parseWhisperSpeaker(wd.speaker),
          })),
        );
      } else if (rawText) {
        segments = buildFallbackSegments(rawText, metaDuration);
      }
    }

    const segTranscript = segments.map((s) => s.text).join(" ").trim();
    const transcript =
      rawText ||
      segTranscript ||
      rawSegments
        .map((s) =>
          s && typeof s === "object" && typeof (s as WhisperSegment).text === "string"
            ? String((s as WhisperSegment).text).trim()
            : "",
        )
        .filter(Boolean)
        .join(" ")
        .trim();

    if (!transcript) return null;

    const maxSegEnd =
      segments.length > 0
        ? roundSec(Math.max(...segments.map((s) => s.end)))
        : rawSegments.reduce<number>((mx, s) => {
            if (!s || typeof s !== "object") return mx;
            const end = (s as WhisperSegment).end;
            return typeof end === "number" && Number.isFinite(end) ? Math.max(mx, roundSec(end)) : mx;
          }, 0);

    const duration = metaDuration > 0 ? metaDuration : maxSegEnd;
    return { transcript, segments, duration, provider: "lokal" };
  } catch (err) {
    console.warn("STT Local Whisper failed:", err instanceof Error ? err.message : "unknown error");
    return null;
  }
}

async function transcribeWithDeepgram(
  buf: Buffer,
  mimeType: string,
  lang: "id" | "en" | "multi",
  detailed: boolean,
  interim = false,
): Promise<TranscribeAudioResult | null> {
  const key = getDeepgramApiKey();
  if (!key) return null;

  try {
    const queryParts = [
      "model=nova-3",
      "smart_format=true",
      "punctuate=true",
      `language=${encodeURIComponent(lang)}`,
    ];
    if (detailed || !interim) {
      queryParts.push("utterances=true", "diarize=true");
    }
    const url = `https://api.deepgram.com/v1/listen?${queryParts.join("&")}`;

    const res = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Token ${key}`,
        "Content-Type": mimeType,
      },
      body: new Uint8Array(buf),
      signal: AbortSignal.timeout(interim ? 20000 : 90000),
    });

    if (!res.ok) {
      console.warn("STT Deepgram HTTP:", res.status);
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
    if (detailed) {
      if (utterances.length > 0) {
        for (const rawU of utterances) {
          if (!rawU || typeof rawU !== "object") continue;
          const u = rawU as DeepgramUtterance;
          const uText = typeof u.transcript === "string" ? u.transcript.trim() : "";
          const uStart =
            typeof u.start === "number" && Number.isFinite(u.start) && u.start >= 0 ? roundSec(u.start) : 0;
          const uEnd =
            typeof u.end === "number" && Number.isFinite(u.end) && u.end >= uStart ? roundSec(u.end) : uStart;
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
    }

    const utteranceFallback = utterances
      .map((u: unknown) =>
        u && typeof u === "object" && typeof (u as DeepgramUtterance).transcript === "string"
          ? String((u as DeepgramUtterance).transcript).trim()
          : "",
      )
      .filter(Boolean)
      .join(" ")
      .trim();

    const transcript = altTranscript || segments.map((s) => s.text).join(" ").trim() || utteranceFallback;
    if (!transcript) return null;

    const duration =
      metaDuration > 0
        ? metaDuration
        : segments.length > 0
          ? roundSec(Math.max(...segments.map((s) => s.end)))
          : 0;

    return { transcript, segments, duration, provider: "deepgram" };
  } catch (err) {
    console.warn("STT Deepgram failed:", err instanceof Error ? err.message : "unknown error");
    return null;
  }
}

async function transcribeWithGemini(
  buf: Buffer,
  mimeType: string,
  lang: "id" | "en" | "multi",
  detailed: boolean,
): Promise<TranscribeAudioResult | null> {
  const apiKey = getGeminiApiKey();
  if (!apiKey) return null;

  const prompt =
    lang === "en"
      ? "Transcribe the speech in this audio verbatim with natural punctuation. Output ONLY the plain verbatim transcript text, with no commentary, timestamps, speaker labels, or markdown formatting. If there is no intelligible speech, output an empty string."
      : lang === "id"
        ? "Transkripsikan ucapan dalam audio ini secara verbatim (apa adanya) dengan tanda baca alami. Balas HANYA teks transkrip polos tanpa komentar, tanpa timestamp, tanpa label pembicara, dan tanpa format markdown. Jika tidak ada ucapan yang terdengar, balas string kosong."
        : "Transcribe the speech in this audio verbatim in the original spoken language(s) (Indonesian, English, or mixed) with natural punctuation. Output ONLY the plain verbatim transcript text without commentary, timestamps, speaker labels, or markdown formatting. If there is no intelligible speech, output an empty string.";

  try {
    const genAI = new GoogleGenerativeAI(apiKey);
    const model = genAI.getGenerativeModel({ model: getGeminiModel() });
    const result = await model.generateContent(
      [
        { text: prompt },
        { inlineData: { mimeType, data: buf.toString("base64") } },
      ],
      { timeout: 90000 },
    );

    const rawText = result.response.text().trim();
    const cleaned = rawText.replace(/^```[\w-]*\s*/i, "").replace(/\s*```$/i, "").trim();
    if (!cleaned || /^(\[?(no speech|silence|empty|tidak ada suara)\]?)$/i.test(cleaned)) {
      return null;
    }

    const segments = detailed ? buildFallbackSegments(cleaned, 0) : [];
    return {
      transcript: cleaned,
      segments,
      duration: 0,
      provider: "gemini",
    };
  } catch (err) {
    console.warn("STT Gemini fallback failed:", err instanceof Error ? err.message : "unknown error");
    return null;
  }
}

/**
 * Transcribes an audio buffer using the user's configured STT provider (`lokal` Whisper,
 * Deepgram `nova-3`, or Gemini multimodal), falling back cleanly when allowed,
 * and logs `STT_SECONDS` usage when `userId` is provided.
 */
export async function transcribeAudioBuffer(
  buf: Buffer,
  opts?: TranscribeAudioOpts,
): Promise<TranscribeAudioResult | null> {
  if (!Buffer.isBuffer(buf) || buf.length === 0) return null;

  const mimeType = normalizeAudioMime(opts?.contentType);
  const lang = opts?.lang === "id" || opts?.lang === "en" || opts?.lang === "multi" ? opts.lang : "multi";
  const detailed = Boolean(opts?.detailed);
  const interim = Boolean(opts?.interim);
  const allowFallback = opts?.allowFallback !== false;

  const dbConfig = opts?.userId ? await resolveUserSttConfig(opts.userId) : null;
  const preferredProvider: SttProvider = opts?.sttProvider
    ? normalizeSttProvider(opts.sttProvider)
    : (dbConfig?.sttProvider ?? "deepgram");
  const sttBaseUrl =
    opts?.sttBaseUrl !== undefined ? opts.sttBaseUrl : (dbConfig?.sttBaseUrl ?? null);
  const sttModel = opts?.sttModel !== undefined ? opts.sttModel : (dbConfig?.sttModel ?? "whisper-1");

  const order: SttProvider[] =
    preferredProvider === "lokal"
      ? allowFallback
        ? ["lokal", "deepgram", "gemini"]
        : ["lokal"]
      : preferredProvider === "gemini"
        ? allowFallback
          ? ["gemini", "deepgram"]
          : ["gemini"]
        : allowFallback
          ? ["deepgram", "gemini"]
          : ["deepgram"];

  let result: TranscribeAudioResult | null = null;
  for (const provider of order) {
    if (provider === "lokal") {
      result = await transcribeWithLocalWhisper(buf, mimeType, lang, detailed, sttBaseUrl, sttModel);
    } else if (provider === "deepgram") {
      result = await transcribeWithDeepgram(buf, mimeType, lang, detailed, interim);
    } else {
      result = await transcribeWithGemini(buf, mimeType, lang, detailed);
    }
    if (result && result.transcript.trim()) break;
  }

  if (!result || !result.transcript.trim()) return null;

  const hintDuration =
    typeof opts?.durationHintSec === "number" &&
    Number.isFinite(opts.durationHintSec) &&
    opts.durationHintSec > 0
      ? roundSec(opts.durationHintSec)
      : 0;
  const computedDuration =
    result.duration > 0 ? result.duration : hintDuration;

  const finalResult: TranscribeAudioResult = {
    ...result,
    duration: computedDuration,
  };

  if (opts?.userId) {
    const usageUnits = Math.ceil(
      computedDuration > 0 ? computedDuration : estimateSpeechSeconds(finalResult.transcript),
    );
    await recordUsage({
      userId: opts.userId,
      category: "STT_SECONDS",
      provider: finalResult.provider,
      units: Math.max(1, usageUnits),
      meta: { lang, interim, detailed },
    });
  }

  return finalResult;
}
