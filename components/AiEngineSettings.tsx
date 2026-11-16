"use client";

import { useEffect, useState } from "react";
import { Cpu, Cloud, Save, Loader2, Plug, CheckCircle2 } from "lucide-react";
import { getAiSettings, saveAiSettings, testLocalAi } from "@/app/actions/ai-settings";

// Panel "Mesin AI" — dipakai di halaman Setting (bukan menu terpisah).
export default function AiEngineSettings() {
  const [provider, setProvider] = useState("gemini");
  const [baseUrl, setBaseUrl] = useState("http://127.0.0.1:8080");
  const [model, setModel] = useState("local");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState("");
  const [tes, setTes] = useState<any>(null);

  useEffect(() => {
    (async () => {
      const s = await getAiSettings();
      setProvider(s.provider);
      setBaseUrl(s.baseUrl);
      setModel(s.model);
      setLoading(false);
    })();
  }, []);

  const [ujiMsg, setUjiMsg] = useState<{ ok: boolean; pesan: string } | null>(null);
  const [ujiSibuk, setUjiSibuk] = useState(false);

  // Cek mesin sebelum dipakai: kunci salah / server mati / model tanpa mode JSON.
  const ujiMesin = async () => {
    setUjiSibuk(true);
    setUjiMsg(null);
    try {
      const r = await fetch("/api/ai/uji", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider, baseUrl, model }),
      });
      const j = await r.json();
      setUjiMsg({ ok: !!j.ok, pesan: j.pesan || (j.ok ? "Siap." : "Gagal.") });
    } catch (e: any) {
      setUjiMsg({ ok: false, pesan: "Uji gagal: " + String(e?.message || e) });
    }
    setUjiSibuk(false);
  };

  const simpan = async () => {
    setSaving(true);
    setMsg("");
    const r = await saveAiSettings({ provider, baseUrl, model });
    setSaving(false);
    setMsg(r.success ? "Tersimpan" : r.error || "Gagal menyimpan");
  };

  return (
    <section className="mt-10 pt-8 border-t border-gray-100">
      <div className="flex items-start gap-3 mb-5">
        <Cpu className="w-6 h-6 text-[#2e42a5] shrink-0" />
        <div>
          <h2 className="text-base font-bold text-[#2e42a5]">Mesin AI</h2>
          <p className="text-[13px] text-gray-400 mt-0.5">Pilih API daring atau AI yang jalan di laptop sendiri</p>
        </div>
      </div>

      {loading ? (
        <p className="text-sm text-gray-400 flex items-center gap-2 ml-9">
          <Loader2 className="w-4 h-4 animate-spin" /> memuat…
        </p>
      ) : (
        <div className="ml-0 md:ml-9 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              onClick={() => setProvider("gemini")}
              className={`text-left rounded-2xl border p-4 ${provider === "gemini" ? "border-[#2e42a5] bg-blue-50/40" : "border-gray-200"}`}
            >
              <div className="flex items-center gap-2 font-bold text-[#1e2a5e] text-sm"><Cloud size={16} /> API (Gemini)</div>
              <p className="text-[12px] text-gray-500 mt-1">Paling akurat. Butuh internet + kunci API.</p>
            </button>
            <button
              onClick={() => setProvider("lokal")}
              className={`text-left rounded-2xl border p-4 ${provider === "lokal" ? "border-[#2e42a5] bg-blue-50/40" : "border-gray-200"}`}
            >
              <div className="flex items-center gap-2 font-bold text-[#1e2a5e] text-sm"><Cpu size={16} /> Lokal (llama.cpp)</div>
              <p className="text-[12px] text-gray-500 mt-1">Data tak keluar dari laptop. Lebih lambat.</p>
            </button>
          </div>

          {provider === "lokal" && (
            <div className="space-y-2">
              <input
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder="http://127.0.0.1:8080"
                className="w-full rounded-xl border border-gray-200 px-3 py-2 text-sm"
              />
              <input
                value={model}
                onChange={(e) => setModel(e.target.value)}
                placeholder="nama model (boleh dikosongkan)"
                className="w-full rounded-xl border border-gray-200 px-3 py-2 text-sm"
              />
              <button
                onClick={async () => { setTes({ loading: true }); setTes(await testLocalAi()); }}
                className="inline-flex items-center gap-2 rounded-xl border border-[#2e42a5]/30 text-[#2e42a5] px-4 py-2 text-sm"
              >
                <Plug size={15} /> Uji koneksi
              </button>
              {tes && !tes.loading && (
                <p className={`text-xs ${tes.ok ? "text-emerald-600" : "text-rose-600"}`}>
                  {tes.ok ? "Tersambung: " + (tes.models?.join(", ") || "ok") : "Gagal: " + tes.error}
                </p>
              )}
            </div>
          )}

          <div className="flex items-center gap-3">
            <button
              onClick={simpan}
              disabled={saving}
              className="bg-[#2e42a5] text-white px-5 py-2 rounded-xl text-sm font-bold flex items-center gap-2 disabled:opacity-50"
            >
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} Simpan Mesin AI
            </button>
            <button
              onClick={ujiMesin}
              disabled={ujiSibuk}
              className="px-4 py-2 rounded-xl border border-gray-200 text-gray-700 text-sm font-bold hover:bg-gray-50 disabled:opacity-60"
            >
              {ujiSibuk ? "Menguji…" : "Uji mesin"}
            </button>
            {msg && (
              <span className={`text-sm flex items-center gap-1 ${msg === "Tersimpan" ? "text-emerald-600" : "text-rose-600"}`}>
                {msg === "Tersimpan" && <CheckCircle2 className="w-4 h-4" />} {msg}
              </span>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
