"use client";

import { useEffect, useState } from "react";
import { Sparkles, Loader2 } from "lucide-react";
import { useAppPrefs } from "@/components/AppPreferencesProvider";

// Saklar tampilkan pill/island di desktop (dibaca app Electron tiap 20 detik) + peluncuran manual.
export default function PillSetting() {
  const { lang, t } = useAppPrefs();
  const [aktif, setAktif] = useState(true);
  const [sibuk, setSibuk] = useState(true);
  const [appVer, setAppVer] = useState<string>("0.2.0");
  const [buildIso, setBuildIso] = useState<string | null>(null);
  const [hasElectron, setHasElectron] = useState(false);
  const [islandRunning, setIslandRunning] = useState<boolean | null>(null);
  const [launching, setLaunching] = useState(false);

  const refreshIslandStatus = () => {
    const bridge = window.lockinApp;
    if (!bridge?.getIslandStatus) return;
    bridge
      .getIslandStatus()
      .then((res) => setIslandRunning(!!res?.running))
      .catch(() => {});
  };

  useEffect(() => {
    fetch("/api/prefs")
      .then((r) => r.json())
      .then((j) => setAktif(j.pillAktif !== false))
      .catch(() => {})
      .finally(() => setSibuk(false));

    fetch("/api/versi")
      .then((r) => r.json())
      .then((j) => {
        if (j.version) setAppVer(j.version);
        if (j.build) setBuildIso(j.build);
      })
      .catch(() => {});

    if (window.lockinApp) {
      setHasElectron(true);
      refreshIslandStatus();
      const iv = setInterval(refreshIslandStatus, 5000);
      return () => clearInterval(iv);
    }
  }, []);

  const formattedBuild = buildIso
    ? new Date(buildIso).toLocaleString(lang === "en" ? "en-US" : "id-ID", {
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : null;

  const ubah = async () => {
    const baru = !aktif;
    setAktif(baru);
    setSibuk(true);
    await fetch("/api/prefs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pillAktif: baru }),
    }).catch(() => setAktif(!baru));
    setSibuk(false);
  };

  const handleLaunchIsland = async () => {
    if (!window.lockinApp?.launchIsland) return;
    setLaunching(true);
    try {
      await window.lockinApp.launchIsland();
      setTimeout(() => {
        refreshIslandStatus();
        setLaunching(false);
      }, 600);
    } catch {
      setLaunching(false);
    }
  };

  return (
    <div className="mt-6 bg-white dark:bg-[#182235] rounded-2xl border border-gray-100 dark:border-slate-700 shadow-sm p-6">
      <div className="flex items-start justify-between gap-6">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h3 className="text-sm font-extrabold text-gray-900 dark:text-slate-100">{t("pill.title")}</h3>
            {hasElectron && islandRunning !== null && (
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                  islandRunning
                    ? "bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800"
                    : "bg-gray-100 dark:bg-slate-800 text-gray-600 dark:text-slate-300 border border-gray-200 dark:border-slate-700"
                }`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${islandRunning ? "bg-emerald-500" : "bg-gray-400"}`} />
                {islandRunning ? t("pill.statusRunning") : t("pill.statusStopped")}
              </span>
            )}
          </div>
          <p className="text-xs text-gray-500 dark:text-slate-400 mt-1 max-w-md">{t("pill.desc")}</p>
        </div>
        <button
          onClick={ubah}
          disabled={sibuk}
          aria-pressed={aktif}
          className={`relative w-14 h-7 rounded-full transition-colors shrink-0 cursor-pointer ${
            aktif ? "bg-[#2e42a5] dark:bg-blue-600" : "bg-gray-300 dark:bg-slate-600"
          } ${sibuk ? "opacity-60" : ""}`}
        >
          <span
            className={`absolute top-1 w-5 h-5 rounded-full bg-white shadow transition-all ${
              aktif ? "left-8" : "left-1"
            }`}
          />
        </button>
      </div>

      {hasElectron && (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={handleLaunchIsland}
            disabled={launching}
            className="inline-flex items-center gap-2 rounded-xl bg-[#2e42a5] dark:bg-blue-600 text-white px-4 py-2 text-xs font-bold hover:bg-blue-800 dark:hover:bg-blue-500 transition-colors shadow-xs disabled:opacity-60 cursor-pointer"
          >
            {launching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
            {launching ? t("pill.launching") : t("pill.launchBtn")}
          </button>
        </div>
      )}

      <p className="text-[11px] text-gray-400 dark:text-slate-400 mt-3">
        {t("pill.version")}{" "}
        <b className="text-gray-600 dark:text-slate-200">
          {appVer || formattedBuild
            ? `v${appVer}${formattedBuild ? ` · ${formattedBuild}` : ""}`
            : t("pill.checking")}
        </b>
      </p>
      <p className="text-[11px] text-gray-400 dark:text-slate-400 mt-1.5">{t("pill.shortcutNote")}</p>
    </div>
  );
}
