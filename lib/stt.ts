import { GoogleGenerativeAI } from "@google/generative-ai";
import { getDeepgramApiKey, getGeminiApiKey, getGeminiModel } from "@/lib/ai-config";
import { buildFallbackSegments, type NotulenSegment, type NotulenWord } from "@/lib/meeting-store";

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

function roundSec(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function normalizeAudioMime(contentType?: string): string {
  const clean = String(contentType || "").split(";")[0].trim().toLowerCase();
  return SUPPORTED_AUDIO_MIMES[clean] || "audio/webm";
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

async function transcribeWithDeepgram(
  buf: Buffer,
  mimeType: string,
  lang: "id" | "en" | "multi",
  detailed: boolean,
): Promise<{ transcript: string; segments: NotulenSegment[]; duration: number; provider: "deepgram" } | null> {
  const key = getDeepgramApiKey();
  if (!key) return null;

  try {
    const url =
      `https://api.deepgram.com/v1/listen?model=nova-3` +
      `&utterances=true&diarize=true&smart_format=true&punctuate=true` +
      `&language=${encodeURIComponent(lang)}`;

    const res = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Token ${key}`,
        "Content-Type": mimeType,
      },
      body: new Uint8Array(buf),
      signal: AbortSignal.timeout(90000),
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
): Promise<{ transcript: string; segments: NotulenSegment[]; duration: number; provider: "gemini" } | null> {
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
 * Transcribes an audio buffer using Deepgram nova-3 first, falling back to Gemini
 * multimodal audio transcription when Deepgram is unconfigured, fails, or returns empty.
 */
export async function transcribeAudioBuffer(
  buf: Buffer,
  opts?: { contentType?: string; lang?: "id" | "en" | "multi"; detailed?: boolean },
): Promise<{ transcript: string; segments: NotulenSegment[]; duration: number; provider: "deepgram" | "gemini" } | null> {
  if (!Buffer.isBuffer(buf) || buf.length === 0) return null;

  const mimeType = normalizeAudioMime(opts?.contentType);
  const lang = opts?.lang === "id" || opts?.lang === "en" || opts?.lang === "multi" ? opts.lang : "multi";
  const detailed = Boolean(opts?.detailed);

  const dgResult = await transcribeWithDeepgram(buf, mimeType, lang, detailed);
  if (dgResult) return dgResult;

  return transcribeWithGemini(buf, mimeType, lang, detailed);
}
