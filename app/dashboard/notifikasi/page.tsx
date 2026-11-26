"use client";

import { useEffect, useState } from "react";
import { Bell, CheckCheck, Loader2, ExternalLink } from "lucide-react";
import Link from "next/link";
import { getNotifications, markAllRead } from "@/app/actions/notification";
import { useAppPrefs } from "@/components/AppPreferencesProvider";

export default function NotifikasiPage() {
  const { lang, t } = useAppPrefs();
  const locale = lang === "en" ? "en-US" : "id-ID";

  const formatNotifTitle = (title: string) => {
    if (lang !== "en") return title;
    if (title.startsWith("Terlambat: ")) return "Overdue: " + title.slice("Terlambat: ".length);
    const addedMatch = title.match(/^Kamu ditambahkan ke "(.+)"$/);
    if (addedMatch) return `You were added to "${addedMatch[1]}"`;
    return title;
  };

  const formatNotifBody = (body: string) => {
    if (lang !== "en") return body;
    const dueMatch = body.match(/^Jatuh tempo (.+?) — selesaikan atau hapus\.$/);
    if (dueMatch) return `Due ${dueMatch[1]} — complete or delete.`;
    const roleMatch = body.match(/^Peranmu:\s*(.+)\.$/);
    if (roleMatch) return `Your role: ${roleMatch[1]}.`;
    return body;
  };

  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  const muat = async () => {
    setLoading(true);
    setRows(await getNotifications());
    setLoading(false);
  };

  useEffect(() => {
    muat();
  }, []);

  return (
    <div className="p-6 max-w-3xl mx-auto space-y-4">
      <header className="flex items-center gap-3">
        <Bell className="text-planetary dark:text-blue-400" size={24} />
        <div className="flex-1">
          <h1 className="text-2xl font-semibold text-galaxy dark:text-slate-100">{t("notif.title")}</h1>
          <p className="text-sm text-galaxy/60 dark:text-slate-400">{t("notif.subtitle")}</p>
        </div>
        <button
          onClick={async () => {
            await markAllRead();
            await muat();
          }}
          className="inline-flex items-center gap-2 rounded-xl border border-planetary/30 dark:border-blue-500/40 text-planetary dark:text-blue-400 hover:bg-planetary/5 dark:hover:bg-blue-950/40 px-3 py-2 text-xs font-semibold transition-colors cursor-pointer"
        >
          <CheckCheck size={14} /> {t("notif.markAllRead")}
        </button>
      </header>

      {loading && (
        <p className="text-sm text-galaxy/55 dark:text-slate-400 flex items-center gap-2">
          <Loader2 size={14} className="animate-spin" /> {t("common.loading")}
        </p>
      )}
      {!loading && rows.length === 0 && (
        <p className="text-sm text-galaxy/55 dark:text-slate-400">{t("notif.empty")}</p>
      )}

      <div className="space-y-2">
        {rows.map((n) => (
          <div
            key={n.id}
            className={`rounded-2xl border p-4 ${
              n.read
                ? "border-planetary/10 dark:border-slate-800 bg-white dark:bg-[#111827]"
                : "border-planetary/30 dark:border-blue-500/40 bg-planetary/5 dark:bg-blue-950/30"
            }`}
          >
            <div className="flex items-start gap-3">
              <span
                className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${
                  n.read ? "bg-galaxy/20 dark:bg-slate-600" : "bg-planetary dark:bg-blue-400"
                }`}
              />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-galaxy dark:text-slate-100">{formatNotifTitle(String(n.title || ""))}</p>
                {n.body && <p className="text-xs text-galaxy/65 dark:text-slate-300 mt-0.5">{formatNotifBody(String(n.body))}</p>}
                <p className="text-[10px] text-galaxy/45 dark:text-slate-400 mt-1">
                  {new Date(n.createdAt).toLocaleString(locale, {
                    day: "numeric",
                    month: "short",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </p>
              </div>
              {n.link && (
                <Link
                  href={n.link}
                  className="text-planetary dark:text-blue-400 text-xs font-bold flex items-center gap-1 shrink-0 hover:underline"
                >
                  {t("notif.open")} <ExternalLink size={12} />
                </Link>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
