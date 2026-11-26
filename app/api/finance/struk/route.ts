import { NextRequest, NextResponse } from "next/server";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { getSessionUserId } from "@/lib/session";
import { getGeminiApiKey, getGeminiModel } from "@/lib/ai-config";
import { checkAiQuota } from "@/lib/rate-limit";
import { PayloadTooLargeError, readBodyWithLimit } from "@/lib/read-body";

const MAX_BYTES = 8 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES: Record<string, string> = {
  "image/jpeg": "image/jpeg",
  "image/jpg": "image/jpeg",
  "image/jfif": "image/jpeg",
  "image/png": "image/png",
  "image/webp": "image/webp",
  "image/gif": "image/gif",
};

// Foto struk -> data transaksi (jenis, nominal, keterangan, kategori, tanggal).
export async function POST(req: NextRequest) {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "belum login" }, { status: 401 });

  const quota = checkAiQuota(userId);
  if (!quota.allowed) {
    return NextResponse.json(
      { error: quota.reason || "Terlalu banyak permintaan AI." },
      { status: 429, headers: { "Retry-After": String(quota.retryAfterSec) } },
    );
  }

  const rawType = (req.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  const mimeType = ALLOWED_IMAGE_TYPES[rawType];
  if (!mimeType) {
    return NextResponse.json({ error: "kirim gambar struk (jpg/png/webp)" }, { status: 415 });
  }

  let buf: Buffer;
  try {
    buf = await readBodyWithLimit(req, MAX_BYTES);
  } catch (err) {
    if (err instanceof PayloadTooLargeError) {
      return NextResponse.json({ error: "gambar lebih dari 8 MB" }, { status: 413 });
    }
    return NextResponse.json({ error: "gagal membaca gambar struk" }, { status: 400 });
  }

  if (buf.length === 0) {
    return NextResponse.json({ error: "gambar struk kosong" }, { status: 400 });
  }

  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    return NextResponse.json({ error: "Layanan AI belum dikonfigurasi." }, { status: 503 });
  }

  try {
    const genAI = new GoogleGenerativeAI(apiKey);
    const model = genAI.getGenerativeModel({
      model: getGeminiModel(),
      generationConfig: { responseMimeType: "application/json" },
    });
    const hasil = await model.generateContent(
      [
        {
          text: [
            "Ini foto struk/nota belanja. Balas HANYA JSON valid:",
            '{"jenis":"OUT|IN","nominal":angka rupiah tanpa titik,"keterangan":"nama toko + ringkas item","kategori":"makan|transport|belanja|alat|tagihan|pemasukan|lain-lain","tanggal":"YYYY-MM-DD atau kosong"}',
            "Aturan: pengeluaran = OUT. Kalau nominal tidak terbaca, nominal 0. Jangan mengarang toko yang tidak ada.",
          ].join("\n"),
        },
        { inlineData: { mimeType, data: buf.toString("base64") } },
      ],
      { timeout: 45000 },
    );
    const teks = hasil.response.text();
    const data = JSON.parse(teks);
    return NextResponse.json({
      jenis: data.jenis === "IN" ? "IN" : "OUT",
      nominal: Math.max(0, Math.round(Number(data.nominal) || 0)),
      keterangan: String(data.keterangan || "").slice(0, 120),
      kategori: String(data.kategori || "lain-lain").slice(0, 30),
      tanggal: /^\d{4}-\d{2}-\d{2}$/.test(String(data.tanggal || "")) ? data.tanggal : "",
    });
  } catch (e) {
    console.error("STRUK ERROR:", e);
    return NextResponse.json({ error: "Struk gagal dibaca. Silakan coba lagi." }, { status: 503 });
  }
}
