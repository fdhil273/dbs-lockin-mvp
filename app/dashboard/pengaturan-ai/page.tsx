"use client";

import { useEffect, useState } from "react";
import { Cpu, Cloud, Save, Loader2, CheckCircle2, Plug } from "lucide-react";
import { getAiSettings, saveAiSettings, testLocalAi } from "@/app/actions/ai-settings";

export default function PengaturanAiPage() {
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

  const simpan = async () => {
    setSaving(true);
    setMsg("");
    const r = await saveAiSettings({ provider, baseUrl, model });
    setSaving(false);
    setMsg(r.success ? "Tersimpan" : (r.error || "Gagal menyimpan"));
  };

  const uji = async () => {
    setTes({ loading: true });
    const r = await testLocalAi();
    setTes(r);
  };

  return (
    <div className="p-6 max-w-3xl mx-auto space-y-5">
      <header className="flex items-center gap-3">
        <Cpu className="text-planetary" size={26} />
        <div>
          <h1 className="text-2xl font-semibold text-galaxy">Mesin AI</h1>
          <p className="text-sm text-galaxy/60">Pakai API daring atau AI yang jalan di laptopmu sendiri</p>
        </div>
      </header>

      {loading ? (
        <p className="text-sm text-galaxy/50 flex items-center gap-2"><Loader2 size={14} className="animate-spin" /> memuat…</p>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              onClick={() => setProvider("gemini")}
              className={`text-left rounded-2xl border p-4 ${provider === "gemini" ? "border-planetary bg-planetary/5" : "border-planetary/15"}`}
            >
              <div className="flex items-center gap-2 text-galaxy font-medium"><Cloud size={16} /> API (Gemini)</div>
              <p className="text-xs text-galaxy/60 mt-1">Hasil paling akurat. Butuh internet dan kunci API di <code>.env</code>.</p>
            </button>
            <button
              onClick={() => setProvider("lokal")}
              className={`text-left rounded-2xl border p-4 ${provider === "lokal" ? "border-planetary bg-planetary/5" : "border-planetary/15"}`}
            >
              <div className="flex items-center gap-2 text-galaxy font-medium"><Cpu size={16} /> Lokal (llama.cpp)</div>
              <p className="text-xs text-galaxy/60 mt-1">Data tak keluar dari laptop. Lebih lambat, akurasi di bawah API.</p>
            </button>
          </div>

          {provider === "lokal" && (
            <section className="rounded-2xl bg-paper-surface border border-planetary/10 p-5 space-y-3">
              <label className="block text-xs text-galaxy/60">Alamat server lokal</label>
              <input
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                className="w-full rounded-xl border border-planetary/20 px-3 py-2 text-sm"
                placeholder="http://127.0.0.1:8080"
              />
              <label className="block text-xs text-galaxy/60">Nama model (boleh dikosongkan)</label>
              <input
                value={model}
                onChange={(e) => setModel(e.target.value)}
                className="w-full rounded-xl border border-planetary/20 px-3 py-2 text-sm"
                placeholder="local"
              />
              <button onClick={uji} className="inline-flex items-center gap-2 rounded-xl border border-planetary/30 text-planetary px-4 py-2 text-sm">
                <Plug size={15} /> Uji koneksi
              </button>
              {tes?.loading && <p className="text-xs text-galaxy/50">menguji…</p>}
              {tes && !tes.loading && (
                <p className={`text-xs ${tes.ok ? "text-emerald-600" : "text-rose-600"}`}>
                  {tes.ok ? "Tersambung. Model terbaca: " + (tes.models?.join(", ") || "tak ada nama") : "Gagal: " + tes.error}
                </p>
              )}
              <pre className="text-[11px] bg-galaxy/5 rounded-lg p-3 overflow-auto text-galaxy/70">{`# jalankan dulu di terminal:
llama-server -m model.gguf -c 4096 --port 8080`}</pre>
            </section>
          )}

          <div className="flex items-center gap-3">
            <button
              onClick={simpan}
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-xl bg-planetary text-white px-4 py-2 text-sm disabled:opacity-50"
            >
              {saving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />} Simpan
            </button>
            {msg && (
              <span className={`text-sm ${msg === "Tersimpan" ? "text-emerald-600" : "text-rose-600"} flex items-center gap-1`}>
                {msg === "Tersimpan" && <CheckCircle2 size={14} />} {msg}
              </span>
            )}
          </div>

          <p className="text-xs text-galaxy/50">
            Pilihan ini dipakai oleh tombol bicara di island dan halaman AI Agent.
          </p>
        </>
      )}
    </div>
  );
}
