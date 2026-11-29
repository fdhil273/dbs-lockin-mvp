"use client";

import { useState, useMemo, useCallback } from "react";
import {
  Calendar,
  MessageSquare,
  CheckSquare,
  Plus,
  Repeat,
  Folder,
  Columns3,
  Layers,
  Loader2,
  AlertCircle,
} from "lucide-react";
import { updateTaskWorkflowState } from "@/app/actions/task";
import { createProjectStage } from "@/app/actions/project";
import { useAppPrefs } from "@/components/AppPreferencesProvider";
import {
  type PMTask,
  type PMStage,
  type WorkflowState,
  WORKFLOW_OPTIONS,
  normalizeTaskWorkflow,
  getWorkflowLabel,
  getQuadrantBadgeClass,
} from "@/components/TaskDetailDrawer";

interface ProjectKanbanBoardProps {
  tasks: PMTask[];
  stages?: PMStage[];
  projectId?: string;
  canEdit?: boolean;
  showProjectBadge?: boolean;
  onSelectTask: (task: PMTask) => void;
  onUpdated: () => Promise<void> | void;
  onAddTask?: (defaultWorkflowState?: WorkflowState) => void;
}

interface KanbanColumnDef {
  id: string;
  label: string;
  accentColor: string;
  workflowState?: WorkflowState;
  stageId?: string | null;
  isDone?: boolean;
}

const WORKFLOW_ACCENTS: Record<WorkflowState, string> = {
  TODO: "#64748b",
  IN_PROGRESS: "#2563eb",
  WAITING: "#d97706",
  IN_REVIEW: "#7c3aed",
  DONE: "#10b981",
};

export default function ProjectKanbanBoard({
  tasks,
  stages = [],
  projectId,
  canEdit = true,
  showProjectBadge = false,
  onSelectTask,
  onUpdated,
  onAddTask,
}: ProjectKanbanBoardProps) {
  const { lang } = useAppPrefs();
  const tr = useCallback(
    (idText: string, enText: string) => (lang === "en" ? enText : idText),
    [lang]
  );
  const locale = lang === "en" ? "en-US" : "id-ID";

  const hasStages = stages.length > 0;
  const [groupBy, setGroupBy] = useState<"workflow" | "stage">(
    hasStages ? "stage" : "workflow"
  );
  const [dragOverColId, setDragOverColId] = useState<string | null>(null);
  const [movingTaskId, setMovingTaskId] = useState<string | null>(null);
  const [optimisticMap, setOptimisticMap] = useState<
    Record<string, { workflowState?: WorkflowState; stageId?: string | null }>
  >({});
  const [errorMsg, setErrorMsg] = useState("");

  // Optional quick stage creator when projectId is available
  const [addingStage, setAddingStage] = useState(false);
  const [newStageName, setNewStageName] = useState("");
  const [newStageColor, setNewStageColor] = useState("#2563eb");
  const [newStageIsDone, setNewStageIsDone] = useState(false);
  const [savingStage, setSavingStage] = useState(false);

  const effectiveGroupBy = hasStages ? groupBy : "workflow";

  const columns: KanbanColumnDef[] = useMemo(() => {
    if (effectiveGroupBy === "stage" && stages.length > 0) {
      const sorted = [...stages].sort((a, b) => a.order - b.order);
      const cols: KanbanColumnDef[] = sorted.map((s) => ({
        id: `stage:${s.id}`,
        label: s.name,
        accentColor: s.color || "#64748b",
        stageId: s.id,
        isDone: s.isDone,
      }));
      const hasUnstaged = tasks.some((t) => {
        const opt = optimisticMap[t.id];
        const sid = opt && opt.stageId !== undefined ? opt.stageId : t.stageId;
        return !sid || !stages.some((s) => s.id === sid);
      });
      if (hasUnstaged) {
        cols.unshift({
          id: "stage:unassigned",
          label: tr("Tanpa Tahap", "Backlog / Unstaged"),
          accentColor: "#94a3b8",
          stageId: null,
          isDone: false,
        });
      }
      return cols;
    }

    return WORKFLOW_OPTIONS.map((wf) => ({
      id: `wf:${wf}`,
      label: getWorkflowLabel(wf, lang),
      accentColor: WORKFLOW_ACCENTS[wf],
      workflowState: wf,
      isDone: wf === "DONE",
    }));
  }, [effectiveGroupBy, stages, tasks, optimisticMap, lang, tr]);

  const tasksByColumn = useMemo(() => {
    const map = new Map<string, PMTask[]>();
    for (const col of columns) {
      map.set(col.id, []);
    }

    for (const task of tasks) {
      const opt = optimisticMap[task.id];
      const wf = opt?.workflowState ?? normalizeTaskWorkflow(task);
      const sid = opt && opt.stageId !== undefined ? opt.stageId : task.stageId;

      if (effectiveGroupBy === "stage" && stages.length > 0) {
        const key =
          sid && map.has(`stage:${sid}`) ? `stage:${sid}` : "stage:unassigned";
        const bucket = map.get(key) ?? map.get(columns[0]?.id ?? "");
        bucket?.push(task);
      } else {
        const key = `wf:${wf}`;
        const bucket = map.get(key) ?? map.get("wf:TODO");
        bucket?.push(task);
      }
    }
    return map;
  }, [tasks, columns, effectiveGroupBy, stages.length, optimisticMap]);

  const handleDropOnColumn = async (col: KanbanColumnDef, taskId: string) => {
    setDragOverColId(null);
    if (!canEdit || !taskId) return;
    const targetTask = tasks.find((t) => t.id === taskId);
    if (!targetTask) return;

    const currentWf = normalizeTaskWorkflow(targetTask);
    let nextWf: WorkflowState = currentWf;
    let nextStageId: string | null | undefined = undefined;

    if (effectiveGroupBy === "workflow" && col.workflowState) {
      if (currentWf === col.workflowState) return;
      nextWf = col.workflowState;
    } else if (effectiveGroupBy === "stage") {
      const targetStageId = col.stageId ?? null;
      if ((targetTask.stageId ?? null) === targetStageId) return;
      nextStageId = targetStageId;
      if (col.isDone) {
        nextWf = "DONE";
      } else if (currentWf === "DONE") {
        nextWf = "IN_PROGRESS";
      }
    }

    setErrorMsg("");
    setMovingTaskId(taskId);
    setOptimisticMap((prev) => ({
      ...prev,
      [taskId]: {
        workflowState: nextWf,
        ...(nextStageId !== undefined ? { stageId: nextStageId } : {}),
      },
    }));

    try {
      await updateTaskWorkflowState(taskId, nextWf, nextStageId);
      await onUpdated();
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : tr("Gagal memindahkan tugas.", "Failed to move task.")
      );
    } finally {
      setMovingTaskId(null);
      setOptimisticMap((prev) => {
        const copy = { ...prev };
        delete copy[taskId];
        return copy;
      });
    }
  };

  const handleCreateStage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectId || !newStageName.trim()) return;
    setSavingStage(true);
    setErrorMsg("");
    try {
      await createProjectStage(
        projectId,
        newStageName.trim(),
        newStageColor,
        newStageIsDone
      );
      setNewStageName("");
      setNewStageIsDone(false);
      setAddingStage(false);
      setGroupBy("stage");
      await onUpdated();
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : tr("Gagal membuat tahap baru.", "Failed creating stage.")
      );
    } finally {
      setSavingStage(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {hasStages && (
            <div className="inline-flex rounded-xl border border-venus/50 dark:border-slate-700 bg-white dark:bg-[#111827] p-1">
              <button
                type="button"
                onClick={() => setGroupBy("workflow")}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  effectiveGroupBy === "workflow"
                    ? "bg-planetary dark:bg-blue-600 text-white"
                    : "text-galaxy/70 dark:text-slate-300 hover:bg-venus/20 dark:hover:bg-slate-800"
                }`}
              >
                <Columns3 className="w-3.5 h-3.5" />
                {tr("Status Workflow", "Workflow State")}
              </button>
              <button
                type="button"
                onClick={() => setGroupBy("stage")}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  effectiveGroupBy === "stage"
                    ? "bg-planetary dark:bg-blue-600 text-white"
                    : "text-galaxy/70 dark:text-slate-300 hover:bg-venus/20 dark:hover:bg-slate-800"
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                {tr("Tahap Project", "Project Stages")} ({stages.length})
              </button>
            </div>
          )}
          <span className="text-xs font-semibold text-galaxy/50 dark:text-slate-400">
            {tr(
              "Seret kartu antar kolom untuk memperbarui status, klik kartu untuk detail lengkap.",
              "Drag cards between columns to update status, or click a card for full details."
            )}
          </span>
        </div>

        {canEdit && projectId && (
          <button
            type="button"
            onClick={() => setAddingStage((prev) => !prev)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-venus/50 dark:border-slate-700 bg-white dark:bg-[#111827] text-xs font-bold text-planetary dark:text-blue-400 hover:bg-planetary hover:text-white dark:hover:bg-blue-600 dark:hover:text-white transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            {tr("Tahap Kustom", "Custom Stage")}
          </button>
        )}
      </div>

      {addingStage && canEdit && projectId && (
        <form
          onSubmit={handleCreateStage}
          className="flex flex-wrap items-center gap-2 p-3 rounded-2xl border border-venus/50 dark:border-slate-700 bg-white dark:bg-[#111827]"
        >
          <input
            type="text"
            required
            value={newStageName}
            onChange={(e) => setNewStageName(e.target.value)}
            placeholder={tr("Nama tahap (misal: QA Testing)", "Stage name (e.g. QA Testing)")}
            className="flex-1 min-w-[180px] rounded-xl border border-venus/50 dark:border-slate-700 bg-[#F8F9FB] dark:bg-slate-800 px-3 py-2 text-xs font-semibold text-galaxy dark:text-slate-100"
          />
          <input
            type="color"
            value={newStageColor}
            onChange={(e) => setNewStageColor(e.target.value)}
            aria-label={tr("Warna tahap", "Stage color")}
            className="w-9 h-8 rounded-lg border border-venus/50 dark:border-slate-700 cursor-pointer bg-transparent"
          />
          <label className="inline-flex items-center gap-1.5 text-xs font-bold text-galaxy/75 dark:text-slate-300 px-2">
            <input
              type="checkbox"
              checked={newStageIsDone}
              onChange={(e) => setNewStageIsDone(e.target.checked)}
              className="rounded"
            />
            {tr("Tahap Selesai", "Done Stage")}
          </label>
          <button
            type="submit"
            disabled={savingStage || !newStageName.trim()}
            className="px-3.5 py-2 rounded-xl bg-planetary dark:bg-blue-600 text-white text-xs font-bold hover:bg-galaxy dark:hover:bg-blue-500 disabled:opacity-50 inline-flex items-center gap-1 cursor-pointer"
          >
            {savingStage && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            {tr("Simpan", "Save")}
          </button>
          <button
            type="button"
            onClick={() => setAddingStage(false)}
            className="px-3 py-2 rounded-xl border border-venus/50 dark:border-slate-700 text-xs font-bold text-galaxy/60 dark:text-slate-400 hover:text-galaxy dark:hover:text-slate-200 cursor-pointer"
          >
            {tr("Batal", "Cancel")}
          </button>
        </form>
      )}

      {errorMsg && (
        <div className="flex items-center gap-2 text-xs font-bold text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200/70 dark:border-red-900/50 px-3.5 py-2.5 rounded-xl">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Horizontal Kanban Columns */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-4 items-start overflow-x-auto pb-2">
        {columns.map((col) => {
          const colTasks = tasksByColumn.get(col.id) || [];
          const isOver = dragOverColId === col.id;

          return (
            <div
              key={col.id}
              onDragOver={(e) => {
                if (!canEdit) return;
                e.preventDefault();
                if (dragOverColId !== col.id) setDragOverColId(col.id);
              }}
              onDragLeave={() => {
                if (dragOverColId === col.id) setDragOverColId(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                const droppedTaskId = e.dataTransfer.getData("text/plain");
                void handleDropOnColumn(col, droppedTaskId);
              }}
              className={`rounded-2xl border p-3.5 min-h-[340px] flex flex-col transition-colors ${
                isOver
                  ? "border-planetary dark:border-blue-500 bg-blue-50/50 dark:bg-blue-950/30"
                  : "border-venus/40 dark:border-slate-800 bg-white dark:bg-[#111827]"
              }`}
            >
              {/* Column Header */}
              <div className="flex items-center justify-between gap-2 pb-3 mb-3 border-b border-venus/30 dark:border-slate-800">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: col.accentColor }}
                  />
                  <h3 className="text-xs font-extrabold text-galaxy dark:text-slate-100 truncate">
                    {col.label}
                  </h3>
                  <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded-md bg-venus/30 dark:bg-slate-800 text-galaxy/70 dark:text-slate-300">
                    {colTasks.length}
                  </span>
                </div>
                {canEdit && onAddTask && (
                  <button
                    type="button"
                    onClick={() => onAddTask(col.workflowState)}
                    aria-label={tr(`Tambah tugas di ${col.label}`, `Add task in ${col.label}`)}
                    className="p-1 rounded-lg text-galaxy/40 dark:text-slate-500 hover:text-planetary dark:hover:text-blue-400 hover:bg-venus/20 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                )}
              </div>

              {/* Cards */}
              <div className="space-y-2.5 flex-1">
                {colTasks.length === 0 ? (
                  <div className="h-28 rounded-xl border border-dashed border-venus/40 dark:border-slate-800 flex items-center justify-center text-center px-3">
                    <p className="text-[11px] font-semibold text-galaxy/35 dark:text-slate-500">
                      {tr("Lepas tugas di sini", "Drop tasks here")}
                    </p>
                  </div>
                ) : (
                  colTasks.map((task) => {
                    const wf = normalizeTaskWorkflow(task);
                    const isDone = wf === "DONE" || task.status === "DONE";
                    const subtasks = task.subtasks || [];
                    const checklist = task.checklistItems || [];
                    const progressTotal = subtasks.length + checklist.length;
                    const progressDone =
                      subtasks.filter(
                        (s) => s.status === "DONE" || s.workflowState === "DONE"
                      ).length + checklist.filter((c) => c.done).length;
                    const commentsCount =
                      task.commentsCount ?? task._count?.comments ?? 0;
                    const person = task.assignee || task.user;
                    const dueObj = task.dueDate ? new Date(task.dueDate) : null;
                    const isOverdue = Boolean(
                      dueObj && !isDone && dueObj.getTime() < Date.now()
                    );

                    return (
                      <div
                        key={task.id}
                        draggable={canEdit}
                        onDragStart={(e) => {
                          e.dataTransfer.setData("text/plain", task.id);
                          e.dataTransfer.effectAllowed = "move";
                        }}
                        onClick={() => onSelectTask(task)}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            onSelectTask(task);
                          }
                        }}
                        className={`rounded-xl border border-venus/40 dark:border-slate-700/70 bg-[#F8F9FB] dark:bg-slate-800/75 hover:bg-white dark:hover:bg-slate-800 hover:border-planetary/50 dark:hover:border-blue-500/60 p-3 shadow-xs transition-all cursor-pointer select-none ${
                          movingTaskId === task.id ? "opacity-50" : ""
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1.5 mb-1.5">
                          <span
                            className={`text-[10px] font-extrabold px-1.5 py-0.5 rounded-md ${getQuadrantBadgeClass(task.quadrant)}`}
                          >
                            {task.quadrant}
                          </span>
                          {task.recurrenceRule && task.recurrenceRule !== "NONE" && (
                            <span
                              title={task.recurrenceRule}
                              className="inline-flex items-center gap-0.5 text-[10px] font-bold text-indigo-600 dark:text-indigo-400"
                            >
                              <Repeat className="w-3 h-3" />
                              {task.recurrenceRule}
                            </span>
                          )}
                        </div>

                        <p
                          className={`text-xs font-bold leading-snug mb-2 break-words ${
                            isDone
                              ? "line-through text-galaxy/40 dark:text-slate-500"
                              : "text-galaxy dark:text-slate-100"
                          }`}
                        >
                          {task.title}
                        </p>

                        {showProjectBadge && task.project?.name && (
                          <div className="inline-flex items-center gap-1 text-[10px] font-bold text-planetary dark:text-blue-400 bg-planetary/10 dark:bg-blue-950/60 px-2 py-0.5 rounded-md mb-2 max-w-full">
                            <Folder className="w-3 h-3 shrink-0" />
                            <span className="truncate">{task.project.name}</span>
                          </div>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-venus/25 dark:border-slate-700/60">
                          {/* Assignee Chip */}
                          {person ? (
                            <div className="flex items-center gap-1.5 min-w-0 max-w-[120px]">
                              {person.avatar ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img
                                  src={person.avatar}
                                  alt={person.name || ""}
                                  className="w-4 h-4 rounded-full object-cover shrink-0 border border-venus/50 dark:border-slate-600"
                                />
                              ) : (
                                <span className="w-4 h-4 rounded-full bg-planetary/15 dark:bg-blue-900/60 text-planetary dark:text-blue-300 text-[9px] font-extrabold inline-flex items-center justify-center shrink-0">
                                  {(person.name || "?").charAt(0).toUpperCase()}
                                </span>
                              )}
                              <span className="text-[10px] font-bold text-galaxy/70 dark:text-slate-300 truncate">
                                {person.name || tr("Anggota", "Member")}
                              </span>
                            </div>
                          ) : (
                            <span className="text-[10px] font-semibold text-galaxy/35 dark:text-slate-500">
                              {tr("Belum ditugaskan", "Unassigned")}
                            </span>
                          )}

                          {/* Meta indicators */}
                          <div className="flex items-center gap-2 text-[10px] font-bold text-galaxy/55 dark:text-slate-400">
                            {dueObj && (
                              <span
                                className={`inline-flex items-center gap-0.5 ${
                                  isOverdue
                                    ? "text-red-600 dark:text-red-400"
                                    : ""
                                }`}
                              >
                                <Calendar className="w-3 h-3" />
                                {dueObj.toLocaleDateString(locale, {
                                  day: "numeric",
                                  month: "short",
                                })}
                              </span>
                            )}
                            {progressTotal > 0 && (
                              <span className="inline-flex items-center gap-0.5">
                                <CheckSquare className="w-3 h-3" />
                                {progressDone}/{progressTotal}
                              </span>
                            )}
                            {commentsCount > 0 && (
                              <span className="inline-flex items-center gap-0.5">
                                <MessageSquare className="w-3 h-3" />
                                {commentsCount}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
