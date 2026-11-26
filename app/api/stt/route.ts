import { NextRequest, NextResponse } from "next/server";
import { getDeepgramApiKey, getGeminiApiKey } from "@/lib/ai-config";
import { checkAiQuota } from "@/lib/rate-limit";
import { PayloadTooLargeError, readBodyWithLimit } from "@/lib/read-body";
import { getSessionUserId } from "@/lib/session";
import { transcribeAudioBuffer } from "@/lib/stt";

const MAX_STT_BYTES = 25 * 1024 * 1024;
const MIN_STT_BYTES = 1000;

// Transkripsi audio lewat server (Deepgram utama + fallback Gemini multimodal).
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

  let buf: Buffer;
  try {
    buf = await readBodyWithLimit(req, MAX_STT_BYTES);
  } catch (err: unknown) {
    if (err instanceof PayloadTooLargeError) {
      return NextResponse.json({ error: "rekaman terlalu besar" }, { status: 413 });
    }
    return NextResponse.json({ error: "gagal membaca audio" }, { status: 400 });
  }

  if (buf.length < MIN_STT_BYTES) {
    return NextResponse.json({ error: "rekaman terlalu pendek" }, { status: 400 });
  }

  if (!getDeepgramApiKey() && !getGeminiApiKey()) {
    return NextResponse.json({ error: "gagal menghubungi mesin transkrip" }, { status: 503 });
  }

  const rawLang = req.nextUrl.searchParams.get("lang") || "";
  const lang = rawLang === "id" || rawLang === "en" || rawLang === "multi" ? rawLang : "multi";

  try {
    const result = await transcribeAudioBuffer(buf, {
      contentType: req.headers.get("content-type") || undefined,
      lang,
    });

    if (!result || !result.transcript.trim()) {
      return NextResponse.json({ error: "suara tidak terbaca, coba lagi" }, { status: 422 });
    }

    return NextResponse.json({ transcript: result.transcript.trim(), provider: result.provider });
  } catch {
    return NextResponse.json({ error: "gagal menghubungi mesin transkrip" }, { status: 503 });
  }
}
