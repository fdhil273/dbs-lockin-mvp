"use client";

import { useEffect, useState } from "react";
import { Cpu, Cloud, Save, Loader2, Plug, CheckCircle2, KeyRound, Eye, EyeOff, ShieldCheck } from "lucide-react";
import { getAiSettings, saveAiSettings, testLocalAi } from "@/app/actions/ai-settings";
import { useAppPrefs } from "@/components/AppPreferencesProvider";

// Panel "Mesin AI" — dipakai di halaman Setting (bukan menu terpisah).
export default function AiEngineSettings() {
  const { lang, t } = useAppPrefs();
  const tr = (idText: string, enText: string) => (lang === "en" ? enText : idText);

  const [provider, setProvider] = useState("gemini");
  const [baseUrl, setBaseUrl] = useState("http://127.0.0.1:8080");
  const [model, setModel] = useState("local");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [tes, setTes] = useState<any>(null);

  const [hasRuntimeKeysApi, setHasRuntimeKeysApi] = useState(false);
  const [keysStatus, setKeysStatus] = useState<{ hasGemini: boolean; hasDeepgram: boolean }>({
    hasGemini: false,
    hasDeepgram: false,
  });
  const [geminiApiKey, setGeminiApiKey] = useState("");
  const [deepgramApiKey, setDeepgramApiKey] = useState("");
  const [showGeminiKey, setShowGeminiKey] = useState(false);
  const [showDeepgramKey, setShowDeepgramKey] = useState(false);
  const [savingKeys, setSavingKeys] = useState(false);
  const [keysMsg, setKeysMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    (async () => {
      const s = await getAiSettings();
      setProvider(s.provider);
      setBaseUrl(s.baseUrl);
      setModel(s.model);
      setLoading(false);
    })();

    const bridge = typeof window !== "undefined" ? window.lockinApp : undefined;
    if (bridge?.getRuntimeKeysStatus) {
      setHasRuntimeKeysApi(true);
      bridge
        .getRuntimeKeysStatus()
        .then((st) => {
          if (st) {
            setKeysStatus({ hasGemini: !!st.hasGemini, hasDeepgram: !!st.hasDeepgram });
          }
        })
        .catch(() => {});
    }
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
      setUjiMsg({ ok: !!j.ok, pesan: j.pesan || (j.ok ? tr("Siap.", "Ready.") : tr("Gagal.", "Failed.")) });
    } catch (e: any) {
      setUjiMsg({ ok: false, pesan: tr("Uji gagal: ", "Test failed: ") + String(e?.message || e) });
    }
    setUjiSibuk(false);
  };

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

  const submitRuntimeKeys = async (
    payload: {
      geminiApiKey?: string | null;
      deepgramApiKey?: string | null;
      clearGemini?: boolean;
      clearDeepgram?: boolean;
    },
    clearInputs = false
  ) => {
    const saveFn = window.lockinApp?.saveRuntimeKeys;
    if (!saveFn) return;
    setSavingKeys(true);
    setKeysMsg(null);
    try {
      const res = await saveFn(payload);
      if (res?.ok) {
        setKeysStatus({ hasGemini: !!res.hasGemini, hasDeepgram: !!res.hasDeepgram });
        if (clearInputs) {
          setGeminiApiKey("");
          setDeepgramApiKey("");
        }
        setKeysMsg({ ok: true, text: t("ai.keysSaved") });
      } else {
        setKeysMsg({ ok: false, text: t("ai.keysSaveFail") });
      }
    } catch {
      setKeysMsg({ ok: false, text: t("ai.keysSaveFail") });
    } finally {
      setSavingKeys(false);
    }
  };

  const saveKeys = async () => {
    const payload: { geminiApiKey?: string; deepgramApiKey?: string } = {};
    if (geminiApiKey.trim()) payload.geminiApiKey = geminiApiKey.trim();
    if (deepgramApiKey.trim()) payload.deepgramApiKey = deepgramApiKey.trim();
    if (!payload.geminiApiKey && !payload.deepgramApiKey) {
      setKeysMsg({ ok: false, text: t("ai.keysNeedValue") });
      return;
    }
    await submitRuntimeKeys(payload, true);
  };

  const runtimeKeyFields = [
    {
      field: "geminiApiKey" as const,
      clearFlag: "clearGemini" as const,
      label: t("ai.geminiKeyLabel"),
      configured: keysStatus.hasGemini,
      value: geminiApiKey,
      setValue: setGeminiApiKey,
      visible: showGeminiKey,
      toggleVisible: () => setShowGeminiKey((v) => !v),
    },
    {
      field: "deepgramApiKey" as const,
      clearFlag: "clearDeepgram" as const,
      label: t("ai.deepgramKeyLabel"),
      configured: keysStatus.hasDeepgram,
      value: deepgramApiKey,
      setValue: setDeepgramApiKey,
      visible: showDeepgramKey,
      toggleVisible: () => setShowDeepgramKey((v) => !v),
    },
  ];

  return (
    <section className="mt-10 pt-8 border-t border-gray-100 dark:border-slate-800">
      <div className="flex items-start gap-3 mb-5">
        <Cpu className="w-6 h-6 text-[#2e42a5] dark:text-blue-400 shrink-0" />
        <div>
          <h2 className="text-base font-bold text-[#2e42a5] dark:text-blue-400">{tr("Mesin AI", "AI Engine")}</h2>
          <p className="text-[13px] text-gray-400 dark:text-slate-400 mt-0.5">{tr("Pilih API daring atau AI yang jalan di laptop sendiri", "Choose a cloud API or local AI running on your laptop")}</p>
        </div>
      </div>

      {loading ? (
        <p className="text-sm text-gray-400 dark:text-slate-400 flex items-center gap-2 ml-9">
          <Loader2 className="w-4 h-4 animate-spin" /> {tr("memuat…", "loading…")}
        </p>
      ) : (
        <div className="ml-0 md:ml-9 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              onClick={() => setProvider("gemini")}
              className={`text-left rounded-2xl border p-4 cursor-pointer transition-colors ${
                provider === "gemini"
                  ? "border-[#2e42a5] dark:border-blue-500 bg-blue-50/40 dark:bg-blue-950/50"
                  : "border-gray-200 dark:border-slate-700 dark:bg-slate-800/50 hover:border-gray-300 dark:hover:border-slate-600"
              }`}
            >
              <div className="flex items-center gap-2 font-bold text-[#1e2a5e] dark:text-slate-100 text-sm"><Cloud size={16} /> API (Gemini)</div>
              <p className="text-[12px] text-gray-500 dark:text-slate-400 mt-1">{tr("Paling akurat. Butuh internet + kunci API.", "Most accurate. Requires internet + API key.")}</p>
            </button>
            <button
              onClick={() => setProvider("lokal")}
              className={`text-left rounded-2xl border p-4 cursor-pointer transition-colors ${
                provider === "lokal"
                  ? "border-[#2e42a5] dark:border-blue-500 bg-blue-50/40 dark:bg-blue-950/50"
                  : "border-gray-200 dark:border-slate-700 dark:bg-slate-800/50 hover:border-gray-300 dark:hover:border-slate-600"
              }`}
            >
              <div className="flex items-center gap-2 font-bold text-[#1e2a5e] dark:text-slate-100 text-sm"><Cpu size={16} /> {tr("Lokal (llama.cpp)", "Local (llama.cpp)")}</div>
              <p className="text-[12px] text-gray-500 dark:text-slate-400 mt-1">{tr("Data tak keluar dari laptop. Lebih lambat.", "Data stays on your laptop. Slower.")}</p>
            </button>
          </div>

          {provider === "lokal" && (
            <div className="space-y-2">
              <input
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder="http://127.0.0.1:8080"
                className="w-full rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-gray-900 dark:text-slate-100 px-3 py-2 text-sm"
              />
              <input
                value={model}
                onChange={(e) => setModel(e.target.value)}
                placeholder={tr("nama model (boleh dikosongkan)", "model name (optional)")}
                className="w-full rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-gray-900 dark:text-slate-100 px-3 py-2 text-sm"
              />
              <button
                onClick={async () => { setTes({ loading: true }); setTes(await testLocalAi()); }}
                className="inline-flex items-center gap-2 rounded-xl border border-[#2e42a5]/30 dark:border-blue-500/40 text-[#2e42a5] dark:text-blue-400 px-4 py-2 text-sm cursor-pointer hover:bg-blue-50/50 dark:hover:bg-blue-950/40"
              >
                <Plug size={15} /> {tr("Uji koneksi", "Test connection")}
              </button>
              {tes && !tes.loading && (
                <p className={`text-xs ${tes.ok ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>
                  {tes.ok ? tr("Tersambung: ", "Connected: ") + (tes.models?.join(", ") || "ok") : tr("Gagal: ", "Failed: ") + tes.error}
                </p>
              )}
            </div>
          )}

          <div className="flex items-center gap-3 flex-wrap">
            <button
              onClick={simpan}
              disabled={saving}
              className="bg-[#2e42a5] dark:bg-blue-600 hover:bg-blue-800 dark:hover:bg-blue-500 text-white px-5 py-2 rounded-xl text-sm font-bold flex items-center gap-2 disabled:opacity-50 cursor-pointer"
            >
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} {tr("Simpan Mesin AI", "Save AI Engine")}
            </button>
            <button
              onClick={ujiMesin}
              disabled={ujiSibuk}
              className="px-4 py-2 rounded-xl border border-gray-200 dark:border-slate-700 text-gray-700 dark:text-slate-200 text-sm font-bold hover:bg-gray-50 dark:hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
            >
              {ujiSibuk ? tr("Menguji…", "Testing…") : tr("Uji mesin", "Test engine")}
            </button>
            {ujiMsg && (
              <span className={`text-xs ${ujiMsg.ok ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>
                {ujiMsg.pesan}
              </span>
            )}
            {msg && (
              <span className={`text-sm flex items-center gap-1 ${msg.ok ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>
                {msg.ok && <CheckCircle2 className="w-4 h-4" />} {msg.text}
              </span>
            )}
          </div>

          {hasRuntimeKeysApi && (
            <div className="mt-6 rounded-2xl border border-gray-200 dark:border-slate-700 bg-[#f8fafc] dark:bg-slate-800/50 p-5 space-y-4">
              <div className="flex items-start gap-2.5">
                <KeyRound className="w-5 h-5 text-[#2e42a5] dark:text-blue-400 shrink-0 mt-0.5" />
                <div>
                  <h3 className="text-sm font-bold text-[#1e2a5e] dark:text-slate-100">
                    {t("ai.runtimeKeysTitle")}
                  </h3>
                  <p className="text-[12px] text-gray-500 dark:text-slate-400 mt-0.5 flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <span>{t("ai.runtimeKeysDesc")}</span>
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {runtimeKeyFields.map((item) => (
                  <div key={item.field}>
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <label className="text-xs font-bold text-gray-600 dark:text-slate-300">{item.label}</label>
                      <div className="flex items-center gap-2">
                        <span
                          className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                            item.configured
                              ? "bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800"
                              : "bg-gray-100 dark:bg-slate-800 text-gray-500 dark:text-slate-400 border border-gray-200 dark:border-slate-700"
                          }`}
                        >
                          {item.configured ? t("ai.keyConfigured") : t("ai.keyNotSet")}
                        </span>
                        {item.configured && (
                          <button
                            type="button"
                            onClick={() => submitRuntimeKeys({ [item.field]: null, [item.clearFlag]: true })}
                            disabled={savingKeys}
                            className="text-[11px] font-semibold text-rose-600 dark:text-rose-400 hover:underline disabled:opacity-50 cursor-pointer"
                          >
                            {t("ai.clearKeyBtn")}
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="relative">
                      <input
                        type={item.visible ? "text" : "password"}
                        value={item.value}
                        onChange={(e) => item.setValue(e.target.value)}
                        autoComplete="off"
                        spellCheck={false}
                        placeholder={
                          item.configured ? t("ai.keyPlaceholderConfigured") : t("ai.keyPlaceholderEmpty")
                        }
                        className="w-full rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-gray-900 dark:text-slate-100 pl-3 pr-10 py-2 text-xs outline-none focus:ring-2 focus:ring-[#2e42a5]/30"
                      />
                      <button
                        type="button"
                        onClick={item.toggleVisible}
                        aria-label={item.visible ? "Hide key" : "Show key"}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 dark:hover:text-slate-200 cursor-pointer"
                      >
                        {item.visible ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex items-center gap-3 flex-wrap">
                <button
                  type="button"
                  onClick={saveKeys}
                  disabled={savingKeys}
                  className="bg-[#2e42a5] dark:bg-blue-600 hover:bg-blue-800 dark:hover:bg-blue-500 text-white px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 disabled:opacity-50 cursor-pointer"
                >
                  {savingKeys ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                  {savingKeys ? t("ai.savingKeys") : t("ai.saveKeysBtn")}
                </button>
                {keysMsg && (
                  <span
                    className={`text-xs flex items-center gap-1 ${
                      keysMsg.ok ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"
                    }`}
                  >
                    {keysMsg.ok && <CheckCircle2 className="w-3.5 h-3.5" />}
                    {keysMsg.text}
                  </span>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
