import { NextRequest, NextResponse } from "next/server";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { getSessionUserId } from "@/lib/session";

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY || "");

// Baca isi berkas yang diunggah ke AI Agent: teks langsung, gambar lewat model vision.
export async function POST(req: NextRequest) {
  const klaim = Number(req.headers.get("content-length") || 0);
  if (klaim > 9 * 1024 * 1024) return NextResponse.json({ error: "berkas terlalu besar (maks 8 MB)" }, { status: 413 });
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "belum login" }, { status: 401 });

  const nama = decodeURIComponent(req.headers.get("x-nama-berkas") || "berkas");
  const tipe = (req.headers.get("content-type") || "").split(";")[0];
  const buf = Buffer.from(await req.arrayBuffer());
  if (!buf.length) return NextResponse.json({ error: "berkas kosong" }, { status: 400 });
  if (buf.length > 8 * 1024 * 1024) return NextResponse.json({ error: "berkas lebih dari 8 MB" }, { status: 413 });

  // Teks biasa
  if (tipe.startsWith("text/") || /\.(txt|md|csv|json|log)$/i.test(nama)) {
    const teks = buf.toString("utf8").slice(0, 20000);
    if (!teks.trim()) return NextResponse.json({ error: "berkas teks kosong" }, { status: 400 });
    return NextResponse.json({ teks, jenis: "teks" });
  }

  // Gambar -> dibaca model vision
  if (tipe.startsWith("image/")) {
    const mime = ["image/png", "image/jpeg", "image/webp"].includes(tipe) ? tipe : "image/jpeg";
    try {
      const model = genAI.getGenerativeModel({ model: "gemini-3.5-flash-lite" });
      const hasil = await model.generateContent([
        {
          text:
            "Baca SEMUA teks pada gambar ini apa adanya (bahasa Indonesia). " +
            "Kalau ini struk/nota, ambil juga: nama toko, tanggal, total, dan daftar item. " +
            "Jangan mengarang; kalau tidak terbaca tulis 'tidak terbaca'.",
        },
        { inlineData: { mimeType: mime, data: buf.toString("base64") } },
      ]);
      const teks = hasil.response.text().trim();
      if (!teks) return NextResponse.json({ error: "teks pada gambar tidak terbaca" }, { status: 422 });
      return NextResponse.json({ teks, jenis: "gambar" });
    } catch (e: any) {
      return NextResponse.json({ error: "gagal membaca gambar: " + String(e?.message || e) }, { status: 503 });
    }
  }

  if (tipe === "application/pdf") {
    return NextResponse.json(
      { error: "PDF belum bisa dibaca langsung. Screenshot halamannya lalu unggah sebagai gambar." },
      { status: 415 }
    );
  }

  return NextResponse.json(
    { error: "Jenis berkas belum didukung. Pakai teks (txt/md/csv/json) atau gambar (png/jpg)." },
    { status: 415 }
  );
}
