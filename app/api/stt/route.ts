import { NextRequest, NextResponse } from "next/server";
import { getDeepgramApiKey, getGeminiApiKey } from "@/lib/ai-config";
import { checkAiQuota } from "@/lib/rate-limit";
import { PayloadTooLargeError, readBodyWithLimit } from "@/lib/read-body";
import { getSessionUserId } from "@/lib/session";
import {
  createDeepgramEphemeralToken,
  normalizeSttProvider,
  resolveUserSttConfig,
  transcribeAudioBuffer,
} from "@/lib/stt";

const MAX_STT_BYTES = 25 * 1024 * 1024;
const MIN_STT_BYTES = 1000;

function parseLangParam(raw: string | null): "id" | "en" | "multi" {
  return raw === "id" || raw === "en" || raw === "multi" ? raw : "multi";
}

function parseBoolParam(raw: string | null): boolean {
  return raw === "1" || raw === "true";
}

/**
 * Returns WebSocket streaming STT configuration (`?mode=ws-config`) using short-lived
 * Deepgram temporary grants (`/v1/auth/grant`) when available, or safe chunk polling fallback.
 */
export async function GET(req: NextRequest) {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "belum login" }, { status: 401 });

  const lang = parseLangParam(req.nextUrl.searchParams.get("lang"));
  const userConfig = await resolveUserSttConfig(userId);

  if (userConfig.sttProvider === "deepgram" && getDeepgramApiKey()) {
    const grant = await createDeepgramEphemeralToken(60);
    if (grant) {
      const wsUrl =
        `wss://api.deepgram.com/v1/listen?model=nova-3` +
        `&interim_results=true&punctuate=true&smart_format=true&diarize=true` +
        `&language=${encodeURIComponent(lang)}`;

      return NextResponse.json(
        {
          wsSupported: true,
          provider: "deepgram",
          wsUrl,
          subprotocol: ["bearer", grant.token],
          expiresIn: grant.expiresIn,
          language: lang,
          fallbackChunkMs: 2000,
        },
        { headers: { "Cache-Control": "no-store" } },
      );
    }
  }

  return NextResponse.json(
    {
      wsSupported: false,
      provider: userConfig.sttProvider,
      language: lang,
      fallbackChunkMs: 2000,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

// Transkripsi audio lewat server (Local Whisper BYO / Deepgram / Gemini multimodal).
export async function POST(req: NextRequest) {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "belum login" }, { status: 401 });

  const quota = checkAiQuota(userId);
  if (!quota.allowed) {
    return NextResponse.json(
      { error: quota.reason || "Terlalu banyak permintaan AI. Coba lagi sebentar." },
      { status: 429, headers: { "Retry-After": String(quota.retryAfterSec) } },
    );
  }

  const contentTypeHeader = req.headers.get("content-type") || "";
  const isMultipart = contentTypeHeader.toLowerCase().includes("multipart/form-data");

  let buf: Buffer;
  let audioContentType: string | undefined = contentTypeHeader || undefined;

  try {
    if (isMultipart) {
      const declaredLen = Number(req.headers.get("content-length") || 0);
      if (Number.isFinite(declaredLen) && declaredLen > MAX_STT_BYTES + 1024 * 1024) {
        return NextResponse.json({ error: "rekaman terlalu besar" }, { status: 413 });
      }
      const form = await req.formData();
      const entry = form.get("audio") ?? form.get("file");
      if (!entry || typeof entry !== "object" || !("arrayBuffer" in entry)) {
        return NextResponse.json({ error: "berkas audio tidak ditemukan" }, { status: 400 });
      }
      if (entry.size > MAX_STT_BYTES) {
        return NextResponse.json({ error: "rekaman terlalu besar" }, { status: 413 });
      }
      buf = Buffer.from(await entry.arrayBuffer());
      audioContentType = entry.type || undefined;
    } else {
      buf = await readBodyWithLimit(req, MAX_STT_BYTES);
    }
  } catch (err: unknown) {
    if (err instanceof PayloadTooLargeError) {
      return NextResponse.json({ error: "rekaman terlalu besar" }, { status: 413 });
    }
    return NextResponse.json({ error: "gagal membaca audio" }, { status: 400 });
  }

  if (buf.length < MIN_STT_BYTES) {
    return NextResponse.json({ error: "rekaman terlalu pendek" }, { status: 400 });
  }

  const userConfig = await resolveUserSttConfig(userId);
  const rawProvider = req.nextUrl.searchParams.get("provider");
  const effectiveProvider = rawProvider ? normalizeSttProvider(rawProvider) : userConfig.sttProvider;

  const hasLocalWhisper = effectiveProvider === "lokal" && Boolean(userConfig.sttBaseUrl);
  if (!hasLocalWhisper && !getDeepgramApiKey() && !getGeminiApiKey()) {
    return NextResponse.json({ error: "gagal menghubungi mesin transkrip" }, { status: 503 });
  }

  const lang = parseLangParam(req.nextUrl.searchParams.get("lang"));
  const interim = parseBoolParam(req.nextUrl.searchParams.get("interim"));
  const detailed = parseBoolParam(req.nextUrl.searchParams.get("detailed"));

  try {
    const result = await transcribeAudioBuffer(buf, {
      contentType: audioContentType,
      lang,
      interim,
      detailed,
      userId,
      sttProvider: effectiveProvider,
      sttBaseUrl: userConfig.sttBaseUrl,
      sttModel: userConfig.sttModel,
    });

    if (!result || !result.transcript.trim()) {
      return NextResponse.json({ error: "suara tidak terbaca, coba lagi" }, { status: 422 });
    }

    return NextResponse.json({
      transcript: result.transcript.trim(),
      provider: result.provider,
      duration: result.duration,
      ...(detailed ? { segments: result.segments } : {}),
    });
  } catch {
    return NextResponse.json({ error: "gagal menghubungi mesin transkrip" }, { status: 503 });
  }
}
