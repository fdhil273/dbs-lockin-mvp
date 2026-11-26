import { NextRequest, NextResponse } from "next/server";
import { getSessionUserId } from "@/lib/session";
import { fetchAiAman, validasiAlamatAi } from "@/lib/ai-url";
import { getGeminiApiKey, getGeminiModel } from "@/lib/ai-config";

// Uji cepat mesin AI sebelum dipakai: bedakan "kunci salah", "server mati",
// dan "model tak mendukung mode JSON" — bukan gagal senyap.
export async function POST(req: NextRequest) {
  try {
    const userId = await getSessionUserId();
    if (!userId) return NextResponse.json({ ok: false, pesan: "belum login" }, { status: 401 });

    const { provider, baseUrl, model } = await req.json().catch(() => ({}));

    if (provider === "lokal") {
      let base: string;
      try {
        base = await validasiAlamatAi(baseUrl || "http://127.0.0.1:8080", { izinkanLokal: true });
      } catch (e: unknown) {
        return NextResponse.json(
          { ok: false, pesan: e instanceof Error ? e.message : "Alamat server AI tidak sah." },
          { status: 400 },
        );
      }

      try {
        const r = await fetchAiAman(base, "/v1/models", {}, { izinkanLokal: true, timeoutMs: 8000 });
        if (!r.ok) {
          return NextResponse.json({
            ok: false,
            pesan: `Server lokal menjawab HTTP ${r.status} di ${base}. Pastikan llama.cpp/LM Studio sudah jalan dan port-nya benar.`,
          });
        }
      } catch {
        return NextResponse.json({
          ok: false,
          pesan: `Server lokal tidak bisa dihubungi di ${base}. Nyalakan dulu (mis. llama-server) lalu uji lagi.`,
        });
      }

      try {
        const r = await fetchAiAman(
          base,
          "/v1/chat/completions",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              model: model || "local",
              max_tokens: 8,
              temperature: 0,
              response_format: { type: "json_object" },
              messages: [{ role: "user", content: 'Balas satu objek JSON: {"ok":true}' }],
            }),
          },
          { izinkanLokal: true, timeoutMs: 25000 },
        );
        if (!r.ok) {
          return NextResponse.json({
            ok: false,
            pesan: `Server lokal hidup, tapi permintaan JSON ditolak (HTTP ${r.status}). Model ini mungkin tidak mendukung mode JSON. Coba model lain.`,
          });
        }
        const j = await r.json();
        const isi = j?.choices?.[0]?.message?.content || "";
        return NextResponse.json({ ok: true, pesan: `Siap dipakai. Model menjawab: ${String(isi).slice(0, 60)}` });
      } catch (e: unknown) {
        const habis = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
        return NextResponse.json({
          ok: false,
          pesan: habis
            ? "Model lokal terlalu lama menjawab (>25 detik). Model kecil di CPU bisa lambat — coba model lebih kecil."
            : "Gagal memanggil model lokal. Pastikan server aktif dan mendukung mode JSON.",
        });
      }
    }

    // Gemini: cek kunci & daftar model (pakai header x-goog-api-key agar key tidak masuk URL)
    const key = getGeminiApiKey();
    if (!key) return NextResponse.json({ ok: false, pesan: "GEMINI_API_KEY belum dikonfigurasi." });
    const geminiModel = getGeminiModel();

    try {
      const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models", {
        headers: { "x-goog-api-key": key },
        redirect: "error",
        signal: AbortSignal.timeout(15000),
      });
      if (!r.ok) {
        return NextResponse.json({ ok: false, pesan: `Kunci Gemini ditolak (HTTP ${r.status}). Periksa GEMINI_API_KEY.` });
      }
      const j = (await r.json()) as { models?: Array<{ name?: string }> };
      const ada = (j.models || []).some((m) => (m.name || "").includes(geminiModel));
      return NextResponse.json({
        ok: true,
        pesan: ada
          ? `Siap dipakai (${geminiModel} tersedia).`
          : `Kunci valid, tapi ${geminiModel} tak terdaftar. Model lain akan dipakai.`,
      });
    } catch {
      return NextResponse.json({ ok: false, pesan: "Tidak bisa menghubungi Google. Periksa koneksi internet." });
    }
  } catch {
    return NextResponse.json({ ok: false, pesan: "Gagal menguji mesin AI." }, { status: 500 });
  }
}
