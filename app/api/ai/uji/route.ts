import { NextRequest, NextResponse } from "next/server";
import { getSessionUserId } from "@/lib/session";
import { periksaBaseUrl } from "@/lib/ai-url";

// Uji cepat mesin AI sebelum dipakai: bedakan "kunci salah", "server mati",
// dan "model tak mendukung mode JSON" — bukan gagal senyap.
export async function POST(req: NextRequest) {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ ok: false, pesan: "belum login" }, { status: 401 });

  const { provider, baseUrl, model } = await req.json().catch(() => ({}));

  if (provider === "lokal") {
    let base: string;
    try {
      base = periksaBaseUrl(baseUrl || "http://127.0.0.1:8080", { izinkanLokal: true });
    } catch (e: any) {
      return NextResponse.json({ ok: false, pesan: String(e?.message || e) }, { status: 400 });
    }
    try {
      const r = await fetch(base + "/v1/models", { signal: AbortSignal.timeout(8000) });
      if (!r.ok) {
        return NextResponse.json({ ok: false, pesan: `Server lokal menjawab HTTP ${r.status} di ${base}. Pastikan llama.cpp/LM Studio sudah jalan dan port-nya benar.` });
      }
    } catch {
      return NextResponse.json({ ok: false, pesan: `Server lokal tidak bisa dihubungi di ${base}. Nyalakan dulu (mis. llama-server) lalu uji lagi.` });
    }

    try {
      const r = await fetch(base + "/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(25000),
        body: JSON.stringify({
          model: model || "local",
          max_tokens: 8,
          temperature: 0,
          response_format: { type: "json_object" },
          messages: [{ role: "user", content: 'Balas satu objek JSON: {"ok":true}' }],
        }),
      });
      if (!r.ok) {
        // Isi respons tidak dikirim ke client (bisa memuat potongan prompt/info server).
        return NextResponse.json({
          ok: false,
          pesan: `Server lokal hidup, tapi permintaan JSON ditolak (HTTP ${r.status}). Model ini mungkin tidak mendukung mode JSON. Coba model lain.`,
        });
      }
      const j = await r.json();
      const isi = j?.choices?.[0]?.message?.content || "";
      return NextResponse.json({ ok: true, pesan: `Siap dipakai. Model menjawab: ${String(isi).slice(0, 60)}` });
    } catch (e: any) {
      const habis = e?.name === "TimeoutError" || e?.name === "AbortError";
      return NextResponse.json({
        ok: false,
        pesan: habis
          ? "Model lokal terlalu lama menjawab (>25 detik). Model kecil di CPU bisa lambat — coba model lebih kecil."
          : "Gagal memanggil model lokal: " + String(e?.message || e),
      });
    }
  }

  // Gemini: cukup cek kunci & daftar model (tanpa menghabiskan kuota generasi)
  const key = process.env.GEMINI_API_KEY || "";
  if (!key) return NextResponse.json({ ok: false, pesan: "GEMINI_API_KEY kosong di .env aplikasi." });
  try {
    const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models?key=" + key, {
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) {
      return NextResponse.json({ ok: false, pesan: `Kunci Gemini ditolak (HTTP ${r.status}). Periksa GEMINI_API_KEY.` });
    }
    const j = await r.json();
    const ada = (j.models || []).some((m: any) => (m.name || "").includes("gemini-3.5-flash-lite"));
    return NextResponse.json({
      ok: true,
      pesan: ada
        ? "Siap dipakai (gemini-3.5-flash-lite tersedia)."
        : "Kunci valid, tapi gemini-3.5-flash-lite tak terdaftar. Model lain akan dipakai.",
    });
  } catch {
    return NextResponse.json({ ok: false, pesan: "Tidak bisa menghubungi Google. Periksa koneksi internet." });
  }
}
