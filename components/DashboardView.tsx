"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  Clock,
  ArrowUpRight,
  ArrowDownRight,
  Sparkles,
  Play,
  Square,
  Loader2,
} from "lucide-react";
import { useAppPrefs } from "@/components/AppPreferencesProvider";

export interface DashboardTaskItem {
  id: string;
  title: string;
  type: string | null;
  status: string;
  quadrant: string;
  dueDate: string | null;
  endDate: string | null;
  completedAt: string | null;
  updatedAt: string;
}

export interface DashboardFinanceItem {
  type: string;
  amount: number;
}

export interface DashboardAiItem {
  id: string;
  prompt: string;
  createdAt: string;
}

interface DashboardViewProps {
  userName: string | null;
  allData: DashboardTaskItem[];
  uang: DashboardFinanceItem[];
  aiHistory: DashboardAiItem[];
}

interface ActiveTimeEntry {
  id: string;
  startedAt: string;
  note?: string | null;
  task?: { id: string; title: string } | null;
  project?: { id: string; name: string } | null;
}

interface TimeEntriesResponse {
  todayFocusSec?: number;
  todayFocusSeconds?: number;
  weekFocusSec?: number;
  weekFocusSeconds?: number;
  activeTimer?: ActiveTimeEntry | null;
  activeEntry?: ActiveTimeEntry | null;
}

function toLocalDateStr(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function formatFocusDuration(totalSeconds: number, lang: "en" | "id"): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const hUnit = lang === "en" ? "h" : "j";
  const mUnit = "m";
  const sUnit = lang === "en" ? "s" : "d";
  if (hours > 0) {
    return `${hours}${hUnit} ${mins}${mUnit}`;
  }
  if (mins > 0) {
    return `${mins}${mUnit}`;
  }
  if (secs > 0) {
    return `${secs}${sUnit}`;
  }
  return `0${mUnit}`;
}

function formatClockStopwatch(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hh = String(Math.floor(safe / 3600)).padStart(2, "0");
  const mm = String(Math.floor((safe % 3600) / 60)).padStart(2, "0");
  const ss = String(safe % 60).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

export default function DashboardView({ userName, allData, uang, aiHistory }: DashboardViewProps) {
  const { lang, t } = useAppPrefs();
  const locale = lang === "en" ? "en-US" : "id-ID";

  const [todayFocusBaseSec, setTodayFocusBaseSec] = useState(0);
  const [weekFocusBaseSec, setWeekFocusBaseSec] = useState(0);
  const [activeEntry, setActiveEntry] = useState<ActiveTimeEntry | null>(null);
  const [focusFetchedAtMs, setFocusFetchedAtMs] = useState<number>(0);
  const [tickMs, setTickMs] = useState<number>(0);
  const [focusLoading, setFocusLoading] = useState(true);
  const [timerBusy, setTimerBusy] = useState(false);
  const [timerError, setTimerError] = useState<string | null>(null);

  const loadFocusStats = useCallback(async () => {
    try {
      const res = await fetch("/api/time-entries", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as TimeEntriesResponse;
      const nowMs = Date.now();
      const todaySec =
        typeof data.todayFocusSec === "number"
          ? data.todayFocusSec
          : typeof data.todayFocusSeconds === "number"
            ? data.todayFocusSeconds
            : 0;
      const weekSec =
        typeof data.weekFocusSec === "number"
          ? data.weekFocusSec
          : typeof data.weekFocusSeconds === "number"
            ? data.weekFocusSeconds
            : 0;
      const running = data.activeTimer ?? data.activeEntry ?? null;

      setTodayFocusBaseSec(todaySec);
      setWeekFocusBaseSec(weekSec);
      setActiveEntry(running);
      setFocusFetchedAtMs(nowMs);
      setTickMs(nowMs);
      setTimerError(null);
    } catch {
      // Non-fatal on initial load
    } finally {
      setFocusLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetch("/api/time-entries", { cache: "no-store" })
      .then((res) => (res.ok ? (res.json() as Promise<TimeEntriesResponse>) : null))
      .then((data) => {
        if (!active || !data) return;
        const nowMs = Date.now();
        const todaySec =
          typeof data.todayFocusSec === "number"
            ? data.todayFocusSec
            : typeof data.todayFocusSeconds === "number"
              ? data.todayFocusSeconds
              : 0;
        const weekSec =
          typeof data.weekFocusSec === "number"
            ? data.weekFocusSec
            : typeof data.weekFocusSeconds === "number"
              ? data.weekFocusSeconds
              : 0;
        const running = data.activeTimer ?? data.activeEntry ?? null;

        setTodayFocusBaseSec(todaySec);
        setWeekFocusBaseSec(weekSec);
        setActiveEntry(running);
        setFocusFetchedAtMs(nowMs);
        setTickMs(nowMs);
        setTimerError(null);
      })
      .catch(() => {
        // Non-fatal on initial load
      })
      .finally(() => {
        if (active) setFocusLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!activeEntry) return;
    const interval = window.setInterval(() => {
      setTickMs(Date.now());
    }, 1000);
    return () => {
      window.clearInterval(interval);
    };
  }, [activeEntry]);

  const handleToggleFocusTimer = async () => {
    if (timerBusy) return;
    setTimerBusy(true);
    setTimerError(null);
    try {
      if (activeEntry) {
        const res = await fetch("/api/time-entries", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: activeEntry.id }),
        });
        if (!res.ok) {
          const err = (await res.json().catch(() => ({}))) as { error?: string };
          setTimerError(
            err.error ||
              (lang === "en" ? "Failed to stop focus timer." : "Gagal menghentikan timer fokus."),
          );
          return;
        }
      } else {
        const res = await fetch("/api/time-entries", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "start",
            note: lang === "en" ? "Focus session" : "Sesi fokus",
          }),
        });
        if (!res.ok) {
          const err = (await res.json().catch(() => ({}))) as { error?: string };
          setTimerError(
            err.error ||
              (lang === "en" ? "Failed to start focus timer." : "Gagal memulai timer fokus."),
          );
          return;
        }
      }
      await loadFocusStats();
    } catch {
      setTimerError(
        lang === "en" ? "Network error updating focus timer." : "Kesalahan jaringan saat memperbarui timer.",
      );
    } finally {
      setTimerBusy(false);
    }
  };

  const extraActiveSec =
    activeEntry && focusFetchedAtMs > 0 ? Math.max(0, Math.floor((tickMs - focusFetchedAtMs) / 1000)) : 0;
  const liveTodayFocusSec = todayFocusBaseSec + extraActiveSec;
  const liveWeekFocusSec = weekFocusBaseSec + extraActiveSec;
  const liveSessionSec = activeEntry
    ? Math.max(0, Math.floor((tickMs - Date.parse(activeEntry.startedAt)) / 1000))
    : 0;

  const tasks = allData.filter((d) => d.type === "TASK" || !d.type);
  const totalTasks = tasks.length;
  const doneTasks = tasks.filter((item) => item.status === "DONE").length;
  const activeTasks = totalTasks - doneTasks;
  const progressPercentage = totalTasks === 0 ? 0 : Math.round((doneTasks / totalTasks) * 100);

  const now = new Date();
  const todayStr = toLocalDateStr(now);

  const todayEvents = allData.filter((item) => {
    if (item.type !== "EVENT" || !item.dueDate) return false;
    return toLocalDateStr(new Date(item.dueDate)) === todayStr;
  });

  const last7Days = Array.from({ length: 7 }, (_, i) => {
    const date = new Date(now.getTime());
    date.setDate(date.getDate() - (6 - i));
    return date;
  });

  const trendData = last7Days.map((date) => {
    const targetDateStr = toLocalDateStr(date);
    const count = tasks.filter((task) => {
      if (task.status !== "DONE") return false;
      const doneStamp = task.completedAt || task.updatedAt;
      return toLocalDateStr(new Date(doneStamp)) === targetDateStr;
    }).length;

    return {
      dayName: date.toLocaleDateString(locale, { weekday: "short" }),
      count,
    };
  });

  const maxCount = Math.max(...trendData.map((d) => d.count), 1);

  const masuk = uang.filter((r) => r.type === "IN").reduce((a, r) => a + r.amount, 0);
  const keluar = uang.filter((r) => r.type === "OUT").reduce((a, r) => a + r.amount, 0);
  const rp = (n: number) => "Rp " + n.toLocaleString("id-ID");

  return (
    <div className="p-8 max-w-7xl mx-auto h-full overflow-y-auto custom-scrollbar">
      {/* HEADER */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-8 gap-4">
        <div>
          <h1 className="text-3xl font-extrabold text-galaxy dark:text-slate-100 mb-1">
            {t("dashboard.title")}
          </h1>
          <p className="text-planetary dark:text-blue-400 font-bold text-lg">
            {t("dashboard.welcome")} {userName || t("dashboard.architectFallback")} 👋
          </p>
          <Link
            href="/dashboard/keuangan"
            className="mt-3 inline-flex flex-wrap items-center gap-3 rounded-xl bg-white dark:bg-[#111827] border border-venus/30 dark:border-slate-700 px-3.5 py-2 text-[11px] shadow-sm hover:border-planetary/40 dark:hover:border-blue-400/50 transition-colors"
          >
            <span className="font-bold uppercase tracking-wider text-galaxy/45 dark:text-slate-400">
              {t("dashboard.financeBadge")}
            </span>
            <span className="font-extrabold text-galaxy dark:text-slate-100">
              {t("dashboard.balance")} {rp(masuk - keluar)}
            </span>
            <span className="text-emerald-600 dark:text-emerald-400 font-semibold">↓ {rp(masuk)}</span>
            <span className="text-rose-600 dark:text-rose-400 font-semibold">↑ {rp(keluar)}</span>
            <span className="font-bold text-planetary dark:text-blue-400">{t("dashboard.openLink")}</span>
          </Link>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* KOLOM KIRI */}
        <div className="lg:col-span-2 space-y-6">
          <div className="bg-white dark:bg-[#111827] p-6 rounded-3xl shadow-sm border border-venus/30 dark:border-slate-800">
            <p className="text-galaxy/60 dark:text-slate-400 text-sm font-semibold mb-2">
              {t("dashboard.activeTasksTitle")}
            </p>
            <h2 className="text-4xl font-extrabold text-planetary dark:text-blue-400">
              {activeTasks}{" "}
              <span className="text-lg font-bold text-galaxy/45 dark:text-slate-400">
                {t("dashboard.tasksUnit")}
              </span>
            </h2>
          </div>

          {/* Grafik Produktivitas */}
          <div className="bg-white dark:bg-[#111827] p-6 rounded-3xl shadow-sm border border-venus/30 dark:border-slate-800">
            <div className="flex justify-between items-center mb-6">
              <h3 className="font-bold text-galaxy dark:text-slate-100">
                {t("dashboard.productivityTrend")}
              </h3>
            </div>

            <div className="h-48 w-full border-b border-l border-venus/30 dark:border-slate-700 relative flex items-end justify-between px-2 gap-2 pb-2">
              {trendData.map((data, idx) => {
                const heightPercentage = (data.count / maxCount) * 100;
                return (
                  <div key={idx} className="flex flex-col items-center gap-2 w-full h-full group">
                    <div className="w-full h-full flex items-end justify-center relative">
                      <div className="opacity-0 group-hover:opacity-100 absolute -top-8 bg-galaxy dark:bg-slate-700 text-white text-[10px] py-1 px-2 rounded font-bold transition-opacity z-10 whitespace-nowrap">
                        {data.count} {t("dashboard.doneTooltip")}
                      </div>
                      <div
                        className={`w-full max-w-[40px] rounded-t-lg transition-all duration-500 ${
                          data.count > 0
                            ? "bg-planetary dark:bg-blue-500 group-hover:bg-planetary/80 dark:group-hover:bg-blue-400"
                            : "bg-venus/25 dark:bg-slate-800"
                        }`}
                        style={{ height: `${Math.max(heightPercentage, 2)}%` }}
                      />
                    </div>
                    <span className="text-[10px] font-bold text-galaxy/50 dark:text-slate-400 uppercase absolute -bottom-6">
                      {data.dayName}
                    </span>
                  </div>
                );
              })}
            </div>
            <div className="mt-8" />
          </div>

          <div className="bg-white dark:bg-[#111827] p-6 rounded-3xl shadow-sm border border-venus/30 dark:border-slate-800">
            <h3 className="font-bold text-galaxy dark:text-slate-100 mb-4">{t("dashboard.weeklySummary")}</h3>
            <div className="flex flex-col md:flex-row justify-between gap-6">
              <div className="space-y-3 flex-1">
                <div className="flex items-center gap-2 text-sm text-galaxy/75 dark:text-slate-300">
                  <CheckCircle2 className="w-5 h-5 text-emerald-500 shrink-0" />
                  <span className="font-medium">
                    {t("dashboard.completedTasks")}{" "}
                    <span className="font-bold text-galaxy dark:text-slate-100">
                      {doneTasks} / {totalTasks}
                    </span>
                  </span>
                </div>

                {/* Live Focus Time & Compact Focus Timer */}
                <div className="rounded-2xl border border-venus/35 dark:border-slate-800 bg-[#F8F9FB] dark:bg-slate-900/60 p-3.5 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-sm text-galaxy/80 dark:text-slate-200">
                      <Clock
                        className={`w-4 h-4 shrink-0 ${
                          activeEntry
                            ? "text-emerald-500 dark:text-emerald-400 animate-pulse"
                            : "text-planetary dark:text-blue-400"
                        }`}
                      />
                      <span className="font-semibold">
                        {t("dashboard.focusTime")}{" "}
                        <span className="font-extrabold text-galaxy dark:text-slate-100 tabular-nums">
                          {focusLoading ? "…" : formatFocusDuration(liveWeekFocusSec, lang)}
                        </span>
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => void handleToggleFocusTimer()}
                      disabled={timerBusy || focusLoading}
                      aria-label={
                        activeEntry
                          ? lang === "en"
                            ? "Stop focus timer"
                            : "Hentikan timer fokus"
                          : lang === "en"
                            ? "Start focus timer"
                            : "Mulai timer fokus"
                      }
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-colors cursor-pointer disabled:opacity-50 ${
                        activeEntry
                          ? "bg-rose-600 hover:bg-rose-700 dark:bg-rose-500 dark:hover:bg-rose-400 text-white shadow-xs"
                          : "bg-planetary hover:bg-galaxy dark:bg-blue-600 dark:hover:bg-blue-500 text-white shadow-xs"
                      }`}
                    >
                      {timerBusy ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : activeEntry ? (
                        <Square className="w-3 h-3 fill-current" />
                      ) : (
                        <Play className="w-3 h-3 fill-current" />
                      )}
                      <span>
                        {activeEntry
                          ? lang === "en"
                            ? "Stop Focus"
                            : "Stop Fokus"
                          : lang === "en"
                            ? "Start Focus"
                            : "Mulai Fokus"}
                      </span>
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-semibold text-galaxy/60 dark:text-slate-400">
                    <span>
                      {lang === "en" ? "Today:" : "Hari ini:"}{" "}
                      <strong className="text-galaxy dark:text-slate-200 tabular-nums">
                        {focusLoading ? "…" : formatFocusDuration(liveTodayFocusSec, lang)}
                      </strong>
                      {" · "}
                      {lang === "en" ? "This week:" : "Minggu ini:"}{" "}
                      <strong className="text-galaxy dark:text-slate-200 tabular-nums">
                        {focusLoading ? "…" : formatFocusDuration(liveWeekFocusSec, lang)}
                      </strong>
                    </span>

                    {activeEntry && (
                      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-emerald-100/90 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 font-bold tabular-nums">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-ping" />
                        {formatClockStopwatch(liveSessionSec)}
                        {activeEntry.task?.title ? ` · ${activeEntry.task.title}` : ""}
                      </span>
                    )}
                  </div>

                  {timerError && (
                    <p role="alert" className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                      {timerError}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex-1 flex flex-col justify-center">
                <div className="flex justify-between text-xs text-galaxy/50 dark:text-slate-400 font-bold mb-1">
                  <span>
                    {t("dashboard.progress")} ({progressPercentage}%)
                  </span>
                </div>
                <div className="h-2 w-full bg-venus/30 dark:bg-slate-800 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-planetary dark:bg-blue-500 rounded-full transition-all duration-1000"
                    style={{ width: `${progressPercentage}%` }}
                  />
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* KOLOM KANAN */}
        <div className="space-y-6">
          {/* Jadwal Dinamis */}
          <div className="bg-white dark:bg-[#111827] p-6 rounded-3xl shadow-sm border border-venus/30 dark:border-slate-800">
            <h3 className="font-bold text-galaxy dark:text-slate-100 mb-4">{t("dashboard.todaySchedule")}</h3>
            <div className="space-y-3">
              {todayEvents.length === 0 ? (
                <div className="bg-sky/20 dark:bg-blue-950/40 rounded-xl p-4 border border-sky/30 dark:border-blue-900/50">
                  <p className="font-bold text-galaxy dark:text-slate-100 text-sm">
                    {t("dashboard.noSchedule")}
                  </p>
                  <p className="text-xs text-galaxy/65 dark:text-slate-400 mt-1">{t("dashboard.enjoyDay")}</p>
                </div>
              ) : (
                todayEvents.map((event) => (
                  <div
                    key={event.id}
                    className="bg-sky/10 dark:bg-slate-800/70 border border-sky/20 dark:border-slate-700 p-3 rounded-xl flex flex-col"
                  >
                    <p className="text-sm font-bold text-planetary dark:text-blue-400 line-clamp-1">
                      {event.title}
                    </p>
                    <p className="text-[11px] font-semibold text-galaxy/55 dark:text-slate-400 flex items-center gap-1 mt-1">
                      <Clock className="w-3 h-3" />
                      {event.dueDate
                        ? new Date(event.dueDate).toLocaleTimeString(locale, {
                            hour: "2-digit",
                            minute: "2-digit",
                          })
                        : ""}
                    </p>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* AI History Dinamis */}
          <div className="bg-white dark:bg-[#111827] p-6 rounded-3xl shadow-sm border border-venus/30 dark:border-slate-800">
            <h3 className="font-bold text-galaxy dark:text-slate-100 mb-4">{t("dashboard.recentAi")}</h3>
            <div className="space-y-3">
              {aiHistory.length === 0 ? (
                <p className="text-sm text-galaxy/50 dark:text-slate-400 italic">
                  {t("dashboard.noAiActivity")}
                </p>
              ) : (
                aiHistory.map((chat) => (
                  <div
                    key={chat.id}
                    className="bg-[#F8F9FB] dark:bg-slate-800/70 border border-venus/40 dark:border-slate-700 p-3 rounded-xl group relative overflow-hidden"
                  >
                    <p className="text-[10px] font-bold text-planetary dark:text-blue-400 flex items-center gap-1 mb-1">
                      <Sparkles className="w-3 h-3" /> {t("dashboard.yourInput")}
                    </p>
                    <p className="text-xs font-semibold text-galaxy dark:text-slate-200 line-clamp-2">
                      {chat.prompt}
                    </p>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="bg-white dark:bg-[#111827] p-6 rounded-3xl shadow-sm border border-venus/30 dark:border-slate-800">
            <h3 className="font-bold text-galaxy dark:text-slate-100 mb-4">
              {t("dashboard.executionReport")}
            </h3>
            <div className="space-y-4">
              <div className="flex items-center gap-4">
                <div className="w-10 h-10 rounded-full bg-emerald-50 dark:bg-emerald-950/60 flex items-center justify-center text-emerald-500 dark:text-emerald-400 shrink-0">
                  <ArrowUpRight className="w-5 h-5" />
                </div>
                <div>
                  <p className="text-xs text-galaxy/55 dark:text-slate-400 font-semibold">
                    {t("dashboard.tasksCompleted")}
                  </p>
                  <p className="text-lg font-extrabold text-galaxy dark:text-slate-100">
                    {doneTasks}{" "}
                    <span className="text-xs font-normal">{t("dashboard.tasksUnitLower")}</span>
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-4">
                <div className="w-10 h-10 rounded-full bg-red-50 dark:bg-rose-950/60 flex items-center justify-center text-red-500 dark:text-rose-400 shrink-0">
                  <ArrowDownRight className="w-5 h-5" />
                </div>
                <div>
                  <p className="text-xs text-galaxy/55 dark:text-slate-400 font-semibold">
                    {t("dashboard.tasksPending")}
                  </p>
                  <p className="text-lg font-extrabold text-galaxy dark:text-slate-100">
                    {activeTasks}{" "}
                    <span className="text-xs font-normal">{t("dashboard.tasksUnitLower")}</span>
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
