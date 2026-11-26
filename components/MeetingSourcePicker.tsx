"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  AppWindow,
  Headphones,
  Loader2,
  Monitor,
  RefreshCw,
  Search,
  Sparkles,
  Volume2,
  X,
} from "lucide-react";
import { type MeetingSourceInfo, useAppPrefs } from "@/components/AppPreferencesProvider";

export type MeetingSourceItem = MeetingSourceInfo;

export type MeetingSourceSelection = {
  id: string;
  name: string;
  kind: "window" | "screen" | "browser";
};

interface MeetingSourcePickerProps {
  open: boolean;
  onClose: () => void;
  onSelect: (source: MeetingSourceSelection) => void;
}

const MEETING_KEYWORDS = [
  "zoom",
  "google meet",
  "meet.google",
  "meet -",
  "microsoft teams",
  "ms teams",
  "teams",
  "discord",
  "webex",
  "slack",
];

const BROWSER_KEYWORDS = [
  "google chrome",
  "chrome",
  "microsoft edge",
  "edge",
  "firefox",
  "brave",
  "arc",
  "opera",
];

function getLockinApp() {
  if (typeof window === "undefined") return undefined;
  return window.lockinApp;
}

function getSourcePriority(src: MeetingSourceItem): { score: number; isRecommended: boolean } {
  const lower = src.name.toLowerCase();
  if (src.kind === "window") {
    if (MEETING_KEYWORDS.some((kw) => lower.includes(kw))) {
      return { score: 0, isRecommended: true };
    }
    if (BROWSER_KEYWORDS.some((kw) => lower.includes(kw))) {
      return { score: 1, isRecommended: true };
    }
    return { score: 2, isRecommended: false };
  }
  return { score: 3, isRecommended: false };
}

function MeetingSourcePickerModal({
  onClose,
  onSelect,
}: Omit<MeetingSourcePickerProps, "open">) {
  const { lang, t } = useAppPrefs();

  const isElectronPicker = Boolean(getLockinApp()?.getMeetingSources);
  const [sources, setSources] = useState<MeetingSourceItem[]>([]);
  const [loading, setLoading] = useState(isElectronPicker);
  const [selectingId, setSelectingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [filterKind, setFilterKind] = useState<"all" | "window" | "screen">("all");

  const tr = useCallback(
    (key: string, idText: string, enText: string) =>
      t(key, lang === "en" ? enText : idText),
    [lang, t]
  );

  const loadSources = useCallback(async () => {
    const bridge = getLockinApp();
    if (!bridge?.getMeetingSources) return;

    setLoading(true);
    setError(null);
    try {
      const list = await bridge.getMeetingSources();
      setSources(Array.isArray(list) ? list : []);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(
        tr(
          "meetingPicker.loadError",
          "Gagal memuat daftar jendela dan layar: ",
          "Failed to load windows and screens: "
        ) + msg
      );
    } finally {
      setLoading(false);
    }
  }, [tr]);

  useEffect(() => {
    let active = true;
    const bridge = getLockinApp();
    if (!bridge?.getMeetingSources) return;

    bridge
      .getMeetingSources()
      .then((list) => {
        if (!active) return;
        setSources(Array.isArray(list) ? list : []);
      })
      .catch((err: unknown) => {
        if (!active) return;
        const msg = err instanceof Error ? err.message : String(err);
        setError(
          tr(
            "meetingPicker.loadError",
            "Gagal memuat daftar jendela dan layar: ",
            "Failed to load windows and screens: "
          ) + msg
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [tr]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !selectingId) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, selectingId]);

  const sortedAndFiltered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sources
      .map((src, index) => ({
        src,
        index,
        ...getSourcePriority(src),
      }))
      .filter(({ src }) => {
        if (filterKind !== "all" && src.kind !== filterKind) return false;
        if (q && !src.name.toLowerCase().includes(q)) return false;
        return true;
      })
      .sort((a, b) => (a.score !== b.score ? a.score - b.score : a.index - b.index));
  }, [sources, filterKind, search]);

  const counts = useMemo(() => {
    let win = 0;
    let scr = 0;
    for (const s of sources) {
      if (s.kind === "screen") scr++;
      else win++;
    }
    return { all: sources.length, window: win, screen: scr };
  }, [sources]);

  const handlePickElectronSource = async (src: MeetingSourceItem) => {
    if (selectingId) return;
    setSelectingId(src.id);
    setError(null);
    try {
      const bridge = getLockinApp();
      if (bridge?.selectMeetingSource) {
        const res = await bridge.selectMeetingSource(src.id);
        if (res && res.ok === false) {
          throw new Error(
            tr(
              "meetingPicker.selectFailed",
              "Sumber rekaman tidak dapat dipilih.",
              "Could not select recording source."
            )
          );
        }
      }
      onSelect({ id: src.id, name: src.name, kind: src.kind });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      setSelectingId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 dark:bg-black/70 backdrop-blur-sm p-4"
      onClick={() => {
        if (!selectingId) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="meeting-source-picker-title"
    >
      <div
        className="w-full max-w-3xl max-h-[85vh] flex flex-col rounded-2xl bg-white dark:bg-slate-900 text-gray-800 dark:text-slate-100 border border-gray-200 dark:border-slate-700 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-gray-200 dark:border-slate-700 bg-gray-50/70 dark:bg-slate-800/60">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-blue-100 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
              <Headphones className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2
                id="meeting-source-picker-title"
                className="text-base font-bold text-gray-900 dark:text-slate-100 truncate"
              >
                {tr(
                  "meeting.pickerTitle",
                  "Pilih Tab / Jendela Rapat",
                  "Pick Meeting Tab / Window"
                )}
              </h2>
              <p className="text-xs text-gray-500 dark:text-slate-400 truncate">
                {tr(
                  "meeting.pickerSub",
                  "Pilih jendela rapat (Zoom, Meet, Teams, Browser) yang ingin direkam audionya.",
                  "Select the meeting window (Zoom, Meet, Teams, Browser) whose audio you want to capture."
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={!!selectingId}
            aria-label={tr("common.close", "Tutup", "Close")}
            className="p-2 rounded-xl text-gray-400 dark:text-slate-400 hover:text-gray-700 dark:hover:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-800 transition-colors disabled:opacity-50"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        {isElectronPicker ? (
          <>
            {/* Search + Filters + Refresh */}
            <div className="px-5 py-3 border-b border-gray-100 dark:border-slate-800 flex flex-col sm:flex-row gap-2.5 items-stretch sm:items-center justify-between bg-white dark:bg-slate-900">
              <div className="relative flex-1">
                <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 dark:text-slate-500" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={tr(
                    "meeting.searchSources",
                    "Cari jendela atau layar...",
                    "Search windows or screens..."
                  )}
                  className="w-full pl-9 pr-3 py-2 text-xs rounded-xl bg-gray-50 dark:bg-slate-800 border border-gray-200 dark:border-slate-700 text-gray-800 dark:text-slate-100 placeholder-gray-400 dark:placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  onClick={() => setFilterKind("all")}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    filterKind === "all"
                      ? "bg-blue-600 text-white"
                      : "bg-gray-100 dark:bg-slate-800 text-gray-600 dark:text-slate-300 hover:bg-gray-200 dark:hover:bg-slate-700"
                  }`}
                >
                  {tr("meetingPicker.filterAll", "Semua", "All")} ({counts.all})
                </button>
                <button
                  type="button"
                  onClick={() => setFilterKind("window")}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    filterKind === "window"
                      ? "bg-blue-600 text-white"
                      : "bg-gray-100 dark:bg-slate-800 text-gray-600 dark:text-slate-300 hover:bg-gray-200 dark:hover:bg-slate-700"
                  }`}
                >
                  {tr("meeting.windowBadge", "Jendela / Tab", "Window / Tab")} ({counts.window})
                </button>
                <button
                  type="button"
                  onClick={() => setFilterKind("screen")}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    filterKind === "screen"
                      ? "bg-blue-600 text-white"
                      : "bg-gray-100 dark:bg-slate-800 text-gray-600 dark:text-slate-300 hover:bg-gray-200 dark:hover:bg-slate-700"
                  }`}
                >
                  {tr("meeting.screenBadge", "Layar", "Screen")} ({counts.screen})
                </button>

                <button
                  type="button"
                  onClick={() => void loadSources()}
                  disabled={loading || !!selectingId}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-gray-700 dark:text-slate-200 hover:bg-gray-50 dark:hover:bg-slate-700 transition-colors disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
                  {tr("common.refresh", "Segarkan", "Refresh")}
                </button>
              </div>
            </div>

            {error && (
              <div className="mx-5 mt-3 p-3 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {/* Grid */}
            <div className="flex-1 overflow-y-auto p-5 custom-scrollbar">
              {loading && sources.length === 0 ? (
                <div className="py-16 flex flex-col items-center justify-center text-gray-500 dark:text-slate-400 gap-3">
                  <Loader2 className="w-7 h-7 animate-spin text-blue-600 dark:text-blue-400" />
                  <p className="text-sm font-medium">
                    {tr(
                      "meetingPicker.loading",
                      "Memindai jendela & layar aktif...",
                      "Scanning active windows & screens..."
                    )}
                  </p>
                </div>
              ) : sortedAndFiltered.length === 0 ? (
                <div className="py-16 flex flex-col items-center justify-center text-center text-gray-500 dark:text-slate-400 gap-2">
                  <Monitor className="w-8 h-8 opacity-50" />
                  <p className="text-sm font-semibold text-gray-700 dark:text-slate-200">
                    {tr(
                      "meetingPicker.empty",
                      "Tidak ada sumber yang cocok",
                      "No matching sources found"
                    )}
                  </p>
                  <p className="text-xs max-w-sm">
                    {tr(
                      "meetingPicker.emptyHint",
                      "Coba ubah kata kunci pencarian atau tekan Segarkan setelah membuka jendela rapat Anda.",
                      "Try adjusting your search filter or press Refresh after opening your meeting window."
                    )}
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                  {sortedAndFiltered.map(({ src, isRecommended }) => {
                    const isSelecting = selectingId === src.id;
                    return (
                      <button
                        key={src.id}
                        type="button"
                        disabled={!!selectingId}
                        onClick={() => void handlePickElectronSource(src)}
                        className="group text-left rounded-2xl border border-gray-200 dark:border-slate-700 bg-gray-50/70 dark:bg-slate-800/70 hover:border-blue-500 dark:hover:border-blue-400 hover:bg-blue-50/40 dark:hover:bg-slate-800 transition-all overflow-hidden flex flex-col focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
                      >
                        <div className="relative aspect-video w-full bg-slate-900/10 dark:bg-slate-950 overflow-hidden">
                          {src.thumbnail ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={src.thumbnail}
                              alt={src.name}
                              className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-200"
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-gray-400 dark:text-slate-600">
                              {src.kind === "screen" ? (
                                <Monitor className="w-8 h-8" />
                              ) : (
                                <AppWindow className="w-8 h-8" />
                              )}
                            </div>
                          )}

                          {/* Kind badge */}
                          <span
                            className={`absolute top-2 left-2 px-2 py-0.5 rounded-md text-[10px] font-bold backdrop-blur-md shadow-sm ${
                              src.kind === "screen"
                                ? "bg-indigo-900/80 text-indigo-100"
                                : "bg-slate-900/80 text-slate-100"
                            }`}
                          >
                            {src.kind === "screen"
                              ? tr("meeting.screenBadge", "Layar", "Screen")
                              : tr("meeting.windowBadge", "Jendela / Tab", "Window / Tab")}
                          </span>

                          {/* Recommended badge */}
                          {isRecommended && (
                            <span className="absolute top-2 right-2 px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-600/90 text-white backdrop-blur-md shadow-sm inline-flex items-center gap-1">
                              <Sparkles className="w-2.5 h-2.5" />
                              {tr("meetingPicker.recommended", "Rapat/Browser", "Meeting/Browser")}
                            </span>
                          )}

                          {isSelecting && (
                            <div className="absolute inset-0 bg-blue-950/60 backdrop-blur-[1px] flex items-center justify-center text-white">
                              <Loader2 className="w-6 h-6 animate-spin" />
                            </div>
                          )}
                        </div>

                        <div className="p-3 flex items-center gap-2.5">
                          {src.icon ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={src.icon}
                              alt=""
                              className="w-5 h-5 rounded object-contain shrink-0"
                            />
                          ) : src.kind === "screen" ? (
                            <Monitor className="w-4 h-4 text-indigo-500 dark:text-indigo-400 shrink-0" />
                          ) : (
                            <AppWindow className="w-4 h-4 text-blue-500 dark:text-blue-400 shrink-0" />
                          )}
                          <span className="text-xs font-semibold text-gray-800 dark:text-slate-100 line-clamp-2 leading-snug">
                            {src.name}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        ) : (
          /* Web Browser fallback explanation */
          <div className="p-6 space-y-5">
            <div className="rounded-2xl border border-blue-200 dark:border-blue-900/70 bg-blue-50/70 dark:bg-blue-950/30 p-5 space-y-3">
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0 mt-0.5">
                  <Volume2 className="w-5 h-5" />
                </div>
                <div className="space-y-1.5">
                  <h3 className="text-sm font-bold text-gray-900 dark:text-slate-100">
                    {tr(
                      "meetingPicker.browserTitle",
                      "Dialog Bagikan Tab / Jendela Browser",
                      "Browser Native Tab / Window Picker"
                    )}
                  </h3>
                  <p className="text-xs text-gray-600 dark:text-slate-300 leading-relaxed">
                    {tr(
                      "meeting.browserHint",
                      "Dialog Berbagi Tab/Jendela bawaan browser akan terbuka setelah Anda menekan Lanjutkan.",
                      "Your browser's native Share Tab/Window dialog will appear after clicking Continue."
                    )}
                  </p>
                </div>
              </div>

              <div className="rounded-xl bg-white dark:bg-slate-900 border border-blue-100 dark:border-slate-700 px-3.5 py-2.5 text-xs text-gray-700 dark:text-slate-300">
                <span className="font-bold text-blue-700 dark:text-blue-400">
                  {tr("meetingPicker.tipLabel", "Tips penting:", "Important tip:")}
                </span>{" "}
                {tr(
                  "meetingPicker.browserTip",
                  "Pastikan opsi \"Bagikan audio tab\" / \"Share audio\" dicentang agar suara peserta rapat ikut terekam bersama mikrofon Anda.",
                  "Make sure \"Share tab audio\" / \"Share system audio\" is checked so participant audio is recorded alongside your microphone."
                )}
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl text-xs font-semibold border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-gray-700 dark:text-slate-200 hover:bg-gray-50 dark:hover:bg-slate-700 transition-colors"
              >
                {tr("common.cancel", "Batal", "Cancel")}
              </button>
              <button
                type="button"
                onClick={() =>
                  onSelect({
                    id: "browser",
                    name: lang === "en" ? "Browser Tab" : "Tab Browser",
                    kind: "browser",
                  })
                }
                className="px-4 py-2 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white shadow-sm transition-colors"
              >
                {tr("common.continue", "Lanjutkan", "Continue")}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default function MeetingSourcePicker({
  open,
  onClose,
  onSelect,
}: MeetingSourcePickerProps) {
  if (!open) return null;
  return <MeetingSourcePickerModal onClose={onClose} onSelect={onSelect} />;
}
