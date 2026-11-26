import { NextRequest, NextResponse } from "next/server";
import { getSessionUserId } from "@/lib/session";

// Transkripsi audio lewat server (kunci Deepgram tak perlu dibuka ke browser).
export async function POST(req: NextRequest) {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "belum login" }, { status: 401 });

  const key = process.env.DEEPGRAM_API_KEY;
  if (!key) return NextResponse.json({ error: "DEEPGRAM_API_KEY kosong di .env" }, { status: 500 });

  const buf = Buffer.from(await req.arrayBuffer());
  if (buf.length < 3000) return NextResponse.json({ error: "rekaman terlalu pendek" }, { status: 400 });
  if (buf.length > 25 * 1024 * 1024) return NextResponse.json({ error: "rekaman terlalu besar" }, { status: 413 });

  const rawLang = req.nextUrl.searchParams.get("lang") || "";
  const lang = rawLang === "id" || rawLang === "en" || rawLang === "multi" ? rawLang : "multi";

  try {
    const r = await fetch(
      `https://api.deepgram.com/v1/listen?model=nova-3&language=${lang}&smart_format=true&punctuate=true`,
      {
        method: "POST",
        headers: { Authorization: "Token " + key, "Content-Type": "audio/webm" },
        body: buf,
        signal: AbortSignal.timeout(60000),
      }
    );
    if (!r.ok) return NextResponse.json({ error: "mesin transkrip menolak (HTTP " + r.status + ")" }, { status: 502 });
    const j = await r.json();
    const transcript = j?.results?.channels?.[0]?.alternatives?.[0]?.transcript || "";
    if (!transcript.trim()) return NextResponse.json({ error: "suara tidak terbaca, coba lagi" }, { status: 422 });
    return NextResponse.json({ transcript });
  } catch {
    return NextResponse.json({ error: "gagal menghubungi mesin transkrip" }, { status: 503 });
  }
}
