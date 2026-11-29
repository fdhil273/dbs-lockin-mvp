"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import {
  X,
  CheckCircle2,
  Circle,
  Plus,
  Trash2,
  Clock,
  Play,
  Square,
  MessageSquare,
  Send,
  Link2,
  ListChecks,
  GitBranch,
  Repeat,
  Flag,
  Loader2,
  AlertCircle,
  Save,
  Calendar,
} from "lucide-react";
import {
  editTask,
  updateTaskWorkflowState,
  toggleTaskStatus,
  createSubtask,
  addChecklistItem,
  toggleChecklistItem,
  deleteChecklistItem,
  addTaskDependency,
  removeTaskDependency,
} from "@/app/actions/task";
import { getTaskComments, addTaskComment } from "@/app/actions/project";
import { useAppPrefs } from "@/components/AppPreferencesProvider";

export type WorkflowState =
  | "TODO"
  | "IN_PROGRESS"
  | "WAITING"
  | "IN_REVIEW"
  | "DONE";

export type QuadrantKey = "Q1" | "Q2" | "Q3" | "Q4";
export type RecurrenceKey = "NONE" | "DAILY" | "WEEKLY" | "MONTHLY";

export interface PMMember {
  id: string;
  name: string | null;
  email?: string | null;
  avatar?: string | null;
  role?: string;
}

export interface PMStage {
  id: string;
  name: string;
  color: string;
  order: number;
  isDone: boolean;
}

export interface PMMilestone {
  id: string;
  title: string;
  description?: string | null;
  dueDate?: string | Date | null;
  status: string;
}

export interface PMSubtask {
  id: string;
  title: string;
  status: string;
  workflowState?: string | null;
  assigneeId?: string | null;
  assignee?: { id: string; name: string | null; avatar?: string | null } | null;
}

export interface PMChecklistItem {
  id: string;
  title: string;
  done: boolean;
  order?: number;
}

export interface PMDependencyRef {
  id: string;
  blockingTaskId: string;
  blockedTaskId: string;
  blockingTask?: {
    id: string;
    title: string;
    status: string;
    workflowState?: string | null;
  };
  blockedTask?: {
    id: string;
    title: string;
    status: string;
    workflowState?: string | null;
  };
}

export interface PMTask {
  id: string;
  title: string;
  quadrant: string;
  status: string;
  workflowState?: string | null;
  type?: string | null;
  note?: string | null;
  projectId?: string | null;
  stageId?: string | null;
  milestoneId?: string | null;
  parentId?: string | null;
  assigneeId?: string | null;
  startDate?: string | Date | null;
  dueDate?: string | Date | null;
  endDate?: string | Date | null;
  recurrenceRule?: string | null;
  estimatedMinutes?: number | null;
  isLinked?: boolean;
  commentsCount?: number;
  timeEntriesTotalSec?: number;
  project?: { id?: string; name: string; color?: string | null } | null;
  assignee?: { id: string; name: string | null; avatar?: string | null } | null;
  user?: { id: string; name: string | null; avatar?: string | null } | null;
  stage?: { id: string; name: string; color: string; isDone?: boolean } | null;
  milestone?: {
    id: string;
    title: string;
    status?: string;
    dueDate?: string | Date | null;
  } | null;
  subtasks?: PMSubtask[];
  checklistItems?: PMChecklistItem[];
  blockedBy?: PMDependencyRef[];
  blocking?: PMDependencyRef[];
  _count?: {
    comments?: number;
    subtasks?: number;
    checklistItems?: number;
  };
}

interface CommentRow {
  id: string;
  body: string;
  createdAt: string | Date;
  user: {
    id: string;
    name: string | null;
    email?: string | null;
    avatar?: string | null;
  };
}

interface TimeEntryRow {
  id: string;
  taskId: string | null;
  projectId: string | null;
  startedAt: string;
  endedAt: string | null;
  durationSec: number;
  note: string | null;
}

interface TimeEntriesResponse {
  activeTimer: TimeEntryRow | null;
  activeElapsedSec: number;
  recentEntries: TimeEntryRow[];
}

export const WORKFLOW_OPTIONS: readonly WorkflowState[] = [
  "TODO",
  "IN_PROGRESS",
  "WAITING",
  "IN_REVIEW",
  "DONE",
];

export const QUADRANT_OPTIONS: readonly QuadrantKey[] = ["Q1", "Q2", "Q3", "Q4"];
export const RECURRENCE_OPTIONS: readonly RecurrenceKey[] = [
  "NONE",
  "DAILY",
  "WEEKLY",
  "MONTHLY",
];

export function normalizeTaskWorkflow(task: {
  workflowState?: string | null;
  status?: string | null;
}): WorkflowState {
  const wf = task.workflowState;
  if (
    wf === "TODO" ||
    wf === "IN_PROGRESS" ||
    wf === "WAITING" ||
    wf === "IN_REVIEW" ||
    wf === "DONE"
  ) {
    return wf;
  }
  return task.status === "DONE" ? "DONE" : "TODO";
}

export function getWorkflowLabel(
  state: string,
  lang: "id" | "en"
): string {
  const map: Record<string, { id: string; en: string }> = {
    TODO: { id: "Belum Mulai", en: "To Do" },
    IN_PROGRESS: { id: "Dikerjakan", en: "In Progress" },
    WAITING: { id: "Menunggu", en: "Waiting" },
    IN_REVIEW: { id: "Tinjauan", en: "In Review" },
    DONE: { id: "Selesai", en: "Done" },
  };
  const found = map[state] ?? map.TODO;
  return lang === "en" ? found.en : found.id;
}

export function getWorkflowBadgeClass(state: string): string {
  switch (state) {
    case "IN_PROGRESS":
      return "bg-blue-100 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300";
    case "WAITING":
      return "bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300";
    case "IN_REVIEW":
      return "bg-purple-100 text-purple-700 dark:bg-purple-950/60 dark:text-purple-300";
    case "DONE":
      return "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300";
    default:
      return "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300";
  }
}

export function getQuadrantBadgeClass(quad: string): string {
  switch (quad) {
    case "Q1":
      return "bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300 border border-red-200/70 dark:border-red-900/60";
    case "Q2":
      return "bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300 border border-sky-200/70 dark:border-sky-900/60";
    case "Q3":
      return "bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-200/70 dark:border-amber-900/60";
    default:
      return "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300 border border-slate-200/70 dark:border-slate-700";
  }
}

function toInputDate(value?: string | Date | null): string {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  const local = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return local.toISOString().split("T")[0];
}

function formatDuration(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(h)}:${pad(m)}:${pad(s)}`;
}

interface TaskDetailDrawerProps {
  task: PMTask | null;
  isOpen: boolean;
  onClose: () => void;
  onUpdated: () => Promise<void> | void;
  members?: PMMember[];
  milestones?: PMMilestone[];
  stages?: PMStage[];
  siblingTasks?: PMTask[];
  canEdit?: boolean;
}

export default function TaskDetailDrawer(props: TaskDetailDrawerProps) {
  if (!props.isOpen || !props.task) return null;
  return (
    <TaskDetailDrawerInner
      key={props.task.id}
      {...props}
      task={props.task}
    />
  );
}

function TaskDetailDrawerInner({
  task,
  onClose,
  onUpdated,
  members = [],
  milestones = [],
  stages = [],
  siblingTasks = [],
  canEdit = true,
}: Omit<TaskDetailDrawerProps, "task"> & { task: PMTask }) {
  const { lang } = useAppPrefs();
  const tr = useCallback(
    (idText: string, enText: string) => (lang === "en" ? enText : idText),
    [lang]
  );
  const locale = lang === "en" ? "en-US" : "id-ID";

  // Editable task meta (initialized directly from task prop; component is keyed by task.id)
  const [title, setTitle] = useState(task.title || "");
  const [workflowState, setWorkflowState] = useState<WorkflowState>(() =>
    normalizeTaskWorkflow(task)
  );
  const [quadrant, setQuadrant] = useState<QuadrantKey>(() =>
    task.quadrant === "Q1" ||
    task.quadrant === "Q2" ||
    task.quadrant === "Q3" ||
    task.quadrant === "Q4"
      ? task.quadrant
      : "Q2"
  );
  const [recurrenceRule, setRecurrenceRule] = useState<RecurrenceKey>(() =>
    task.recurrenceRule === "DAILY" ||
    task.recurrenceRule === "WEEKLY" ||
    task.recurrenceRule === "MONTHLY"
      ? task.recurrenceRule
      : "NONE"
  );
  const [estimatedMinutes, setEstimatedMinutes] = useState(
    String(task.estimatedMinutes ?? 0)
  );
  const [milestoneId, setMilestoneId] = useState(task.milestoneId || "");
  const [stageId, setStageId] = useState(task.stageId || "");
  const [assigneeId, setAssigneeId] = useState(task.assigneeId || "");
  const [startDate, setStartDate] = useState(() => toInputDate(task.startDate));
  const [dueDate, setDueDate] = useState(() => toInputDate(task.dueDate));
  const [note, setNote] = useState(task.note || "");
  const [savingMeta, setSavingMeta] = useState(false);
  const [metaMsg, setMetaMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // Subtasks & checklist
  const [subtaskTitle, setSubtaskTitle] = useState("");
  const [busySubtask, setBusySubtask] = useState(false);
  const [checklistTitle, setChecklistTitle] = useState("");
  const [busyChecklist, setBusyChecklist] = useState(false);

  // Dependencies
  const [depTargetId, setDepTargetId] = useState("");
  const [depDirection, setDepDirection] = useState<"blockedBy" | "blocking">("blockedBy");
  const [busyDep, setBusyDep] = useState(false);
  const [depError, setDepError] = useState("");

  // Time entries / Focus timer
  const [timeLoading, setTimeLoading] = useState(true);
  const [timeBusy, setTimeBusy] = useState(false);
  const [timeError, setTimeError] = useState("");
  const [activeTimer, setActiveTimer] = useState<TimeEntryRow | null>(null);
  const [liveSec, setLiveSec] = useState(0);
  const [timeEntries, setTimeEntries] = useState<TimeEntryRow[]>([]);
  const [manualMinutes, setManualMinutes] = useState("25");
  const [manualNote, setManualNote] = useState("");

  // Comments & @Mentions
  const [comments, setComments] = useState<CommentRow[]>([]);
  const [commentsLoading, setCommentsLoading] = useState(true);
  const [commentBody, setCommentBody] = useState("");
  const [commentBusy, setCommentBusy] = useState(false);
  const [commentError, setCommentError] = useState("");
  const commentRef = useRef<HTMLTextAreaElement | null>(null);

  // Escape key dismissal
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const taskId = task.id;

  const loadTimeEntries = useCallback(async (id: string) => {
    setTimeLoading(true);
    setTimeError("");
    try {
      const res = await fetch(`/api/time-entries?taskId=${encodeURIComponent(id)}`, {
        cache: "no-store",
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setTimeError(err.error || tr("Gagal memuat catatan waktu.", "Failed to load time logs."));
        return;
      }
      const data = (await res.json()) as TimeEntriesResponse;
      setActiveTimer(data.activeTimer);
      setLiveSec(data.activeElapsedSec || 0);
      setTimeEntries(data.recentEntries || []);
    } catch {
      setTimeError(tr("Gagal memuat catatan waktu.", "Failed to load time logs."));
    } finally {
      setTimeLoading(false);
    }
  }, [tr]);

  useEffect(() => {
    let cancelled = false;
    const fetchInitial = async () => {
      try {
        const rows = await getTaskComments(taskId);
        if (!cancelled) {
          setComments(rows as CommentRow[]);
          setCommentError("");
        }
      } catch (err) {
        if (!cancelled) {
          setCommentError(
            err instanceof Error
              ? err.message
              : tr("Gagal memuat komentar.", "Failed to load comments.")
          );
        }
      } finally {
        if (!cancelled) setCommentsLoading(false);
      }
    };

    const fetchInitialTime = async () => {
      try {
        const res = await fetch(`/api/time-entries?taskId=${encodeURIComponent(taskId)}`, {
          cache: "no-store",
        });
        if (cancelled) return;
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          setTimeError(
            err.error || tr("Gagal memuat catatan waktu.", "Failed to load time logs.")
          );
          return;
        }
        const data = (await res.json()) as TimeEntriesResponse;
        setActiveTimer(data.activeTimer);
        setLiveSec(data.activeElapsedSec || 0);
        setTimeEntries(data.recentEntries || []);
        setTimeError("");
      } catch {
        if (!cancelled) {
          setTimeError(tr("Gagal memuat catatan waktu.", "Failed to load time logs."));
        }
      } finally {
        if (!cancelled) setTimeLoading(false);
      }
    };

    void fetchInitial();
    void fetchInitialTime();
    return () => {
      cancelled = true;
    };
  }, [taskId, tr]);

  // Tick active focus timer every second
  const isTimerForThisTask = Boolean(activeTimer && activeTimer.taskId === taskId);
  useEffect(() => {
    if (!activeTimer) return;
    const startedMs = new Date(activeTimer.startedAt).getTime();
    const iv = setInterval(() => {
      setLiveSec(Math.max(0, Math.floor((Date.now() - startedMs) / 1000)));
    }, 1000);
    return () => clearInterval(iv);
  }, [activeTimer]);

  const handleWorkflowQuickChange = async (next: WorkflowState) => {
    if (!canEdit) return;
    setWorkflowState(next);
    setMetaMsg(null);
    try {
      await updateTaskWorkflowState(task.id, next, stageId || undefined);
      await onUpdated();
    } catch (err) {
      setMetaMsg({
        type: "err",
        text: err instanceof Error ? err.message : tr("Gagal mengubah status.", "Failed updating state."),
      });
    }
  };

  const handleSaveMeta = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || !title.trim()) return;
    setSavingMeta(true);
    setMetaMsg(null);
    try {
      await editTask(
        task.id,
        title.trim(),
        quadrant,
        dueDate || undefined,
        task.projectId || undefined,
        task.type || "TASK",
        task.endDate ? toInputDate(task.endDate) : undefined,
        note,
        assigneeId || undefined,
        {
          workflowState,
          stageId: stages.length > 0 ? stageId || null : undefined,
          milestoneId: milestones.length > 0 ? milestoneId || null : undefined,
          startDate: startDate || null,
          recurrenceRule,
          estimatedMinutes: Math.max(0, Math.round(Number(estimatedMinutes) || 0)),
        }
      );
      await onUpdated();
      setMetaMsg({
        type: "ok",
        text: tr("Perubahan tugas tersimpan.", "Task changes saved."),
      });
    } catch (err) {
      setMetaMsg({
        type: "err",
        text: err instanceof Error ? err.message : tr("Gagal menyimpan perubahan.", "Failed to save changes."),
      });
    } finally {
      setSavingMeta(false);
    }
  };

  const handleAddSubtask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || !subtaskTitle.trim()) return;
    setBusySubtask(true);
    try {
      await createSubtask(task.id, subtaskTitle.trim());
      setSubtaskTitle("");
      await onUpdated();
    } catch (err) {
      setMetaMsg({
        type: "err",
        text: err instanceof Error ? err.message : tr("Gagal menambah subtugas.", "Failed adding subtask."),
      });
    } finally {
      setBusySubtask(false);
    }
  };

  const handleToggleSubtask = async (sub: PMSubtask) => {
    if (!canEdit) return;
    setBusySubtask(true);
    try {
      await toggleTaskStatus(sub.id, sub.status);
      await onUpdated();
    } finally {
      setBusySubtask(false);
    }
  };

  const handleAddChecklist = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || !checklistTitle.trim()) return;
    setBusyChecklist(true);
    try {
      await addChecklistItem(task.id, checklistTitle.trim());
      setChecklistTitle("");
      await onUpdated();
    } catch (err) {
      setMetaMsg({
        type: "err",
        text: err instanceof Error ? err.message : tr("Gagal menambah checklist.", "Failed adding checklist item."),
      });
    } finally {
      setBusyChecklist(false);
    }
  };

  const handleToggleChecklist = async (itemId: string) => {
    if (!canEdit) return;
    setBusyChecklist(true);
    try {
      await toggleChecklistItem(itemId);
      await onUpdated();
    } finally {
      setBusyChecklist(false);
    }
  };

  const handleDeleteChecklist = async (itemId: string) => {
    if (!canEdit) return;
    setBusyChecklist(true);
    try {
      await deleteChecklistItem(itemId);
      await onUpdated();
    } finally {
      setBusyChecklist(false);
    }
  };

  const handleAddDependency = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || !depTargetId) return;
    setBusyDep(true);
    setDepError("");
    try {
      if (depDirection === "blockedBy") {
        await addTaskDependency(depTargetId, task.id);
      } else {
        await addTaskDependency(task.id, depTargetId);
      }
      setDepTargetId("");
      await onUpdated();
    } catch (err) {
      setDepError(
        err instanceof Error
          ? err.message
          : tr("Gagal menambah ketergantungan.", "Failed adding dependency.")
      );
    } finally {
      setBusyDep(false);
    }
  };

  const handleRemoveDependency = async (depId: string) => {
    if (!canEdit) return;
    setBusyDep(true);
    setDepError("");
    try {
      await removeTaskDependency(depId);
      await onUpdated();
    } catch (err) {
      setDepError(
        err instanceof Error
          ? err.message
          : tr("Gagal menghapus ketergantungan.", "Failed removing dependency.")
      );
    } finally {
      setBusyDep(false);
    }
  };

  const handleStartTimer = async () => {
    setTimeBusy(true);
    setTimeError("");
    try {
      const res = await fetch("/api/time-entries", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "start",
          taskId: task.id,
          projectId: task.projectId || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setTimeError(data.error || tr("Gagal memulai timer.", "Failed to start timer."));
        return;
      }
      await loadTimeEntries(task.id);
      await onUpdated();
    } finally {
      setTimeBusy(false);
    }
  };

  const handleStopTimer = async () => {
    if (!activeTimer) return;
    setTimeBusy(true);
    setTimeError("");
    try {
      const res = await fetch("/api/time-entries", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: activeTimer.id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setTimeError(data.error || tr("Gagal menghentikan timer.", "Failed to stop timer."));
        return;
      }
      await loadTimeEntries(task.id);
      await onUpdated();
    } finally {
      setTimeBusy(false);
    }
  };

  const handleLogManualMinutes = async (e: React.FormEvent) => {
    e.preventDefault();
    const mins = Math.round(Number(manualMinutes));
    if (!Number.isFinite(mins) || mins <= 0) {
      setTimeError(tr("Masukkan durasi menit yang valid.", "Enter a valid number of minutes."));
      return;
    }
    setTimeBusy(true);
    setTimeError("");
    try {
      const res = await fetch("/api/time-entries", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          taskId: task.id,
          projectId: task.projectId || undefined,
          durationSec: mins * 60,
          note: manualNote.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setTimeError(data.error || tr("Gagal mencatat waktu.", "Failed to log time."));
        return;
      }
      setManualNote("");
      await loadTimeEntries(task.id);
      await onUpdated();
    } finally {
      setTimeBusy(false);
    }
  };

  const handleDeleteTimeEntry = async (entryId: string) => {
    setTimeBusy(true);
    setTimeError("");
    try {
      const res = await fetch(`/api/time-entries?id=${encodeURIComponent(entryId)}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setTimeError(data.error || tr("Gagal menghapus catatan waktu.", "Failed deleting time entry."));
        return;
      }
      await loadTimeEntries(task.id);
      await onUpdated();
    } finally {
      setTimeBusy(false);
    }
  };

  const insertMention = (member: PMMember) => {
    const token = `@${(member.name || member.email || "member").trim()} `;
    setCommentBody((prev) => {
      const needsSpace = prev.length > 0 && !prev.endsWith(" ") && !prev.endsWith("\n");
      return `${prev}${needsSpace ? " " : ""}${token}`;
    });
    commentRef.current?.focus();
  };

  const handleSubmitComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commentBody.trim()) return;
    setCommentBusy(true);
    setCommentError("");
    try {
      const created = (await addTaskComment(task.id, commentBody.trim())) as CommentRow;
      setComments((prev) => [...prev, created]);
      setCommentBody("");
      await onUpdated();
    } catch (err) {
      setCommentError(
        err instanceof Error
          ? err.message
          : tr("Gagal mengirim komentar.", "Failed to post comment.")
      );
    } finally {
      setCommentBusy(false);
    }
  };

  const subtasks = task.subtasks || [];
  const subtasksDone = subtasks.filter(
    (s) => s.status === "DONE" || s.workflowState === "DONE"
  ).length;
  const checklist = task.checklistItems || [];
  const checklistDone = checklist.filter((c) => c.done).length;

  const blockedByList = task.blockedBy || [];
  const blockingList = task.blocking || [];
  const existingDepIds = new Set<string>([
    task.id,
    ...blockedByList.map((d) => d.blockingTaskId),
    ...blockingList.map((d) => d.blockedTaskId),
  ]);
  const availableDepTargets = siblingTasks.filter(
    (t) => !existingDepIds.has(t.id)
  );

  const totalLoggedSec = timeEntries.reduce(
    (sum, entry) => sum + (entry.endedAt ? entry.durationSec : 0),
    0
  );

  return (
    <div
      className="fixed inset-0 z-[120] flex justify-end bg-galaxy/50 dark:bg-black/70 backdrop-blur-xs"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={tr("Detail Tugas", "Task Details")}
    >
      <div
        className="relative w-full max-w-2xl h-full bg-white dark:bg-[#0f172a] border-l border-venus/40 dark:border-slate-800 shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-6 py-4 border-b border-venus/40 dark:border-slate-800 bg-[#F8F9FB] dark:bg-slate-900/90 shrink-0">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 mb-1">
              <span
                className={`text-[10px] font-extrabold px-2 py-0.5 rounded-md ${getQuadrantBadgeClass(quadrant)}`}
              >
                {quadrant}
              </span>
              <span
                className={`text-[10px] font-extrabold px-2 py-0.5 rounded-md ${getWorkflowBadgeClass(workflowState)}`}
              >
                {getWorkflowLabel(workflowState, lang)}
              </span>
              {task.project?.name && (
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-planetary/10 text-planetary dark:bg-blue-950/60 dark:text-blue-300">
                  {task.project.name}
                </span>
              )}
              {task.isLinked && (
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-indigo-100 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300">
                  {tr("Tertaut", "Linked")}
                </span>
              )}
            </div>
            <h2 className="text-lg font-extrabold text-galaxy dark:text-slate-100 truncate">
              {task.title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={tr("Tutup detail tugas", "Close task details")}
            className="p-2 rounded-xl text-galaxy/50 dark:text-slate-400 hover:bg-venus/30 dark:hover:bg-slate-800 hover:text-red-500 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6 custom-scrollbar">
          {/* 1. Core Properties Form */}
          <form
            onSubmit={handleSaveMeta}
            className="rounded-2xl border border-venus/40 dark:border-slate-800 bg-[#F8F9FB] dark:bg-slate-900/60 p-4 space-y-4"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-galaxy/60 dark:text-slate-400">
                {tr("Properti Tugas", "Task Properties")}
              </h3>
              {canEdit && (
                <button
                  type="submit"
                  disabled={savingMeta}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-planetary dark:bg-blue-600 text-white text-xs font-bold hover:bg-galaxy dark:hover:bg-blue-500 transition-colors disabled:opacity-50 cursor-pointer"
                >
                  {savingMeta ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Save className="w-3.5 h-3.5" />
                  )}
                  {tr("Simpan", "Save")}
                </button>
              )}
            </div>

            {metaMsg && (
              <div
                className={`flex items-center gap-2 text-xs font-bold px-3 py-2 rounded-xl ${
                  metaMsg.type === "ok"
                    ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
                    : "bg-red-50 text-red-600 dark:bg-red-950/50 dark:text-red-300"
                }`}
              >
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span>{metaMsg.text}</span>
              </div>
            )}

            <div>
              <label className="block text-[11px] font-bold text-galaxy/70 dark:text-slate-300 mb-1">
                {tr("Judul Tugas", "Task Title")}
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                disabled={!canEdit}
                required
                className="w-full rounded-xl border border-venus/50 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm font-semibold text-galaxy dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-planetary/40 disabled:opacity-60"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-galaxy/70 dark:text-slate-300 mb-1">
                  {tr("Status Workflow", "Workflow State")}
                </label>
                <select
                  value={workflowState}
                  onChange={(e) =>
                    void handleWorkflowQuickChange(e.target.value as WorkflowState)
                  }
                  disabled={!canEdit}
                  className="w-full rounded-xl border border-venus/50 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-bold text-galaxy dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-planetary/40 disabled:opacity-60"
                >
                  {WORKFLOW_OPTIONS.map((wf) => (
                    <option key={wf} value={wf}>
                      {getWorkflowLabel(wf, lang)}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-galaxy/70 dark:text-slate-300 mb-1">
                  {tr("Kuadran Eisenhower", "Eisenhower Quadrant")}
                </label>
                <select
                  value={quadrant}
                  onChange={(e) => setQuadrant(e.target.value as QuadrantKey)}
                  disabled={!canEdit}
                  className="w-full rounded-xl border border-venus/50 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-bold text-galaxy dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-planetary/40 disabled:opacity-60"
                >
                  <option value="Q1">Q1 — {tr("Kerjakan Segera", "Do First")}</option>
                  <option value="Q2">Q2 — {tr("Jadwalkan", "Schedule")}</option>
                  <option value="Q3">Q3 — {tr("Delegasikan", "Delegate")}</option>
                  <option value="Q4">Q4 — {tr("Eliminasi", "Eliminate")}</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-galaxy/70 dark:text-slate-300 mb-1 flex items-center gap-1">
                  <Repeat className="w-3 h-3" /> {tr("Pengulangan", "Recurrence")}
                </label>
                <select
                  value={recurrenceRule}
                  onChange={(e) => setRecurrenceRule(e.target.value as RecurrenceKey)}
                  disabled={!canEdit}
                  className="w-full rounded-xl border border-venus/50 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-bold text-galaxy dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-planetary/40 disabled:opacity-60"
                >
                  <option value="NONE">{tr("Tidak Berulang", "None")}</option>
                  <option value="DAILY">{tr("Harian (DAILY)", "Daily")}</option>
                  <option value="WEEKLY">{tr("Mingguan (WEEKLY)", "Weekly")}</option>
                  <option value="MONTHLY">{tr("Bulanan (MONTHLY)", "Monthly")}</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-galaxy/70 dark:text-slate-300 mb-1 flex items-center gap-1">
                  <Clock className="w-3 h-3" /> {tr("Estimasi (menit)", "Estimated (minutes)")}
                </label>
                <input
                  type="number"
                  min={0}
                  max={525600}
                  value={estimatedMinutes}
                  onChange={(e) => setEstimatedMinutes(e.target.value)}
                  disabled={!canEdit}
                  className="w-full rounded-xl border border-venus/50 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-bold text-galaxy dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-planetary/40 disabled:opacity-60"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-galaxy/70 dark:text-slate-300 mb-1 flex items-center gap-1">
                  <Calendar className="w-3 h-3" /> {tr("Tanggal Mulai", "Start Date")}
                </label>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  disabled={!canEdit}
                  className="w-full rounded-xl border border-venus/50 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-semibold text-galaxy dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-planetary/40 disabled:opacity-60"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-galaxy/70 dark:text-slate-300 mb-1 flex items-center gap-1">
                  <Calendar className="w-3 h-3" /> {tr("Tenggat Waktu", "Due Date")}
                </label>
                <input
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  disabled={!canEdit}
                  className="w-full rounded-xl border border-venus/50 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-semibold text-galaxy dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-planetary/40 disabled:opacity-60"
                />
              </div>

              {milestones.length > 0 && (
                <div>
                  <label className="block text-[11px] font-bold text-galaxy/70 dark:text-slate-300 mb-1 flex items-center gap-1">
                    <Flag className="w-3 h-3" /> {tr("Milestone", "Milestone")}
                  </label>
                  <select
                    value={milestoneId}
                    onChange={(e) => setMilestoneId(e.target.value)}
                    disabled={!canEdit}
                    className="w-full rounded-xl border border-venus/50 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-bold text-galaxy dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-planetary/40 disabled:opacity-60"
                  >
                    <option value="">{tr("-- Tanpa Milestone --", "-- No Milestone --")}</option>
                    {milestones.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.title}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {stages.length > 0 && (
                <div>
                  <label className="block text-[11px] font-bold text-galaxy/70 dark:text-slate-300 mb-1">
                    {tr("Tahap Kustom", "Custom Stage")}
                  </label>
                  <select
                    value={stageId}
                    onChange={(e) => setStageId(e.target.value)}
                    disabled={!canEdit}
                    className="w-full rounded-xl border border-venus/50 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-bold text-galaxy dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-planetary/40 disabled:opacity-60"
                  >
                    <option value="">{tr("-- Tanpa Tahap --", "-- No Stage --")}</option>
                    {stages.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {members.length > 0 && task.projectId && (
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-bold text-galaxy/70 dark:text-slate-300 mb-1">
                    {tr("Penanggung Jawab", "Assignee")}
                  </label>
                  <select
                    value={assigneeId}
                    onChange={(e) => setAssigneeId(e.target.value)}
                    disabled={!canEdit}
                    className="w-full rounded-xl border border-venus/50 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-bold text-galaxy dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-planetary/40 disabled:opacity-60"
                  >
                    <option value="">{tr("-- Belum Ditugaskan --", "-- Unassigned --")}</option>
                    {members.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name || m.email || tr("Anggota", "Member")}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <div>
              <label className="block text-[11px] font-bold text-galaxy/70 dark:text-slate-300 mb-1">
                {tr("Catatan Tugas", "Task Notes")}
              </label>
              <textarea
                rows={2}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                disabled={!canEdit}
                placeholder={tr("Tambahkan detail atau konteks tugas...", "Add task context or description...")}
                className="w-full rounded-xl border border-venus/50 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs text-galaxy dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-planetary/40 disabled:opacity-60 resize-none"
              />
            </div>
          </form>

          {/* 2. Subtasks */}
          <section className="rounded-2xl border border-venus/40 dark:border-slate-800 bg-white dark:bg-slate-900/50 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-galaxy/70 dark:text-slate-300 flex items-center gap-1.5">
                <GitBranch className="w-4 h-4 text-planetary dark:text-blue-400" />
                {tr("Subtugas", "Subtasks")} ({subtasksDone}/{subtasks.length})
              </h3>
            </div>

            {subtasks.length === 0 ? (
              <p className="text-xs text-galaxy/45 dark:text-slate-500">
                {tr("Belum ada subtugas.", "No subtasks yet.")}
              </p>
            ) : (
              <div className="space-y-1.5">
                {subtasks.map((sub) => {
                  const done = sub.status === "DONE" || sub.workflowState === "DONE";
                  return (
                    <div
                      key={sub.id}
                      className="flex items-center gap-2.5 px-3 py-2 rounded-xl bg-[#F8F9FB] dark:bg-slate-800/70 border border-venus/30 dark:border-slate-700/60"
                    >
                      <button
                        type="button"
                        disabled={!canEdit || busySubtask}
                        onClick={() => void handleToggleSubtask(sub)}
                        aria-label={
                          done
                            ? tr("Tandai subtugas belum selesai", "Mark subtask incomplete")
                            : tr("Tandai subtugas selesai", "Mark subtask done")
                        }
                        className="shrink-0 cursor-pointer disabled:cursor-default"
                      >
                        {done ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                        ) : (
                          <Circle className="w-4 h-4 text-galaxy/35 dark:text-slate-500 hover:text-emerald-500" />
                        )}
                      </button>
                      <span
                        className={`text-xs font-semibold flex-1 ${
                          done
                            ? "line-through text-galaxy/40 dark:text-slate-500"
                            : "text-galaxy dark:text-slate-100"
                        }`}
                      >
                        {sub.title}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}

            {canEdit && (
              <form onSubmit={handleAddSubtask} className="flex gap-2">
                <input
                  type="text"
                  value={subtaskTitle}
                  onChange={(e) => setSubtaskTitle(e.target.value)}
                  placeholder={tr("Tambah subtugas baru...", "Add a new subtask...")}
                  className="flex-1 rounded-xl border border-venus/50 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs text-galaxy dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-planetary/40"
                />
                <button
                  type="submit"
                  disabled={busySubtask || !subtaskTitle.trim()}
                  aria-label={tr("Tambah subtugas", "Add subtask")}
                  className="px-3 py-2 rounded-xl bg-planetary dark:bg-blue-600 text-white text-xs font-bold hover:bg-galaxy dark:hover:bg-blue-500 disabled:opacity-50 inline-flex items-center gap-1 cursor-pointer"
                >
                  {busySubtask ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                  {tr("Tambah", "Add")}
                </button>
              </form>
            )}
          </section>

          {/* 3. Checklist Items */}
          <section className="rounded-2xl border border-venus/40 dark:border-slate-800 bg-white dark:bg-slate-900/50 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-galaxy/70 dark:text-slate-300 flex items-center gap-1.5">
                <ListChecks className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                {tr("Checklist", "Checklist")} ({checklistDone}/{checklist.length})
              </h3>
              {checklist.length > 0 && (
                <span className="text-[11px] font-extrabold text-emerald-600 dark:text-emerald-400">
                  {Math.round((checklistDone / checklist.length) * 100)}%
                </span>
              )}
            </div>

            {checklist.length > 0 && (
              <div className="h-1.5 w-full rounded-full bg-venus/40 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-emerald-500 transition-all duration-300"
                  style={{ width: `${Math.round((checklistDone / checklist.length) * 100)}%` }}
                />
              </div>
            )}

            {checklist.length === 0 ? (
              <p className="text-xs text-galaxy/45 dark:text-slate-500">
                {tr("Belum ada item checklist.", "No checklist items yet.")}
              </p>
            ) : (
              <div className="space-y-1.5">
                {checklist.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#F8F9FB] dark:bg-slate-800/70 border border-venus/30 dark:border-slate-700/60 group"
                  >
                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                      <button
                        type="button"
                        disabled={!canEdit || busyChecklist}
                        onClick={() => void handleToggleChecklist(item.id)}
                        aria-label={
                          item.done
                            ? tr("Batalkan centang checklist", "Uncheck checklist item")
                            : tr("Centang checklist", "Check checklist item")
                        }
                        className="shrink-0 cursor-pointer disabled:cursor-default"
                      >
                        {item.done ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                        ) : (
                          <Circle className="w-4 h-4 text-galaxy/35 dark:text-slate-500 hover:text-emerald-500" />
                        )}
                      </button>
                      <span
                        className={`text-xs font-semibold truncate ${
                          item.done
                            ? "line-through text-galaxy/40 dark:text-slate-500"
                            : "text-galaxy dark:text-slate-100"
                        }`}
                      >
                        {item.title}
                      </span>
                    </div>
                    {canEdit && (
                      <button
                        type="button"
                        disabled={busyChecklist}
                        onClick={() => void handleDeleteChecklist(item.id)}
                        aria-label={tr("Hapus item checklist", "Delete checklist item")}
                        className="text-galaxy/35 dark:text-slate-500 hover:text-red-500 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}

            {canEdit && (
              <form onSubmit={handleAddChecklist} className="flex gap-2">
                <input
                  type="text"
                  value={checklistTitle}
                  onChange={(e) => setChecklistTitle(e.target.value)}
                  placeholder={tr("Tambah item checklist...", "Add checklist item...")}
                  className="flex-1 rounded-xl border border-venus/50 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs text-galaxy dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-planetary/40"
                />
                <button
                  type="submit"
                  disabled={busyChecklist || !checklistTitle.trim()}
                  aria-label={tr("Tambah item checklist", "Add checklist item")}
                  className="px-3 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 disabled:opacity-50 inline-flex items-center gap-1 cursor-pointer"
                >
                  {busyChecklist ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                  {tr("Tambah", "Add")}
                </button>
              </form>
            )}
          </section>

          {/* 4. Dependencies */}
          <section className="rounded-2xl border border-venus/40 dark:border-slate-800 bg-white dark:bg-slate-900/50 p-4 space-y-3">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-galaxy/70 dark:text-slate-300 flex items-center gap-1.5">
              <Link2 className="w-4 h-4 text-amber-500" />
              {tr("Ketergantungan Tugas", "Dependencies")}
            </h3>

            {depError && (
              <p className="text-xs font-bold text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 px-3 py-2 rounded-xl">
                {depError}
              </p>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <p className="text-[10px] font-extrabold uppercase tracking-wider text-red-600 dark:text-red-400">
                  {tr("Diblokir oleh", "Blocked by")} ({blockedByList.length})
                </p>
                {blockedByList.length === 0 ? (
                  <p className="text-[11px] text-galaxy/40 dark:text-slate-500">
                    {tr("Tidak ada pemblokir.", "No blockers.")}
                  </p>
                ) : (
                  blockedByList.map((dep) => (
                    <div
                      key={dep.id}
                      className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-red-50/70 dark:bg-red-950/30 border border-red-200/60 dark:border-red-900/50"
                    >
                      <span className="text-xs font-semibold text-red-900 dark:text-red-200 truncate">
                        {dep.blockingTask?.title || dep.blockingTaskId}
                      </span>
                      {canEdit && (
                        <button
                          type="button"
                          disabled={busyDep}
                          onClick={() => void handleRemoveDependency(dep.id)}
                          aria-label={tr("Hapus ketergantungan", "Remove dependency")}
                          className="text-red-500/70 hover:text-red-600 shrink-0 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>

              <div className="space-y-1.5">
                <p className="text-[10px] font-extrabold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                  {tr("Memblokir", "Blocking")} ({blockingList.length})
                </p>
                {blockingList.length === 0 ? (
                  <p className="text-[11px] text-galaxy/40 dark:text-slate-500">
                    {tr("Tidak memblokir tugas lain.", "Not blocking other tasks.")}
                  </p>
                ) : (
                  blockingList.map((dep) => (
                    <div
                      key={dep.id}
                      className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200/60 dark:border-amber-900/50"
                    >
                      <span className="text-xs font-semibold text-amber-900 dark:text-amber-200 truncate">
                        {dep.blockedTask?.title || dep.blockedTaskId}
                      </span>
                      {canEdit && (
                        <button
                          type="button"
                          disabled={busyDep}
                          onClick={() => void handleRemoveDependency(dep.id)}
                          aria-label={tr("Hapus ketergantungan", "Remove dependency")}
                          className="text-amber-600/70 hover:text-red-600 shrink-0 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>

            {canEdit && availableDepTargets.length > 0 && (
              <form onSubmit={handleAddDependency} className="flex flex-wrap gap-2 pt-1">
                <select
                  value={depDirection}
                  onChange={(e) =>
                    setDepDirection(e.target.value as "blockedBy" | "blocking")
                  }
                  className="rounded-xl border border-venus/50 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-2 text-xs font-bold text-galaxy dark:text-slate-100"
                >
                  <option value="blockedBy">{tr("Diblokir oleh", "Blocked by")}</option>
                  <option value="blocking">{tr("Memblokir", "Blocks")}</option>
                </select>
                <select
                  value={depTargetId}
                  onChange={(e) => setDepTargetId(e.target.value)}
                  className="flex-1 min-w-[160px] rounded-xl border border-venus/50 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-semibold text-galaxy dark:text-slate-100"
                >
                  <option value="">
                    {tr("-- Pilih tugas terkait --", "-- Select related task --")}
                  </option>
                  {availableDepTargets.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.title}
                    </option>
                  ))}
                </select>
                <button
                  type="submit"
                  disabled={busyDep || !depTargetId}
                  className="px-3 py-2 rounded-xl bg-amber-500 text-white text-xs font-bold hover:bg-amber-600 disabled:opacity-50 cursor-pointer"
                >
                  {tr("Tautkan", "Link")}
                </button>
              </form>
            )}
          </section>

          {/* 5. Focus Timer & Time Log (PM-05) */}
          <section className="rounded-2xl border border-venus/40 dark:border-slate-800 bg-white dark:bg-slate-900/50 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-galaxy/70 dark:text-slate-300 flex items-center gap-1.5">
                <Clock className="w-4 h-4 text-indigo-500 dark:text-indigo-400" />
                {tr("Timer Fokus & Catatan Waktu", "Focus Timer & Time Log")}
              </h3>
              <span className="text-xs font-extrabold text-indigo-600 dark:text-indigo-400">
                {tr("Total:", "Total:")} {formatDuration(totalLoggedSec + (isTimerForThisTask ? liveSec : 0))}
              </span>
            </div>

            {timeError && (
              <p className="text-xs font-bold text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 px-3 py-2 rounded-xl">
                {timeError}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200/60 dark:border-indigo-900/50">
              <div>
                <p className="text-[11px] font-bold text-indigo-900/70 dark:text-indigo-200/80">
                  {isTimerForThisTask
                    ? tr("Timer sedang berjalan", "Timer running on this task")
                    : tr("Siap mulai sesi fokus", "Ready to start focus session")}
                </p>
                <p className="text-xl font-black font-mono text-indigo-700 dark:text-indigo-300">
                  {isTimerForThisTask ? formatDuration(liveSec) : "00:00:00"}
                </p>
              </div>
              {isTimerForThisTask ? (
                <button
                  type="button"
                  disabled={timeBusy}
                  onClick={() => void handleStopTimer()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-red-600 text-white text-xs font-bold hover:bg-red-700 disabled:opacity-50 cursor-pointer"
                >
                  {timeBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Square className="w-3.5 h-3.5" />}
                  {tr("Hentikan Timer", "Stop Timer")}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={timeBusy}
                  onClick={() => void handleStartTimer()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
                >
                  {timeBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                  {tr("Mulai Timer", "Start Timer")}
                </button>
              )}
            </div>

            <form onSubmit={handleLogManualMinutes} className="flex flex-wrap gap-2">
              <input
                type="number"
                min={1}
                max={10080}
                value={manualMinutes}
                onChange={(e) => setManualMinutes(e.target.value)}
                aria-label={tr("Durasi menit", "Duration in minutes")}
                className="w-24 rounded-xl border border-venus/50 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-bold text-galaxy dark:text-slate-100"
              />
              <input
                type="text"
                value={manualNote}
                onChange={(e) => setManualNote(e.target.value)}
                placeholder={tr("Catatan log manual (opsional)...", "Manual log note (optional)...")}
                className="flex-1 min-w-[140px] rounded-xl border border-venus/50 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs text-galaxy dark:text-slate-100"
              />
              <button
                type="submit"
                disabled={timeBusy}
                className="px-3 py-2 rounded-xl bg-slate-800 dark:bg-slate-700 text-white text-xs font-bold hover:bg-slate-900 dark:hover:bg-slate-600 disabled:opacity-50 cursor-pointer"
              >
                {tr("Catat Menit", "Log Minutes")}
              </button>
            </form>

            {timeLoading ? (
              <div className="flex justify-center py-2">
                <Loader2 className="w-4 h-4 animate-spin text-planetary dark:text-blue-400" />
              </div>
            ) : (
              timeEntries.length > 0 && (
                <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1 custom-scrollbar">
                  {timeEntries.map((entry) => (
                    <div
                      key={entry.id}
                      className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-[#F8F9FB] dark:bg-slate-800/70 text-xs"
                    >
                      <div className="min-w-0">
                        <span className="font-bold text-galaxy dark:text-slate-100">
                          {entry.endedAt
                            ? `${Math.max(1, Math.round(entry.durationSec / 60))} ${tr("mnt", "min")}`
                            : tr("Sedang berjalan", "Running")}
                        </span>
                        {entry.note && (
                          <span className="text-galaxy/60 dark:text-slate-400 ml-2 truncate">
                            — {entry.note}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-[10px] text-galaxy/45 dark:text-slate-500">
                          {new Date(entry.startedAt).toLocaleDateString(locale, {
                            day: "numeric",
                            month: "short",
                          })}
                        </span>
                        {entry.endedAt && (
                          <button
                            type="button"
                            disabled={timeBusy}
                            onClick={() => void handleDeleteTimeEntry(entry.id)}
                            aria-label={tr("Hapus catatan waktu", "Delete time log")}
                            className="text-galaxy/35 dark:text-slate-500 hover:text-red-500 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )
            )}
          </section>

          {/* 6. Comments & @Mentions (PM-03) */}
          <section className="rounded-2xl border border-venus/40 dark:border-slate-800 bg-white dark:bg-slate-900/50 p-4 space-y-3">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-galaxy/70 dark:text-slate-300 flex items-center gap-1.5">
              <MessageSquare className="w-4 h-4 text-sky-500 dark:text-sky-400" />
              {tr("Komentar & @Mention", "Comments & @Mentions")} ({comments.length})
            </h3>

            {commentError && (
              <p className="text-xs font-bold text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 px-3 py-2 rounded-xl">
                {commentError}
              </p>
            )}

            {commentsLoading ? (
              <div className="flex justify-center py-4">
                <Loader2 className="w-5 h-5 animate-spin text-planetary dark:text-blue-400" />
              </div>
            ) : comments.length === 0 ? (
              <p className="text-xs text-galaxy/45 dark:text-slate-500">
                {tr(
                  "Belum ada komentar. Mulai diskusi atau sebut anggota dengan @nama.",
                  "No comments yet. Start a discussion or mention teammates with @name."
                )}
              </p>
            ) : (
              <div className="space-y-2.5 max-h-60 overflow-y-auto pr-1 custom-scrollbar">
                {comments.map((c) => {
                  const authorName = c.user?.name || c.user?.email || tr("Anggota", "Member");
                  return (
                    <div
                      key={c.id}
                      className="p-3 rounded-xl bg-[#F8F9FB] dark:bg-slate-800/70 border border-venus/30 dark:border-slate-700/60"
                    >
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="w-6 h-6 rounded-full bg-planetary/15 dark:bg-blue-900/60 text-planetary dark:text-blue-300 text-[10px] font-extrabold inline-flex items-center justify-center shrink-0">
                            {authorName.charAt(0).toUpperCase()}
                          </span>
                          <span className="text-xs font-bold text-galaxy dark:text-slate-100 truncate">
                            {authorName}
                          </span>
                        </div>
                        <span className="text-[10px] text-galaxy/45 dark:text-slate-500 shrink-0">
                          {new Date(c.createdAt).toLocaleString(locale, {
                            day: "numeric",
                            month: "short",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </span>
                      </div>
                      <p className="text-xs text-galaxy/80 dark:text-slate-200 whitespace-pre-wrap leading-relaxed">
                        {c.body}
                      </p>
                    </div>
                  );
                })}
              </div>
            )}

            {members.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[10px] font-bold text-galaxy/50 dark:text-slate-400">
                  {tr("Sebut cepat:", "Quick mention:")}
                </span>
                {members.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => insertMention(m)}
                    className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 border border-sky-200/70 dark:border-sky-800 hover:bg-sky-100 dark:hover:bg-sky-900/60 transition-colors cursor-pointer"
                  >
                    @{m.name || m.email?.split("@")[0] || "member"}
                  </button>
                ))}
              </div>
            )}

            <form onSubmit={handleSubmitComment} className="space-y-2">
              <textarea
                ref={commentRef}
                rows={2}
                value={commentBody}
                onChange={(e) => setCommentBody(e.target.value)}
                placeholder={tr(
                  "Tulis komentar... Gunakan @nama untuk menyebut rekan tim.",
                  "Write a comment... Use @name to mention a teammate."
                )}
                className="w-full rounded-xl border border-venus/50 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs text-galaxy dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-planetary/40 resize-none"
              />
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={commentBusy || !commentBody.trim()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-planetary dark:bg-blue-600 text-white text-xs font-bold hover:bg-galaxy dark:hover:bg-blue-500 disabled:opacity-50 cursor-pointer"
                >
                  {commentBusy ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Send className="w-3.5 h-3.5" />
                  )}
                  {tr("Kirim Komentar", "Post Comment")}
                </button>
              </div>
            </form>
          </section>
        </div>
      </div>
    </div>
  );
}
