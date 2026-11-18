import { NextRequest, NextResponse } from "next/server";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { getSessionUserId } from "@/lib/session";

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY || "");

// Foto struk -> data transaksi (jenis, nominal, keterangan, kategori, tanggal).
export async function POST(req: NextRequest) {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "belum login" }, { status: 401 });

  const tipe = (req.headers.get("content-type") || "").split(";")[0];
  if (!tipe.startsWith("image/")) return NextResponse.json({ error: "kirim gambar struk (jpg/png)" }, { status: 415 });

  const buf = Buffer.from(await req.arrayBuffer());
  if (buf.length > 8 * 1024 * 1024) return NextResponse.json({ error: "gambar lebih dari 8 MB" }, { status: 413 });

  try {
    const model = genAI.getGenerativeModel({
      model: "gemini-3.5-flash-lite",
      generationConfig: { responseMimeType: "application/json" },
    });
    const hasil = await model.generateContent([
      {
        text: [
          "Ini foto struk/nota belanja. Balas HANYA JSON valid:",
          '{"jenis":"OUT|IN","nominal":angka rupiah tanpa titik,"keterangan":"nama toko + ringkas item","kategori":"makan|transport|belanja|alat|tagihan|pemasukan|lain-lain","tanggal":"YYYY-MM-DD atau kosong"}',
          "Aturan: pengeluaran = OUT. Kalau nominal tidak terbaca, nominal 0. Jangan mengarang toko yang tidak ada.",
        ].join("\n"),
      },
      { inlineData: { mimeType: tipe, data: buf.toString("base64") } },
    ]);
    const teks = hasil.response.text();
    const data = JSON.parse(teks);
    return NextResponse.json({
      jenis: data.jenis === "IN" ? "IN" : "OUT",
      nominal: Math.max(0, Math.round(Number(data.nominal) || 0)),
      keterangan: String(data.keterangan || "").slice(0, 120),
      kategori: String(data.kategori || "lain-lain").slice(0, 30),
      tanggal: /^\d{4}-\d{2}-\d{2}$/.test(String(data.tanggal || "")) ? data.tanggal : "",
    });
  } catch (e: any) {
    return NextResponse.json({ error: "struk gagal dibaca: " + String(e?.message || e) }, { status: 503 });
  }
}
