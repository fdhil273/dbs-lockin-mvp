"use client";

import { useState, useMemo, useEffect, useCallback } from "react";
import {
  Flag,
  Plus,
  X,
  Loader2,
  Link2,
  CheckCircle2,
  Trash2,
  Calendar,
  AlertCircle,
} from "lucide-react";
import {
  createProjectMilestone,
  updateProjectMilestone,
  deleteProjectMilestone,
} from "@/app/actions/project";
import { useAppPrefs } from "@/components/AppPreferencesProvider";
import {
  type PMTask,
  type PMMilestone,
  normalizeTaskWorkflow,
  getQuadrantBadgeClass,
} from "@/components/TaskDetailDrawer";

interface ProjectTimelineViewProps {
  projectId: string;
  tasks: PMTask[];
  milestones: PMMilestone[];
  canEdit?: boolean;
  onSelectTask: (task: PMTask) => void;
  onUpdated: () => Promise<void> | void;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function startOfUtcDay(dateLike: string | Date): number {
  const d = new Date(dateLike);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

function getBarColorClass(task: PMTask): string {
  const wf = normalizeTaskWorkflow(task);
  if (wf === "DONE") return "bg-emerald-500 dark:bg-emerald-600";
  switch (task.quadrant) {
    case "Q1":
      return "bg-red-500 dark:bg-red-600";
    case "Q2":
      return "bg-sky-500 dark:bg-sky-600";
    case "Q3":
      return "bg-amber-500 dark:bg-amber-600";
    default:
      return "bg-slate-500 dark:bg-slate-600";
  }
}

export default function ProjectTimelineView({
  projectId,
  tasks,
  milestones,
  canEdit = true,
  onSelectTask,
  onUpdated,
}: ProjectTimelineViewProps) {
  const { lang } = useAppPrefs();
  const tr = useCallback(
    (idText: string, enText: string) => (lang === "en" ? enText : idText),
    [lang]
  );
  const locale = lang === "en" ? "en-US" : "id-ID";

  const [isMilestoneModalOpen, setIsMilestoneModalOpen] = useState(false);
  const [msTitle, setMsTitle] = useState("");
  const [msDueDate, setMsDueDate] = useState("");
  const [msDesc, setMsDesc] = useState("");
  const [msBusy, setMsBusy] = useState(false);
  const [msError, setMsError] = useState("");

  useEffect(() => {
    if (!isMilestoneModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setIsMilestoneModalOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isMilestoneModalOpen]);

  const todayMs = useMemo(() => startOfUtcDay(new Date()), []);

  const { scheduledTasks, unscheduledTasks, rangeStartMs, totalDays, dayTicks } =
    useMemo(() => {
      const scheduled: Array<{
        task: PMTask;
        startMs: number;
        endMs: number;
      }> = [];
      const unscheduled: PMTask[] = [];

      let minMs = todayMs - 3 * DAY_MS;
      let maxMs = todayMs + 14 * DAY_MS;

      for (const task of tasks) {
        const s = task.startDate ? startOfUtcDay(task.startDate) : null;
        const d = task.dueDate ? startOfUtcDay(task.dueDate) : null;
        const e = task.endDate ? startOfUtcDay(task.endDate) : null;

        if (s === null && d === null && e === null) {
          unscheduled.push(task);
          continue;
        }

        const startVal = s ?? d ?? e!;
        const endVal = Math.max(startVal, e ?? d ?? startVal);
        scheduled.push({ task, startMs: startVal, endMs: endVal });

        if (startVal < minMs) minMs = startVal;
        if (endVal > maxMs) maxMs = endVal;
      }

      for (const m of milestones) {
        if (m.dueDate) {
          const msDate = startOfUtcDay(m.dueDate);
          if (msDate < minMs) minMs = msDate;
          if (msDate > maxMs) maxMs = msDate;
        }
      }

      const paddedStart = minMs - 2 * DAY_MS;
      const paddedEnd = maxMs + 3 * DAY_MS;
      const days = Math.max(14, Math.min(90, Math.round((paddedEnd - paddedStart) / DAY_MS) + 1));

      const ticks: number[] = [];
      for (let i = 0; i < days; i++) {
        ticks.push(paddedStart + i * DAY_MS);
      }

      scheduled.sort((a, b) => a.startMs - b.startMs);

      return {
        scheduledTasks: scheduled,
        unscheduledTasks: unscheduled,
        rangeStartMs: paddedStart,
        totalDays: days,
        dayTicks: ticks,
      };
    }, [tasks, milestones, todayMs]);

  const toPercent = (ms: number) => {
    const offsetDays = (ms - rangeStartMs) / DAY_MS;
    return Math.max(0, Math.min(100, (offsetDays / totalDays) * 100));
  };

  const todayPercent = toPercent(todayMs);
  const showTodayLine = todayMs >= rangeStartMs && todayMs <= rangeStartMs + totalDays * DAY_MS;

  const handleCreateMilestone = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!msTitle.trim()) return;
    setMsBusy(true);
    setMsError("");
    try {
      await createProjectMilestone(projectId, {
        title: msTitle.trim(),
        dueDate: msDueDate || null,
        description: msDesc.trim() || null,
      });
      setMsTitle("");
      setMsDueDate("");
      setMsDesc("");
      setIsMilestoneModalOpen(false);
      await onUpdated();
    } catch (err) {
      setMsError(
        err instanceof Error
          ? err.message
          : tr("Gagal membuat milestone.", "Failed creating milestone.")
      );
    } finally {
      setMsBusy(false);
    }
  };

  const handleToggleMilestone = async (m: PMMilestone) => {
    if (!canEdit) return;
    setMsBusy(true);
    try {
      await updateProjectMilestone(m.id, {
        status: m.status === "COMPLETED" ? "OPEN" : "COMPLETED",
      });
      await onUpdated();
    } finally {
      setMsBusy(false);
    }
  };

  const handleDeleteMilestone = async (milestoneId: string) => {
    if (!canEdit) return;
    if (!confirm(tr("Hapus milestone ini?", "Delete this milestone?"))) return;
    setMsBusy(true);
    try {
      await deleteProjectMilestone(milestoneId);
      await onUpdated();
    } finally {
      setMsBusy(false);
    }
  };

  const scheduledMilestones = milestones.filter((m) => Boolean(m.dueDate));

  return (
    <div className="space-y-5">
      {/* Header & Milestone Action */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-extrabold text-galaxy dark:text-slate-100 flex items-center gap-2">
            <Calendar className="w-4 h-4 text-planetary dark:text-blue-400" />
            {tr("Linimasa & Gantt Project", "Project Timeline & Gantt")}
          </h3>
          <p className="text-xs text-galaxy/55 dark:text-slate-400">
            {tr(
              "Pantau jadwal tugas, tenggat milestone, dan ketergantungan lintas tanggal.",
              "Track task schedules, milestone targets, and dependencies across dates."
            )}
          </p>
        </div>

        {canEdit && (
          <button
            type="button"
            onClick={() => {
              setMsError("");
              setIsMilestoneModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold shadow-xs transition-colors cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            {tr("Tambah Milestone", "New Milestone")}
          </button>
        )}
      </div>

      {/* Milestone Summary Chips */}
      {milestones.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {milestones.map((m) => {
            const done = m.status === "COMPLETED";
            return (
              <div
                key={m.id}
                className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs font-bold ${
                  done
                    ? "bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300"
                    : "bg-purple-50 dark:bg-purple-950/40 border-purple-200 dark:border-purple-800 text-purple-700 dark:text-purple-300"
                }`}
              >
                <Flag className="w-3.5 h-3.5 shrink-0" />
                <span className={done ? "line-through opacity-80" : ""}>{m.title}</span>
                {m.dueDate && (
                  <span className="text-[10px] opacity-75">
                    ·{" "}
                    {new Date(m.dueDate).toLocaleDateString(locale, {
                      day: "numeric",
                      month: "short",
                    })}
                  </span>
                )}
                {canEdit && (
                  <div className="flex items-center gap-1 ml-1">
                    <button
                      type="button"
                      disabled={msBusy}
                      onClick={() => void handleToggleMilestone(m)}
                      aria-label={
                        done
                          ? tr("Tandai milestone terbuka", "Mark milestone open")
                          : tr("Tandai milestone selesai", "Mark milestone completed")
                      }
                      className="hover:scale-110 transition-transform cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={msBusy}
                      onClick={() => void handleDeleteMilestone(m.id)}
                      aria-label={tr("Hapus milestone", "Delete milestone")}
                      className="hover:text-red-500 transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Horizontal Gantt Chart */}
      <div className="rounded-2xl border border-venus/40 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <div className="min-w-[820px]">
            {/* Timeline Date Header + Milestone Markers Strip */}
            <div className="grid grid-cols-[240px_1fr] border-b border-venus/40 dark:border-slate-800 bg-[#F8F9FB] dark:bg-slate-900/70">
              <div className="px-4 py-3 text-[11px] font-extrabold uppercase tracking-wider text-galaxy/60 dark:text-slate-400 border-r border-venus/30 dark:border-slate-800">
                {tr("Tugas & Ketergantungan", "Task & Dependencies")}
              </div>
              <div className="relative py-2 px-2">
                {/* Date Ticks */}
                <div className="flex justify-between text-[10px] font-bold text-galaxy/50 dark:text-slate-400 mb-2">
                  {dayTicks
                    .filter((_, idx) => idx % Math.max(1, Math.ceil(totalDays / 8)) === 0 || idx === dayTicks.length - 1)
                    .map((ts) => (
                      <span key={ts}>
                        {new Date(ts).toLocaleDateString(locale, {
                          day: "numeric",
                          month: "short",
                        })}
                      </span>
                    ))}
                </div>

                {/* Milestone Marker Track */}
                <div className="relative h-6 rounded-lg bg-venus/20 dark:bg-slate-800/70">
                  {showTodayLine && (
                    <div
                      className="absolute top-0 bottom-0 w-0.5 bg-red-500/80 z-10"
                      style={{ left: `${todayPercent}%` }}
                      title={tr("Hari ini", "Today")}
                    />
                  )}
                  {scheduledMilestones.map((m) => {
                    const leftPct = toPercent(startOfUtcDay(m.dueDate!));
                    const isDone = m.status === "COMPLETED";
                    return (
                      <div
                        key={m.id}
                        style={{ left: `${leftPct}%` }}
                        title={`${m.title} (${new Date(m.dueDate!).toLocaleDateString(locale)})`}
                        className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 z-20 flex items-center gap-1"
                      >
                        <span
                          className={`w-3.5 h-3.5 rotate-45 rounded-[3px] border-2 border-white dark:border-slate-900 shadow-xs ${
                            isDone ? "bg-emerald-500" : "bg-purple-600"
                          }`}
                        />
                        <span className="hidden sm:inline text-[9px] font-extrabold px-1.5 py-0.5 rounded bg-purple-600/90 text-white whitespace-nowrap shadow-xs">
                          {m.title.slice(0, 18)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Scheduled Task Rows */}
            {scheduledTasks.length === 0 ? (
              <div className="py-12 text-center px-6">
                <p className="text-sm font-bold text-galaxy/50 dark:text-slate-400">
                  {tr(
                    "Belum ada tugas dengan tanggal mulai atau tenggat.",
                    "No tasks have a start or due date yet."
                  )}
                </p>
                <p className="text-xs text-galaxy/40 dark:text-slate-500 mt-1">
                  {tr(
                    "Klik tugas di bawah untuk menambahkan tanggal agar muncul pada Gantt.",
                    "Click a task below to assign dates and plot it on the Gantt chart."
                  )}
                </p>
              </div>
            ) : (
              <div className="divide-y divide-venus/30 dark:divide-slate-800">
                {scheduledTasks.map(({ task, startMs, endMs }) => {
                  const leftPct = toPercent(startMs);
                  const spanDays = Math.max(1, Math.round((endMs - startMs) / DAY_MS) + 1);
                  const widthPct = Math.max(3, Math.min(100 - leftPct, (spanDays / totalDays) * 100));
                  const blockedByCount = task.blockedBy?.length ?? 0;
                  const blockingCount = task.blocking?.length ?? 0;

                  return (
                    <div
                      key={task.id}
                      onClick={() => onSelectTask(task)}
                      className="grid grid-cols-[240px_1fr] hover:bg-[#F8F9FB] dark:hover:bg-slate-800/50 transition-colors cursor-pointer"
                    >
                      {/* Left Label */}
                      <div className="px-4 py-3 border-r border-venus/30 dark:border-slate-800 min-w-0">
                        <div className="flex items-center gap-1.5 mb-1">
                          <span
                            className={`text-[9px] font-extrabold px-1.5 py-0.5 rounded ${getQuadrantBadgeClass(task.quadrant)}`}
                          >
                            {task.quadrant}
                          </span>
                          <p className="text-xs font-bold text-galaxy dark:text-slate-100 truncate">
                            {task.title}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {blockedByCount > 0 && (
                            <span className="inline-flex items-center gap-0.5 text-[10px] font-bold px-1.5 py-0.5 rounded bg-red-100 dark:bg-red-950/60 text-red-700 dark:text-red-300">
                              <Link2 className="w-2.5 h-2.5" />
                              {tr("Diblokir:", "Blocked:")} {blockedByCount}
                            </span>
                          )}
                          {blockingCount > 0 && (
                            <span className="inline-flex items-center gap-0.5 text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300">
                              <Link2 className="w-2.5 h-2.5" />
                              {tr("Memblokir:", "Blocks:")} {blockingCount}
                            </span>
                          )}
                          {task.assignee?.name && (
                            <span className="text-[10px] font-semibold text-galaxy/50 dark:text-slate-400 truncate">
                              {task.assignee.name}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Right Gantt Track */}
                      <div className="relative py-3 px-2 flex items-center">
                        {showTodayLine && (
                          <div
                            className="absolute top-0 bottom-0 w-0.5 bg-red-500/40 pointer-events-none"
                            style={{ left: `${todayPercent}%` }}
                          />
                        )}
                        <div
                          style={{
                            left: `${leftPct}%`,
                            width: `${widthPct}%`,
                          }}
                          className={`absolute h-7 rounded-lg px-2 flex items-center text-[10px] font-extrabold text-white shadow-xs truncate ${getBarColorClass(task)}`}
                          title={`${task.title} · ${new Date(startMs).toLocaleDateString(locale)} - ${new Date(endMs).toLocaleDateString(locale)}`}
                        >
                          <span className="truncate">{task.title}</span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Unscheduled Tasks */}
      {unscheduledTasks.length > 0 && (
        <div className="rounded-2xl border border-venus/40 dark:border-slate-800 bg-white dark:bg-[#111827] p-4">
          <p className="text-xs font-extrabold uppercase tracking-wider text-galaxy/55 dark:text-slate-400 mb-3">
            {tr("Tugas Tanpa Tanggal", "Unscheduled Tasks")} ({unscheduledTasks.length})
          </p>
          <div className="flex flex-wrap gap-2">
            {unscheduledTasks.map((task) => (
              <button
                key={task.id}
                type="button"
                onClick={() => onSelectTask(task)}
                className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border border-venus/50 dark:border-slate-700 bg-[#F8F9FB] dark:bg-slate-800/70 hover:border-planetary dark:hover:border-blue-500 text-xs font-bold text-galaxy dark:text-slate-100 transition-colors cursor-pointer"
              >
                <span
                  className={`text-[9px] font-extrabold px-1.5 py-0.5 rounded ${getQuadrantBadgeClass(task.quadrant)}`}
                >
                  {task.quadrant}
                </span>
                <span>{task.title}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Create Milestone Modal */}
      {isMilestoneModalOpen && (
        <div
          className="fixed inset-0 z-[115] bg-galaxy/50 dark:bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setIsMilestoneModalOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label={tr("Buat Milestone Baru", "Create New Milestone")}
        >
          <div
            className="w-full max-w-md rounded-3xl bg-white dark:bg-[#111827] border border-venus/40 dark:border-slate-800 shadow-2xl p-6 relative"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setIsMilestoneModalOpen(false)}
              aria-label={tr("Tutup modal milestone", "Close milestone modal")}
              className="absolute top-4 right-4 text-galaxy/40 dark:text-slate-400 hover:text-red-500 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
            <h3 className="text-lg font-extrabold text-galaxy dark:text-slate-100 mb-1 flex items-center gap-2">
              <Flag className="w-5 h-5 text-purple-600 dark:text-purple-400" />
              {tr("Milestone Baru", "New Milestone")}
            </h3>
            <p className="text-xs text-galaxy/55 dark:text-slate-400 mb-4">
              {tr(
                "Tandai target pencapaian penting di linimasa project.",
                "Mark key delivery targets along your project timeline."
              )}
            </p>

            {msError && (
              <div className="mb-3 flex items-center gap-2 text-xs font-bold text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 px-3 py-2 rounded-xl">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{msError}</span>
              </div>
            )}

            <form onSubmit={handleCreateMilestone} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-galaxy/75 dark:text-slate-300 mb-1">
                  {tr("Judul Milestone", "Milestone Title")}
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  value={msTitle}
                  onChange={(e) => setMsTitle(e.target.value)}
                  placeholder={tr("Contoh: Rilis Beta v1.0", "e.g. Beta Release v1.0")}
                  className="w-full rounded-xl border border-venus/50 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2.5 text-sm text-galaxy dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-purple-500/40"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-galaxy/75 dark:text-slate-300 mb-1">
                  {tr("Target Tanggal", "Target Date")}
                </label>
                <input
                  type="date"
                  value={msDueDate}
                  onChange={(e) => setMsDueDate(e.target.value)}
                  className="w-full rounded-xl border border-venus/50 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2.5 text-sm text-galaxy dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-purple-500/40"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-galaxy/75 dark:text-slate-300 mb-1">
                  {tr("Deskripsi (Opsional)", "Description (Optional)")}
                </label>
                <textarea
                  rows={2}
                  value={msDesc}
                  onChange={(e) => setMsDesc(e.target.value)}
                  placeholder={tr("Kriteria penyelesaian milestone...", "Completion criteria...")}
                  className="w-full rounded-xl border border-venus/50 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2.5 text-xs text-galaxy dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-purple-500/40 resize-none"
                />
              </div>

              <button
                type="submit"
                disabled={msBusy || !msTitle.trim()}
                className="w-full py-3 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-sm font-bold transition-colors flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
              >
                {msBusy && <Loader2 className="w-4 h-4 animate-spin" />}
                {tr("Simpan Milestone", "Save Milestone")}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
