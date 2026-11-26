"use client";

import { useEffect, useState } from "react";
import { Cpu, Cloud, Save, Loader2, CheckCircle2, Plug } from "lucide-react";
import { getAiSettings, saveAiSettings, testLocalAi } from "@/app/actions/ai-settings";
import { useAppPrefs } from "@/components/AppPreferencesProvider";

export default function PengaturanAiPage() {
  const { lang } = useAppPrefs();
  const tr = (idText: string, enText: string) => (lang === "en" ? enText : idText);

  const [provider, setProvider] = useState("gemini");
  const [baseUrl, setBaseUrl] = useState("http://127.0.0.1:8080");
  const [model, setModel] = useState("local");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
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
    setMsg(null);
    const r = await saveAiSettings({ provider, baseUrl, model });
    setSaving(false);
    setMsg({
      ok: !!r.success,
      text: r.success ? tr("Tersimpan", "Saved") : r.error || tr("Gagal menyimpan", "Failed to save"),
    });
  };

  const uji = async () => {
    setTes({ loading: true });
    const r = await testLocalAi();
    setTes(r);
  };

  return (
    <div className="p-6 max-w-3xl mx-auto space-y-5">
      <header className="flex items-center gap-3">
        <Cpu className="text-planetary dark:text-blue-400" size={26} />
        <div>
          <h1 className="text-2xl font-semibold text-galaxy dark:text-slate-100">{tr("Mesin AI", "AI Engine")}</h1>
          <p className="text-sm text-galaxy/60 dark:text-slate-400">{tr("Pakai API daring atau AI yang jalan di laptopmu sendiri", "Use a cloud API or local AI running on your laptop")}</p>
        </div>
      </header>

      {loading ? (
        <p className="text-sm text-galaxy/50 dark:text-slate-400 flex items-center gap-2"><Loader2 size={14} className="animate-spin" /> {tr("memuat…", "loading…")}</p>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              onClick={() => setProvider("gemini")}
              className={`text-left rounded-2xl border p-4 cursor-pointer transition-colors ${provider === "gemini" ? "border-planetary dark:border-blue-500 bg-planetary/5 dark:bg-blue-950/50" : "border-planetary/15 dark:border-slate-700 dark:bg-slate-800/50"}`}
            >
              <div className="flex items-center gap-2 text-galaxy dark:text-slate-100 font-medium"><Cloud size={16} /> API (Gemini)</div>
              <p className="text-xs text-galaxy/60 dark:text-slate-400 mt-1">{tr("Hasil paling akurat. Butuh internet dan kunci API di .env.", "Most accurate. Requires internet and API key in .env.")}</p>
            </button>
            <button
              onClick={() => setProvider("lokal")}
              className={`text-left rounded-2xl border p-4 cursor-pointer transition-colors ${provider === "lokal" ? "border-planetary dark:border-blue-500 bg-planetary/5 dark:bg-blue-950/50" : "border-planetary/15 dark:border-slate-700 dark:bg-slate-800/50"}`}
            >
              <div className="flex items-center gap-2 text-galaxy dark:text-slate-100 font-medium"><Cpu size={16} /> {tr("Lokal (llama.cpp)", "Local (llama.cpp)")}</div>
              <p className="text-xs text-galaxy/60 dark:text-slate-400 mt-1">{tr("Data tak keluar dari laptop. Lebih lambat, akurasi di bawah API.", "Data stays on your laptop. Slower, lower accuracy than API.")}</p>
            </button>
          </div>

          {provider === "lokal" && (
            <section className="rounded-2xl bg-paper-surface dark:bg-[#111827] border border-planetary/10 dark:border-slate-800 p-5 space-y-3">
              <label className="block text-xs text-galaxy/60 dark:text-slate-400">{tr("Alamat server lokal", "Local server URL")}</label>
              <input
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                className="w-full rounded-xl border border-planetary/20 dark:border-slate-700 bg-white dark:bg-slate-800 text-gray-900 dark:text-slate-100 px-3 py-2 text-sm"
                placeholder="http://127.0.0.1:8080"
              />
              <label className="block text-xs text-galaxy/60 dark:text-slate-400">{tr("Nama model (boleh dikosongkan)", "Model name (optional)")}</label>
              <input
                value={model}
                onChange={(e) => setModel(e.target.value)}
                className="w-full rounded-xl border border-planetary/20 dark:border-slate-700 bg-white dark:bg-slate-800 text-gray-900 dark:text-slate-100 px-3 py-2 text-sm"
                placeholder="local"
              />
              <button onClick={uji} className="inline-flex items-center gap-2 rounded-xl border border-planetary/30 dark:border-blue-500/40 text-planetary dark:text-blue-400 px-4 py-2 text-sm cursor-pointer">
                <Plug size={15} /> {tr("Uji koneksi", "Test connection")}
              </button>
              {tes?.loading && <p className="text-xs text-galaxy/50 dark:text-slate-400">{tr("menguji…", "testing…")}</p>}
              {tes && !tes.loading && (
                <p className={`text-xs ${tes.ok ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>
                  {tes.ok ? tr("Tersambung. Model terbaca: ", "Connected. Detected models: ") + (tes.models?.join(", ") || tr("tak ada nama", "unnamed")) : tr("Gagal: ", "Failed: ") + tes.error}
                </p>
              )}
              <pre className="text-[11px] bg-galaxy/5 dark:bg-slate-800/80 rounded-lg p-3 overflow-auto text-galaxy/70 dark:text-slate-300">{`# ${tr("jalankan dulu di terminal:", "run in terminal first:")}
llama-server -m model.gguf -c 4096 --port 8080`}</pre>
            </section>
          )}

          <div className="flex items-center gap-3">
            <button
              onClick={simpan}
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-xl bg-planetary dark:bg-blue-600 hover:bg-blue-800 dark:hover:bg-blue-500 text-white px-4 py-2 text-sm disabled:opacity-50 cursor-pointer"
            >
              {saving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />} {tr("Simpan", "Save")}
            </button>
            {msg && (
              <span className={`text-sm ${msg.ok ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"} flex items-center gap-1`}>
                {msg.ok && <CheckCircle2 size={14} />} {msg.text}
              </span>
            )}
          </div>

          <p className="text-xs text-galaxy/50 dark:text-slate-400">
            {tr("Pilihan ini dipakai oleh tombol bicara di island dan halaman AI Agent.", "This choice is used by the voice button in Dynamic Island and AI Agent.")}
          </p>
        </>
      )}
    </div>
  );
}
