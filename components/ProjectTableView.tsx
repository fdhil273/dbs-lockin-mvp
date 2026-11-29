"use client";

import { useState, useMemo, useCallback } from "react";
import {
  Search,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  RotateCcw,
  Repeat,
  Flag,
  CheckSquare,
  Folder,
  AlertCircle,
} from "lucide-react";
import { updateTaskWorkflowState, moveTask } from "@/app/actions/task";
import { useAppPrefs } from "@/components/AppPreferencesProvider";
import {
  type PMTask,
  type PMMember,
  type WorkflowState,
  WORKFLOW_OPTIONS,
  QUADRANT_OPTIONS,
  normalizeTaskWorkflow,
  getWorkflowLabel,
  getWorkflowBadgeClass,
  getQuadrantBadgeClass,
} from "@/components/TaskDetailDrawer";

type SortKey =
  | "title"
  | "workflowState"
  | "quadrant"
  | "assignee"
  | "milestone"
  | "dueDate"
  | "subtasks"
  | "recurrence";

interface ProjectTableViewProps {
  tasks: PMTask[];
  members?: PMMember[];
  canEdit?: boolean;
  showProjectColumn?: boolean;
  hideFilterBar?: boolean;
  onSelectTask: (task: PMTask) => void;
  onUpdated: () => Promise<void> | void;
}

const WORKFLOW_ORDER: Record<string, number> = {
  TODO: 0,
  IN_PROGRESS: 1,
  WAITING: 2,
  IN_REVIEW: 3,
  DONE: 4,
};

const QUADRANT_ORDER: Record<string, number> = {
  Q1: 0,
  Q2: 1,
  Q3: 2,
  Q4: 3,
};

export default function ProjectTableView({
  tasks,
  members = [],
  canEdit = true,
  showProjectColumn = false,
  hideFilterBar = false,
  onSelectTask,
  onUpdated,
}: ProjectTableViewProps) {
  const { lang } = useAppPrefs();
  const tr = useCallback(
    (idText: string, enText: string) => (lang === "en" ? enText : idText),
    [lang]
  );
  const locale = lang === "en" ? "en-US" : "id-ID";

  const [search, setSearch] = useState("");
  const [filterState, setFilterState] = useState("ALL");
  const [filterQuad, setFilterQuad] = useState("ALL");
  const [filterAssignee, setFilterAssignee] = useState("ALL");
  const [sortKey, setSortKey] = useState<SortKey>("dueDate");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState("");
  const [nowMs] = useState<number>(() => Date.now());

  const assigneeOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of members) {
      map.set(m.id, m.name || m.email || tr("Anggota", "Member"));
    }
    for (const t of tasks) {
      if (t.assignee?.id) {
        map.set(t.assignee.id, t.assignee.name || tr("Anggota", "Member"));
      }
    }
    return [...map.entries()].map(([id, name]) => ({ id, name }));
  }, [members, tasks, tr]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir("asc");
    }
  };

  const filteredAndSorted = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = tasks.filter((task) => {
      if (q && !task.title.toLowerCase().includes(q)) return false;
      const wf = normalizeTaskWorkflow(task);
      if (filterState !== "ALL" && wf !== filterState) return false;
      if (filterQuad !== "ALL" && task.quadrant !== filterQuad) return false;
      if (filterAssignee === "UNASSIGNED" && task.assigneeId) return false;
      if (
        filterAssignee !== "ALL" &&
        filterAssignee !== "UNASSIGNED" &&
        task.assigneeId !== filterAssignee
      ) {
        return false;
      }
      return true;
    });

    const mult = sortDir === "asc" ? 1 : -1;
    return [...filtered].sort((a, b) => {
      switch (sortKey) {
        case "title":
          return a.title.localeCompare(b.title) * mult;
        case "workflowState":
          return (
            ((WORKFLOW_ORDER[normalizeTaskWorkflow(a)] ?? 9) -
              (WORKFLOW_ORDER[normalizeTaskWorkflow(b)] ?? 9)) *
            mult
          );
        case "quadrant":
          return (
            ((QUADRANT_ORDER[a.quadrant] ?? 9) -
              (QUADRANT_ORDER[b.quadrant] ?? 9)) *
            mult
          );
        case "assignee":
          return (a.assignee?.name || "zzz").localeCompare(
            b.assignee?.name || "zzz"
          ) * mult;
        case "milestone":
          return (a.milestone?.title || "zzz").localeCompare(
            b.milestone?.title || "zzz"
          ) * mult;
        case "dueDate": {
          const da = a.dueDate ? new Date(a.dueDate).getTime() : Number.MAX_SAFE_INTEGER;
          const db = b.dueDate ? new Date(b.dueDate).getTime() : Number.MAX_SAFE_INTEGER;
          return (da - db) * mult;
        }
        case "subtasks": {
          const ca = (a.subtasks?.length ?? 0) + (a.checklistItems?.length ?? 0);
          const cb = (b.subtasks?.length ?? 0) + (b.checklistItems?.length ?? 0);
          return (ca - cb) * mult;
        }
        case "recurrence":
          return (a.recurrenceRule || "NONE").localeCompare(
            b.recurrenceRule || "NONE"
          ) * mult;
        default:
          return 0;
      }
    });
  }, [tasks, search, filterState, filterQuad, filterAssignee, sortKey, sortDir]);

  const hasActiveFilters =
    Boolean(search.trim()) ||
    filterState !== "ALL" ||
    filterQuad !== "ALL" ||
    filterAssignee !== "ALL";

  const handleInlineWorkflowChange = async (
    taskId: string,
    nextState: WorkflowState
  ) => {
    if (!canEdit) return;
    setBusyTaskId(taskId);
    setErrorMsg("");
    try {
      await updateTaskWorkflowState(taskId, nextState);
      await onUpdated();
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : tr("Gagal memperbarui status.", "Failed updating workflow state.")
      );
    } finally {
      setBusyTaskId(null);
    }
  };

  const handleInlineQuadrantChange = async (taskId: string, nextQuad: string) => {
    if (!canEdit) return;
    setBusyTaskId(taskId);
    setErrorMsg("");
    try {
      await moveTask(taskId, nextQuad);
      await onUpdated();
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : tr("Gagal memperbarui kuadran.", "Failed updating quadrant.")
      );
    } finally {
      setBusyTaskId(null);
    }
  };

  const renderSortIcon = (key: SortKey) => {
    if (sortKey !== key) {
      return <ArrowUpDown className="w-3 h-3 opacity-40" />;
    }
    return sortDir === "asc" ? (
      <ArrowUp className="w-3 h-3 text-planetary dark:text-blue-400" />
    ) : (
      <ArrowDown className="w-3 h-3 text-planetary dark:text-blue-400" />
    );
  };

  return (
    <div className="space-y-4">
      {/* Structured Filter Bar */}
      {!hideFilterBar && (
        <div className="flex flex-wrap items-center gap-2.5 p-3.5 rounded-2xl border border-venus/40 dark:border-slate-800 bg-white dark:bg-[#111827]">
          <div className="relative flex-1 min-w-[180px]">
            <Search className="w-3.5 h-3.5 text-galaxy/40 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={tr("Cari judul tugas...", "Search task title...")}
              className="w-full rounded-xl border border-venus/50 dark:border-slate-700 bg-[#F8F9FB] dark:bg-slate-800 pl-9 pr-3 py-2 text-xs text-galaxy dark:text-slate-100 placeholder:text-galaxy/40 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-planetary/40"
            />
          </div>

          <select
            value={filterState}
            onChange={(e) => setFilterState(e.target.value)}
            aria-label={tr("Filter status workflow", "Filter by workflow state")}
            className="rounded-xl border border-venus/50 dark:border-slate-700 bg-[#F8F9FB] dark:bg-slate-800 px-3 py-2 text-xs font-bold text-galaxy dark:text-slate-100"
          >
            <option value="ALL">{tr("Semua Status", "All States")}</option>
            {WORKFLOW_OPTIONS.map((wf) => (
              <option key={wf} value={wf}>
                {getWorkflowLabel(wf, lang)}
              </option>
            ))}
          </select>

          <select
            value={filterQuad}
            onChange={(e) => setFilterQuad(e.target.value)}
            aria-label={tr("Filter kuadran", "Filter by quadrant")}
            className="rounded-xl border border-venus/50 dark:border-slate-700 bg-[#F8F9FB] dark:bg-slate-800 px-3 py-2 text-xs font-bold text-galaxy dark:text-slate-100"
          >
            <option value="ALL">{tr("Semua Kuadran", "All Quadrants")}</option>
            {QUADRANT_OPTIONS.map((q) => (
              <option key={q} value={q}>
                {q}
              </option>
            ))}
          </select>

          <select
            value={filterAssignee}
            onChange={(e) => setFilterAssignee(e.target.value)}
            aria-label={tr("Filter penanggung jawab", "Filter by assignee")}
            className="rounded-xl border border-venus/50 dark:border-slate-700 bg-[#F8F9FB] dark:bg-slate-800 px-3 py-2 text-xs font-bold text-galaxy dark:text-slate-100"
          >
            <option value="ALL">{tr("Semua Anggota", "All Assignees")}</option>
            <option value="UNASSIGNED">{tr("Belum Ditugaskan", "Unassigned")}</option>
            {assigneeOptions.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={() => {
                setSearch("");
                setFilterState("ALL");
                setFilterQuad("ALL");
                setFilterAssignee("ALL");
              }}
              className="inline-flex items-center gap-1 px-3 py-2 rounded-xl border border-venus/50 dark:border-slate-700 text-xs font-bold text-galaxy/65 dark:text-slate-300 hover:bg-venus/20 dark:hover:bg-slate-800 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              {tr("Reset", "Reset")}
            </button>
          )}
        </div>
      )}

      {errorMsg && (
        <div className="flex items-center gap-2 text-xs font-bold text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200/70 dark:border-red-900/50 px-3.5 py-2.5 rounded-xl">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Multi-Column Table */}
      <div className="rounded-2xl border border-venus/40 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[820px]">
            <thead>
              <tr className="border-b border-venus/40 dark:border-slate-800 bg-[#F8F9FB] dark:bg-slate-900/70 text-[11px] font-extrabold uppercase tracking-wider text-galaxy/60 dark:text-slate-400">
                <th className="py-3 px-4">
                  <button
                    type="button"
                    onClick={() => toggleSort("title")}
                    className="inline-flex items-center gap-1 hover:text-planetary dark:hover:text-blue-400 cursor-pointer"
                  >
                    {tr("Judul Tugas", "Title")} {renderSortIcon("title")}
                  </button>
                </th>
                {showProjectColumn && (
                  <th className="py-3 px-3">{tr("Project", "Project")}</th>
                )}
                <th className="py-3 px-3">
                  <button
                    type="button"
                    onClick={() => toggleSort("workflowState")}
                    className="inline-flex items-center gap-1 hover:text-planetary dark:hover:text-blue-400 cursor-pointer"
                  >
                    {tr("Status", "Workflow State")} {renderSortIcon("workflowState")}
                  </button>
                </th>
                <th className="py-3 px-3">
                  <button
                    type="button"
                    onClick={() => toggleSort("quadrant")}
                    className="inline-flex items-center gap-1 hover:text-planetary dark:hover:text-blue-400 cursor-pointer"
                  >
                    {tr("Kuadran", "Quadrant")} {renderSortIcon("quadrant")}
                  </button>
                </th>
                <th className="py-3 px-3">
                  <button
                    type="button"
                    onClick={() => toggleSort("assignee")}
                    className="inline-flex items-center gap-1 hover:text-planetary dark:hover:text-blue-400 cursor-pointer"
                  >
                    {tr("Penanggung Jawab", "Assignee")} {renderSortIcon("assignee")}
                  </button>
                </th>
                <th className="py-3 px-3">
                  <button
                    type="button"
                    onClick={() => toggleSort("milestone")}
                    className="inline-flex items-center gap-1 hover:text-planetary dark:hover:text-blue-400 cursor-pointer"
                  >
                    {tr("Milestone", "Milestone")} {renderSortIcon("milestone")}
                  </button>
                </th>
                <th className="py-3 px-3">
                  <button
                    type="button"
                    onClick={() => toggleSort("dueDate")}
                    className="inline-flex items-center gap-1 hover:text-planetary dark:hover:text-blue-400 cursor-pointer"
                  >
                    {tr("Tenggat", "Due Date")} {renderSortIcon("dueDate")}
                  </button>
                </th>
                <th className="py-3 px-3">
                  <button
                    type="button"
                    onClick={() => toggleSort("subtasks")}
                    className="inline-flex items-center gap-1 hover:text-planetary dark:hover:text-blue-400 cursor-pointer"
                  >
                    {tr("Subtugas", "Subtasks")} {renderSortIcon("subtasks")}
                  </button>
                </th>
                <th className="py-3 px-3">
                  <button
                    type="button"
                    onClick={() => toggleSort("recurrence")}
                    className="inline-flex items-center gap-1 hover:text-planetary dark:hover:text-blue-400 cursor-pointer"
                  >
                    {tr("Berulang", "Recurrence")} {renderSortIcon("recurrence")}
                  </button>
                </th>
              </tr>
            </thead>

            <tbody className="divide-y divide-venus/30 dark:divide-slate-800 text-xs">
              {filteredAndSorted.length === 0 ? (
                <tr>
                  <td
                    colSpan={showProjectColumn ? 9 : 8}
                    className="py-12 text-center text-galaxy/45 dark:text-slate-500 font-bold"
                  >
                    {tr(
                      "Tidak ada tugas yang cocok dengan filter.",
                      "No tasks match the current filters."
                    )}
                  </td>
                </tr>
              ) : (
                filteredAndSorted.map((task) => {
                  const wf = normalizeTaskWorkflow(task);
                  const isDone = wf === "DONE" || task.status === "DONE";
                  const subtasks = task.subtasks || [];
                  const checklist = task.checklistItems || [];
                  const totalSub = subtasks.length + checklist.length;
                  const doneSub =
                    subtasks.filter(
                      (s) => s.status === "DONE" || s.workflowState === "DONE"
                    ).length + checklist.filter((c) => c.done).length;
                  const dueObj = task.dueDate ? new Date(task.dueDate) : null;
                  const isOverdue = Boolean(
                    dueObj && !isDone && dueObj.getTime() < nowMs
                  );
                  const person = task.assignee || task.user;

                  return (
                    <tr
                      key={task.id}
                      onClick={() => onSelectTask(task)}
                      className={`hover:bg-[#F8F9FB] dark:hover:bg-slate-800/60 transition-colors cursor-pointer ${
                        busyTaskId === task.id ? "opacity-50" : ""
                      }`}
                    >
                      <td className="py-3 px-4 max-w-[260px]">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectTask(task);
                          }}
                          className={`text-left font-bold hover:text-planetary dark:hover:text-blue-400 transition-colors cursor-pointer ${
                            isDone
                              ? "line-through text-galaxy/40 dark:text-slate-500"
                              : "text-galaxy dark:text-slate-100"
                          }`}
                        >
                          {task.title}
                        </button>
                      </td>

                      {showProjectColumn && (
                        <td className="py-3 px-3">
                          {task.project?.name ? (
                            <span className="inline-flex items-center gap-1 text-[11px] font-bold text-planetary dark:text-blue-400">
                              <Folder className="w-3 h-3 shrink-0" />
                              <span className="truncate max-w-[120px]">
                                {task.project.name}
                              </span>
                            </span>
                          ) : (
                            <span className="text-galaxy/35 dark:text-slate-500">—</span>
                          )}
                        </td>
                      )}

                      <td
                        className="py-3 px-3"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {canEdit ? (
                          <select
                            value={wf}
                            disabled={busyTaskId === task.id}
                            aria-label={tr("Ubah status workflow", "Change workflow state")}
                            onChange={(e) =>
                              void handleInlineWorkflowChange(
                                task.id,
                                e.target.value as WorkflowState
                              )
                            }
                            className={`rounded-lg px-2 py-1 text-[11px] font-extrabold outline-none cursor-pointer border border-transparent focus:border-planetary ${getWorkflowBadgeClass(wf)}`}
                          >
                            {WORKFLOW_OPTIONS.map((opt) => (
                              <option
                                key={opt}
                                value={opt}
                                className="bg-white dark:bg-slate-900 text-galaxy dark:text-slate-100"
                              >
                                {getWorkflowLabel(opt, lang)}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span
                            className={`inline-block rounded-lg px-2 py-1 text-[11px] font-extrabold ${getWorkflowBadgeClass(wf)}`}
                          >
                            {getWorkflowLabel(wf, lang)}
                          </span>
                        )}
                      </td>

                      <td
                        className="py-3 px-3"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {canEdit ? (
                          <select
                            value={task.quadrant}
                            disabled={busyTaskId === task.id}
                            aria-label={tr("Ubah kuadran", "Change quadrant")}
                            onChange={(e) =>
                              void handleInlineQuadrantChange(
                                task.id,
                                e.target.value
                              )
                            }
                            className={`rounded-lg px-2 py-1 text-[11px] font-extrabold outline-none cursor-pointer ${getQuadrantBadgeClass(task.quadrant)}`}
                          >
                            {QUADRANT_OPTIONS.map((q) => (
                              <option
                                key={q}
                                value={q}
                                className="bg-white dark:bg-slate-900 text-galaxy dark:text-slate-100"
                              >
                                {q}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span
                            className={`inline-block rounded-lg px-2 py-1 text-[11px] font-extrabold ${getQuadrantBadgeClass(task.quadrant)}`}
                          >
                            {task.quadrant}
                          </span>
                        )}
                      </td>

                      <td className="py-3 px-3">
                        {person ? (
                          <div className="flex items-center gap-1.5">
                            <span className="w-5 h-5 rounded-full bg-planetary/15 dark:bg-blue-900/60 text-planetary dark:text-blue-300 text-[10px] font-extrabold inline-flex items-center justify-center shrink-0">
                              {(person.name || "?").charAt(0).toUpperCase()}
                            </span>
                            <span className="font-semibold text-galaxy/80 dark:text-slate-200 truncate max-w-[110px]">
                              {person.name || tr("Anggota", "Member")}
                            </span>
                          </div>
                        ) : (
                          <span className="text-galaxy/35 dark:text-slate-500">—</span>
                        )}
                      </td>

                      <td className="py-3 px-3">
                        {task.milestone?.title ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-purple-50 dark:bg-purple-950/50 text-purple-700 dark:text-purple-300 font-bold text-[11px] max-w-[130px] truncate">
                            <Flag className="w-3 h-3 shrink-0" />
                            <span className="truncate">{task.milestone.title}</span>
                          </span>
                        ) : (
                          <span className="text-galaxy/35 dark:text-slate-500">—</span>
                        )}
                      </td>

                      <td className="py-3 px-3 whitespace-nowrap">
                        {dueObj ? (
                          <span
                            className={`font-bold ${
                              isOverdue
                                ? "text-red-600 dark:text-red-400"
                                : "text-galaxy/75 dark:text-slate-300"
                            }`}
                          >
                            {dueObj.toLocaleDateString(locale, {
                              day: "numeric",
                              month: "short",
                              year: "numeric",
                            })}
                          </span>
                        ) : (
                          <span className="text-galaxy/35 dark:text-slate-500">—</span>
                        )}
                      </td>

                      <td className="py-3 px-3 whitespace-nowrap">
                        {totalSub > 0 ? (
                          <span className="inline-flex items-center gap-1 font-bold text-galaxy/70 dark:text-slate-300">
                            <CheckSquare className="w-3.5 h-3.5 text-emerald-500" />
                            {doneSub}/{totalSub}
                          </span>
                        ) : (
                          <span className="text-galaxy/35 dark:text-slate-500">—</span>
                        )}
                      </td>

                      <td className="py-3 px-3 whitespace-nowrap">
                        {task.recurrenceRule && task.recurrenceRule !== "NONE" ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 font-bold text-[10px]">
                            <Repeat className="w-3 h-3" />
                            {task.recurrenceRule}
                          </span>
                        ) : (
                          <span className="text-galaxy/35 dark:text-slate-500">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
