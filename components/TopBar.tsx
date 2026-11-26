"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Bell, Moon, Sun } from "lucide-react";
import { countUnread } from "@/app/actions/notification";
import { useAppPrefs } from "@/components/AppPreferencesProvider";

// Bar atas: pengalih bahasa (ID/EN), pengalih tema 2-state (Light/Dark), dan notifikasi.
export default function TopBar() {
  const [n, setN] = useState(0);
  const { lang, setLang, resolvedTheme, setTheme, t } = useAppPrefs();

  useEffect(() => {
    countUnread().then(setN).catch(() => {});
    const timer = setInterval(() => {
      countUnread().then(setN).catch(() => {});
    }, 30000);
    return () => clearInterval(timer);
  }, []);

  const targetTheme = resolvedTheme === "dark" ? "light" : "dark";

  const handleToggleTheme = () => {
    const osTheme = window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    if (targetTheme === osTheme) {
      // Target matches current OS preference: remove override and reset <meta> to "light dark"
      setTheme("system");
    } else {
      setTheme(targetTheme);
    }
  };

  return (
    <div className="h-12 shrink-0 border-b border-gray-100 dark:border-slate-800 bg-white/80 dark:bg-[#0F172A]/85 backdrop-blur flex items-center justify-end gap-2.5 px-5">
      {/* Language Switcher (ID / EN) */}
      <div
        role="group"
        aria-label={t("topbar.langAria")}
        className="inline-flex items-center rounded-xl bg-gray-100 dark:bg-slate-800 p-0.5 border border-gray-200/70 dark:border-slate-700"
      >
        <button
          type="button"
          onClick={() => setLang("id")}
          className={`px-2 py-1 rounded-lg text-[11px] font-extrabold transition-colors cursor-pointer ${
            lang === "id"
              ? "bg-white dark:bg-slate-700 text-planetary dark:text-blue-300 shadow-xs"
              : "text-galaxy/60 dark:text-slate-400 hover:text-galaxy dark:hover:text-slate-200"
          }`}
        >
          ID
        </button>
        <button
          type="button"
          onClick={() => setLang("en")}
          className={`px-2 py-1 rounded-lg text-[11px] font-extrabold transition-colors cursor-pointer ${
            lang === "en"
              ? "bg-white dark:bg-slate-700 text-planetary dark:text-blue-300 shadow-xs"
              : "text-galaxy/60 dark:text-slate-400 hover:text-galaxy dark:hover:text-slate-200"
          }`}
        >
          EN
        </button>
      </div>

      {/* Two-state Theme Toggle (opposite of currently rendered scheme) */}
      <button
        type="button"
        onClick={handleToggleTheme}
        aria-label={targetTheme === "dark" ? t("topbar.switchToDarkAria") : t("topbar.switchToLightAria")}
        title={targetTheme === "dark" ? t("topbar.switchToDarkAria") : t("topbar.switchToLightAria")}
        className="inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-bold border border-gray-200/80 dark:border-slate-700 bg-white dark:bg-slate-800 text-galaxy/80 dark:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-700 transition-colors cursor-pointer"
      >
        {targetTheme === "dark" ? <Moon size={14} className="text-planetary dark:text-blue-400" /> : <Sun size={14} className="text-amber-500" />}
        <span>{targetTheme === "dark" ? t("topbar.switchToDark") : t("topbar.switchToLight")}</span>
      </button>

      {/* Notifications Link */}
      <Link
        href="/dashboard/notifikasi"
        className="relative inline-flex items-center gap-2 rounded-xl px-3 py-1.5 text-xs font-bold text-galaxy/75 dark:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-800 transition-colors"
      >
        <Bell size={16} />
        {t("topbar.notifications")}
        {n > 0 && (
          <span className="ml-0.5 rounded-full bg-rose-500 text-white text-[10px] px-1.5 py-0.5 leading-none">
            {n > 99 ? "99+" : n}
          </span>
        )}
      </Link>
    </div>
  );
}
