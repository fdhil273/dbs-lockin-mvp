"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { type Lang, translate } from "@/lib/i18n";

const useIsomorphicLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

export type { Lang };
export type ThemePref = "system" | "light" | "dark";

export interface MeetingSourceInfo {
  id: string;
  name: string;
  kind: "window" | "screen";
  thumbnail: string;
  icon: string;
}

export interface SharedPrefsData {
  lang?: Lang;
  theme?: ThemePref;
  pillAktif?: boolean;
}

declare global {
  interface Window {
    lockinApp?: {
      isElectron?: boolean;
      getMeetingSources?: () => Promise<MeetingSourceInfo[]>;
      selectMeetingSource?: (sourceId: string) => Promise<{ ok: boolean }>;
      launchIsland?: () => Promise<{ ok?: boolean; running?: boolean } | void>;
      getIslandStatus?: () => Promise<{ running: boolean }>;
      setIslandEnabled?: (enabled: boolean) => Promise<{ ok: boolean; running: boolean }>;
      clearLocalData?: () => Promise<{ ok: boolean }>;
      saveRuntimeKeys?: (keys: {
        geminiApiKey?: string | null;
        deepgramApiKey?: string | null;
        clearGemini?: boolean;
        clearDeepgram?: boolean;
      }) => Promise<{ ok: boolean; hasGemini: boolean; hasDeepgram: boolean }>;
      getRuntimeKeysStatus?: () => Promise<{ hasGemini: boolean; hasDeepgram: boolean }>;
      getSharedPrefs?: () => Promise<{ lang: Lang; theme: ThemePref; pillAktif?: boolean }>;
      setSharedPrefs?: (patch: SharedPrefsData) => Promise<unknown>;
      onSharedPrefs?: (cb: (prefs: SharedPrefsData) => void) => (() => void) | void;
    };
  }
}

export interface AppPrefsContextValue {
  lang: Lang;
  setLang: (l: Lang) => void;
  theme: ThemePref;
  resolvedTheme: "light" | "dark";
  systemTheme: "light" | "dark";
  setTheme: (t: ThemePref) => void;
  t: (key: string, fallback?: string) => string;
}

const AppPrefsContext = createContext<AppPrefsContextValue | null>(null);

const LANG_STORAGE_KEY = "lockin-lang";
const THEME_STORAGE_KEY = "color-scheme";

function readMetaTheme(): ThemePref | null {
  if (typeof document === "undefined") return null;
  const domTheme = parseTheme(document.documentElement.getAttribute("data-theme"));
  if (domTheme) return domTheme;
  const meta = document.querySelector('meta[name="color-scheme"]');
  const content = meta?.getAttribute("content");
  if (content === "light" || content === "dark") return content;
  if (content === "light dark") return "system";
  return null;
}

function writeMetaAndStorageTheme(nextTheme: ThemePref, writeStorage = true) {
  if (typeof document !== "undefined") {
    document.documentElement.setAttribute("data-theme", nextTheme);
    const metas = Array.from(document.querySelectorAll('meta[name="color-scheme"]'));
    let meta = metas[0];
    if (!meta) {
      meta = document.createElement("meta");
      meta.setAttribute("name", "color-scheme");
      document.head.appendChild(meta);
    }
    for (let i = 1; i < metas.length; i++) {
      metas[i].remove();
    }
    meta.setAttribute("content", nextTheme === "system" ? "light dark" : nextTheme);
  }
  if (writeStorage && typeof window !== "undefined") {
    try {
      if (nextTheme === "system") {
        window.localStorage.removeItem(THEME_STORAGE_KEY);
      } else {
        window.localStorage.setItem(THEME_STORAGE_KEY, nextTheme);
      }
    } catch {
      // Ignore storage quota/access errors
    }
  }
}

function writeLangToDomAndStorage(nextLang: Lang, writeStorage = true) {
  if (typeof document !== "undefined") {
    document.documentElement.lang = nextLang;
    document.title =
      nextLang === "en"
        ? "LockIn — Turn Meeting Notes Into a Priority Matrix"
        : "LockIn — Ubah Catatan Rapat Jadi Matriks Prioritas";
  }
  if (writeStorage && typeof window !== "undefined") {
    try {
      window.localStorage.setItem(LANG_STORAGE_KEY, nextLang);
    } catch {
      // Ignore storage errors
    }
  }
}

function parseLang(v: unknown): Lang | null {
  return v === "id" || v === "en" ? v : null;
}

function parseTheme(v: unknown): ThemePref | null {
  return v === "system" || v === "light" || v === "dark" ? v : null;
}

export function AppPreferencesProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
  const [lang, setLangState] = useState<Lang>("en");
  const [theme, setThemeState] = useState<ThemePref>("system");
  const [systemTheme, setSystemTheme] = useState<"light" | "dark">("light");
  const themeRef = useRef<ThemePref>("system");
  const langRef = useRef<Lang>("en");

  const applyThemeLocal = useCallback((nextTheme: ThemePref, writeStorage: boolean) => {
    themeRef.current = nextTheme;
    setThemeState(nextTheme);
    writeMetaAndStorageTheme(nextTheme, writeStorage);
  }, []);

  const applyLangLocal = useCallback((nextLang: Lang, writeStorage: boolean) => {
    langRef.current = nextLang;
    setLangState(nextLang);
    writeLangToDomAndStorage(nextLang, writeStorage);
  }, []);

  useIsomorphicLayoutEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    setSystemTheme(mq.matches ? "dark" : "light");

    let initialLocalTheme: ThemePref | null = null;
    try {
      const storedTheme = parseTheme(window.localStorage.getItem(THEME_STORAGE_KEY));
      if (storedTheme === "light" || storedTheme === "dark") {
        initialLocalTheme = storedTheme;
        applyThemeLocal(storedTheme, false);
      } else {
        const fromDom = readMetaTheme();
        applyThemeLocal(fromDom ?? "system", false);
      }

      const storedLang = parseLang(window.localStorage.getItem(LANG_STORAGE_KEY));
      const docLang = parseLang(document.documentElement.lang);
      const initialLang = storedLang ?? docLang ?? "en";
      applyLangLocal(initialLang, false);
    } catch {
      // Ignore storage access errors
    }

    // Listen to OS dark-mode changes WITHOUT wiping stored override
    const handleMediaChange = (ev: MediaQueryListEvent) => {
      setSystemTheme(ev.matches ? "dark" : "light");
    };
    mq.addEventListener("change", handleMediaChange);

    // Cross-tab / cross-window localStorage sync
    const handleStorage = (ev: StorageEvent) => {
      if (ev.key === THEME_STORAGE_KEY || ev.key === null) {
        const next = parseTheme(window.localStorage.getItem(THEME_STORAGE_KEY));
        const resolvedPref: ThemePref = next === "light" || next === "dark" ? next : "system";
        if (resolvedPref !== themeRef.current) {
          applyThemeLocal(resolvedPref, false);
        }
      }
      if (ev.key === LANG_STORAGE_KEY || ev.key === null) {
        const nextLang = parseLang(window.localStorage.getItem(LANG_STORAGE_KEY)) ?? "en";
        if (nextLang !== langRef.current) {
          applyLangLocal(nextLang, false);
        }
      }
    };
    window.addEventListener("storage", handleStorage);

    // Sync with Electron shared-prefs.json when running inside Electron mainWindow
    let cleanupElectronListener: (() => void) | void;
    const bridge = window.lockinApp;
    if (bridge?.getSharedPrefs) {
      bridge
        .getSharedPrefs()
        .then((prefs) => {
          if (!prefs) return;
          const pLang = parseLang(prefs.lang);
          const pTheme = parseTheme(prefs.theme);

          if (pLang && pLang !== langRef.current) {
            applyLangLocal(pLang, true);
          }

          if (pTheme === "light" || pTheme === "dark") {
            if (pTheme !== themeRef.current) {
              applyThemeLocal(pTheme, true);
            }
          } else if (pTheme === "system" && initialLocalTheme) {
            // Preserve explicit localStorage theme instead of letting default shared-prefs overwrite it
            bridge.setSharedPrefs?.({ theme: initialLocalTheme })?.catch?.(() => {});
          }
        })
        .catch(() => {});
    }
    if (bridge?.onSharedPrefs) {
      cleanupElectronListener = bridge.onSharedPrefs((prefs) => {
        if (!prefs) return;
        const pLang = parseLang(prefs.lang);
        const pTheme = parseTheme(prefs.theme);
        if (pLang && pLang !== langRef.current) {
          applyLangLocal(pLang, true);
        }
        if (pTheme && pTheme !== themeRef.current) {
          applyThemeLocal(pTheme, true);
        }
      });
    }

    return () => {
      mq.removeEventListener("change", handleMediaChange);
      window.removeEventListener("storage", handleStorage);
      if (typeof cleanupElectronListener === "function") {
        cleanupElectronListener();
      }
    };
  }, [applyLangLocal, applyThemeLocal]);

  const setLang = useCallback(
    (nextLang: Lang) => {
      applyLangLocal(nextLang, true);
      try {
        window.lockinApp?.setSharedPrefs?.({ lang: nextLang })?.catch?.(() => {});
      } catch {
        // Ignore bridge error in browser
      }
    },
    [applyLangLocal]
  );

  const setTheme = useCallback(
    (nextTheme: ThemePref) => {
      applyThemeLocal(nextTheme, true);
      try {
        window.lockinApp?.setSharedPrefs?.({ theme: nextTheme })?.catch?.(() => {});
      } catch {
        // Ignore bridge error in browser
      }
    },
    [applyThemeLocal]
  );

  const resolvedTheme: "light" | "dark" = theme === "system" ? systemTheme : theme;

  const t = useCallback(
    (key: string, fallback?: string) => translate(lang, key, fallback),
    [lang]
  );

  const value = useMemo<AppPrefsContextValue>(
    () => ({
      lang,
      setLang,
      theme,
      resolvedTheme,
      systemTheme,
      setTheme,
      t,
    }),
    [lang, setLang, theme, resolvedTheme, systemTheme, setTheme, t]
  );

  return <AppPrefsContext.Provider value={value}>{children}</AppPrefsContext.Provider>;
}

export function useAppPrefs(): AppPrefsContextValue {
  const ctx = useContext(AppPrefsContext);
  if (!ctx) {
    return {
      lang: "en",
      setLang: () => {},
      theme: "system",
      resolvedTheme: "light",
      systemTheme: "light",
      setTheme: () => {},
      t: (key: string, fallback?: string) => translate("en", key, fallback),
    };
  }
  return ctx;
}
