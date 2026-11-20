import { NextRequest, NextResponse } from "next/server";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { prisma } from "@/lib/prisma";
import { getSessionUserId } from "@/lib/session";
import { periksaBaseUrl } from "@/lib/ai-url";

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY || "");

// Teks (bukan JSON) supaya hasilnya markdown rapi untuk Notes.
async function jalankanAi(userId: string, prompt: string): Promise<string> {
  const u = await prisma.user.findUnique({
    where: { id: userId },
    select: { aiProvider: true, aiBaseUrl: true, aiModel: true },
  });

  if (u?.aiProvider === "lokal") {
    let base: string;
    try {
      base = periksaBaseUrl(u.aiBaseUrl || "http://127.0.0.1:8080", { izinkanLokal: true });
    } catch (e: any) {
      throw new Error(String(e?.message || "Alamat server AI tidak sah."));
    }
    const r = await fetch(base + "/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(45000),
      body: JSON.stringify({
        model: u.aiModel || "local",
        temperature: 0.2,
        messages: [
          { role: "system", content: "Kamu asisten rapat. Balas markdown, tanpa pembuka." },
          { role: "user", content: prompt },
        ],
      }),
    });
    if (!r.ok) throw new Error("AI lokal HTTP " + r.status);
    const j = await r.json();
    return j?.choices?.[0]?.message?.content || "";
  }

  const model = genAI.getGenerativeModel({ model: "gemini-3.5-flash-lite" });
  const result = await model.generateContent(prompt);
  return result.response.text();
}

// Transkrip rapat -> ringkasan + simpan ke Notes.
export async function POST(req: NextRequest) {
  try {
    const userId = await getSessionUserId();
    if (!userId) return NextResponse.json({ error: "belum login" }, { status: 401 });

    const body = await req.json().catch(() => ({}));
    const transcript = typeof body.transcript === "string" ? body.transcript.trim() : "";
    if (transcript.length < 15) {
      return NextResponse.json({ error: "transkrip terlalu pendek" }, { status: 400 });
    }

    const prompt = [
      "Ini transkrip rapat (Bahasa Indonesia, hasil mesin, mungkin ada salah dengar).",
      "Buat catatan rapat dalam markdown dengan bagian PERSIS ini:",
      "## Ringkasan (2-3 kalimat)",
      "## Poin penting (bullets, maksimal 6)",
      "## Keputusan (bullets; tulis 'belum ada keputusan' bila tidak ada)",
      "## Tugas berikutnya (bullets berisi tugas — penanggung jawab bila disebut — tenggat bila disebut)",
      "Jangan mengarang. Kalau informasi tidak ada di transkrip, lewati.",
      "",
      "TRANSKRIP:",
      transcript.slice(0, 12000),
    ].join("\n");

    const summary = await jalankanAi(userId, prompt);

    const sekarang = new Date();
    const judul = "Rapat " + sekarang.toLocaleString("id-ID", {
      day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
    });

    const note = await prisma.note.create({
      data: {
        title: judul,
        content: summary.trim() + "\n\n---\n\n## Transkrip\n\n" + transcript,
        aiSummary: summary.trim(),
        userId,
      },
    });

    return NextResponse.json({ noteId: note.id, title: judul, summary: summary.trim(), transcript });
  } catch (e: any) {
    console.error("MEETING gagal:", e);
    const m = String(e?.message || e);
    const pesan = m.includes("AI lokal")
      ? "Ringkasan gagal: AI lokal tidak menjawab. Cek Setting → Mesin AI → Uji mesin."
      : "Ringkasan gagal dibuat. Transkrip masih bisa disimpan ulang.";
    return NextResponse.json({ error: pesan }, { status: 503 });
  }
}
