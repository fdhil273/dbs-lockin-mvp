"use client";

import { useState, useEffect, useTransition, useMemo, useCallback } from "react";
import {
  Flame,
  CalendarDays,
  Users,
  Ban,
  Plus,
  CheckCircle2,
  Edit,
  Trash2,
  Folder,
  X,
  Search,
  Loader2,
  Calendar,
  LayoutGrid,
  Columns3,
  Table2,
  RotateCcw,
  MessageSquare,
  CheckSquare,
} from "lucide-react";
import {
  createTask,
  getTasks,
  toggleTaskStatus,
  deleteTask as deleteTaskAction,
  editTask,
  getProjects,
  moveTask,
  getProjectMembers,
} from "@/app/actions/task";
import { useAppPrefs } from "@/components/AppPreferencesProvider";
import TaskDetailDrawer, {
  type PMTask,
  type PMMember,
  type WorkflowState,
  WORKFLOW_OPTIONS,
  QUADRANT_OPTIONS,
  normalizeTaskWorkflow,
  getWorkflowLabel,
  getWorkflowBadgeClass,
} from "@/components/TaskDetailDrawer";
import ProjectKanbanBoard from "@/components/ProjectKanbanBoard";
import ProjectTableView from "@/components/ProjectTableView";

type TaskViewMode = "matrix" | "kanban" | "table";

interface ProjectOption {
  id: string;
  name: string;
}

export default function TaskMatrixPage() {
  const { lang, t } = useAppPrefs();
  const tr = useCallback(
    (idText: string, enText: string) => (lang === "en" ? enText : idText),
    [lang]
  );
  const locale = lang === "en" ? "en-US" : "id-ID";

  const [tasks, setTasks] = useState<PMTask[]>([]);
  const [projects, setProjects] = useState<ProjectOption[]>([]);

  const [isPending, startTransition] = useTransition();
  const [isLoadingFetch, setIsLoadingFetch] = useState(true);

  // View Switcher & Structured Filters (PM-02, PM-10)
  const [viewMode, setViewMode] = useState<TaskViewMode>("matrix");
  const [searchTerm, setSearchTerm] = useState("");
  const [filterWorkflow, setFilterWorkflow] = useState("ALL");
  const [filterProjectId, setFilterProjectId] = useState("ALL");
  const [filterQuadrant, setFilterQuadrant] = useState("ALL");

  // TaskDetailDrawer
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [drawerMembers, setDrawerMembers] = useState<PMMember[]>([]);

  // Modal Add/Edit
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formData, setFormData] = useState<{
    title: string;
    quad: string;
    dueDate: string;
    projectId: string;
    assigneeId: string;
    workflowState: WorkflowState;
  }>({
    title: "",
    quad: "Q1",
    dueDate: "",
    projectId: "",
    assigneeId: "",
    workflowState: "TODO",
  });
  const [anggota, setAnggota] = useState<PMMember[]>([]);

  const fetchData = useCallback(async (showSpinner = true) => {
    if (showSpinner) setIsLoadingFetch(true);
    try {
      const [tasksData, projectsData] = await Promise.all([
        getTasks(),
        getProjects(),
      ]);
      const onlyTasks = (tasksData as PMTask[]).filter(
        (item) =>
          item.type === "TASK" || item.type === null || item.type === undefined
      );
      setTasks(onlyTasks);
      setProjects(projectsData as ProjectOption[]);
    } finally {
      setIsLoadingFetch(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const loadInitial = async () => {
      try {
        const [tasksData, projectsData] = await Promise.all([
          getTasks(),
          getProjects(),
        ]);
        if (cancelled) return;
        const onlyTasks = (tasksData as PMTask[]).filter(
          (item) =>
            item.type === "TASK" || item.type === null || item.type === undefined
        );
        setTasks(onlyTasks);
        setProjects(projectsData as ProjectOption[]);
      } finally {
        if (!cancelled) setIsLoadingFetch(false);
      }
    };
    void loadInitial();
    return () => {
      cancelled = true;
    };
  }, []);

  // Escape dismissal for Add/Edit modal
  useEffect(() => {
    if (!isModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setIsModalOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isModalOpen]);

  const selectedTask = useMemo(
    () => tasks.find((item) => item.id === selectedTaskId) ?? null,
    [tasks, selectedTaskId]
  );

  // Load project members when opening a project task in TaskDetailDrawer
  useEffect(() => {
    const pid = selectedTask?.projectId;
    if (!pid) return;
    let cancelled = false;
    getProjectMembers(pid)
      .then((rows) => {
        if (!cancelled) setDrawerMembers(rows as PMMember[]);
      })
      .catch(() => {
        if (!cancelled) setDrawerMembers([]);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedTask?.projectId]);

  const activeDrawerMembers = selectedTask?.projectId ? drawerMembers : [];

  const filteredTasks = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return tasks.filter((item) => {
      if (item.type === "EVENT") return false;
      if (q && !item.title.toLowerCase().includes(q)) return false;
      const wf = normalizeTaskWorkflow(item);
      if (filterWorkflow !== "ALL" && wf !== filterWorkflow) return false;
      if (filterQuadrant !== "ALL" && item.quadrant !== filterQuadrant)
        return false;
      if (filterProjectId === "STANDALONE" && item.projectId) return false;
      if (
        filterProjectId !== "ALL" &&
        filterProjectId !== "STANDALONE" &&
        item.projectId !== filterProjectId
      ) {
        return false;
      }
      return true;
    });
  }, [tasks, searchTerm, filterWorkflow, filterQuadrant, filterProjectId]);

  const hasActiveFilters =
    Boolean(searchTerm.trim()) ||
    filterWorkflow !== "ALL" ||
    filterProjectId !== "ALL" ||
    filterQuadrant !== "ALL";

  const handleDrop = async (id: string, quad: string) => {
    if (!id) return;
    setTasks((prev) =>
      prev.map((item) => (item.id === id ? { ...item, quadrant: quad } : item))
    );
    try {
      await moveTask(id, quad);
    } finally {
      await fetchData(false);
    }
  };

  const muatAnggota = async (projectId: string) => {
    if (!projectId) {
      setAnggota([]);
      return;
    }
    const a = await getProjectMembers(projectId);
    setAnggota(a as PMMember[]);
  };

  const openAddModal = (quad = "Q1", defaultWf: WorkflowState = "TODO") => {
    setEditingId(null);
    setFormData({
      title: "",
      quad,
      dueDate: "",
      projectId: filterProjectId !== "ALL" && filterProjectId !== "STANDALONE" ? filterProjectId : "",
      assigneeId: "",
      workflowState: defaultWf,
    });
    if (filterProjectId !== "ALL" && filterProjectId !== "STANDALONE") {
      void muatAnggota(filterProjectId);
    } else {
      setAnggota([]);
    }
    setIsModalOpen(true);
  };

  const openEditModal = (task: PMTask) => {
    setEditingId(task.id);
    let formattedDate = "";
    if (task.dueDate) {
      const d = new Date(task.dueDate);
      formattedDate = new Date(d.getTime() - d.getTimezoneOffset() * 60000)
        .toISOString()
        .split("T")[0];
    }
    setFormData({
      title: task.title,
      quad: task.quadrant,
      dueDate: formattedDate,
      projectId: task.projectId || "",
      assigneeId: task.assigneeId || "",
      workflowState: normalizeTaskWorkflow(task),
    });
    void muatAnggota(task.projectId || "");
    setIsModalOpen(true);
  };

  const saveTask = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.title.trim()) return;

    startTransition(async () => {
      if (editingId) {
        await editTask(
          editingId,
          formData.title,
          formData.quad,
          formData.dueDate,
          formData.projectId,
          "TASK",
          undefined,
          undefined,
          formData.assigneeId,
          { workflowState: formData.workflowState }
        );
      } else {
        await createTask(
          formData.title,
          formData.quad,
          formData.dueDate,
          formData.projectId,
          "TASK",
          undefined,
          undefined,
          formData.assigneeId,
          { workflowState: formData.workflowState }
        );
      }
      await fetchData(false);
      setIsModalOpen(false);
    });
  };

  const handleDelete = (id: string) => {
    if (confirm(t("task.confirmDelete"))) {
      startTransition(async () => {
        await deleteTaskAction(id);
        if (selectedTaskId === id) setSelectedTaskId(null);
        await fetchData(false);
      });
    }
  };

  const handleToggle = (id: string, currentStatus: string) => {
    startTransition(async () => {
      await toggleTaskStatus(id, currentStatus);
      await fetchData(false);
    });
  };

  const renderTaskCard = (task: PMTask) => {
    const wf = normalizeTaskWorkflow(task);
    const isDone = task.status === "DONE" || wf === "DONE";
    const displayDate = task.dueDate
      ? new Date(task.dueDate).toLocaleDateString(locale, {
          day: "numeric",
          month: "short",
        })
      : null;
    const subTotal =
      (task.subtasks?.length ?? 0) + (task.checklistItems?.length ?? 0);
    const subDone =
      (task.subtasks?.filter(
        (s) => s.status === "DONE" || s.workflowState === "DONE"
      ).length ?? 0) +
      (task.checklistItems?.filter((c) => c.done).length ?? 0);
    const commentsCount = task.commentsCount ?? task._count?.comments ?? 0;

    return (
      <div
        key={task.id}
        draggable
        data-id={task.id}
        onDragStart={(e) => e.dataTransfer.setData("text/plain", task.id)}
        onClick={() => setSelectedTaskId(task.id)}
        className={`bg-[#F8F9FB] dark:bg-slate-800/80 rounded-xl p-4 mb-3 border border-transparent dark:border-slate-700/60 hover:border-venus/50 dark:hover:border-slate-600 hover:bg-white dark:hover:bg-slate-800 transition-all group flex justify-between items-start shrink-0 cursor-pointer ${
          isPending ? "opacity-50" : ""
        }`}
      >
        <div className="min-w-0 flex-1 pr-2">
          <div className="flex flex-wrap items-center gap-1.5 mb-1.5">
            <span
              className={`text-[10px] font-extrabold px-2 py-0.5 rounded-md ${getWorkflowBadgeClass(wf)}`}
            >
              {getWorkflowLabel(wf, lang)}
            </span>
          </div>
          <h4
            className={`font-bold text-sm mb-2 break-words ${
              isDone
                ? "text-galaxy/40 dark:text-slate-500 line-through"
                : "text-galaxy dark:text-slate-100"
            }`}
          >
            {task.title}
          </h4>
          {task.assignee?.name && (
            <p className="text-[10px] font-bold text-planetary dark:text-blue-400 -mt-1 mb-2">
              👤 {task.assignee.name}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-3">
            {displayDate && (
              <div className="flex items-center gap-1 text-[11px] font-semibold text-galaxy/55 dark:text-slate-400">
                <Calendar className="w-3 h-3" /> {displayDate}
              </div>
            )}
            {task.project && (
              <div className="flex items-center gap-1 text-[11px] font-semibold text-planetary dark:text-blue-400">
                <Folder className="w-3 h-3" fill="currentColor" />{" "}
                {task.project.name}
              </div>
            )}
            {subTotal > 0 && (
              <div className="flex items-center gap-1 text-[11px] font-semibold text-galaxy/55 dark:text-slate-400">
                <CheckSquare className="w-3 h-3" /> {subDone}/{subTotal}
              </div>
            )}
            {commentsCount > 0 && (
              <div className="flex items-center gap-1 text-[11px] font-semibold text-galaxy/55 dark:text-slate-400">
                <MessageSquare className="w-3 h-3" /> {commentsCount}
              </div>
            )}
          </div>
        </div>
        <div
          className="flex items-center gap-2 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity shrink-0"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => handleToggle(task.id, task.status)}
            aria-label={
              isDone
                ? tr("Tandai belum selesai", "Mark incomplete")
                : tr("Tandai selesai", "Mark done")
            }
            className="text-emerald-500 hover:scale-110 transition-transform cursor-pointer"
          >
            <CheckCircle2 className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => openEditModal(task)}
            aria-label={tr("Edit tugas", "Edit task")}
            className="text-galaxy/40 dark:text-slate-400 hover:text-planetary dark:hover:text-blue-400 hover:scale-110 transition-transform cursor-pointer"
          >
            <Edit className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => handleDelete(task.id)}
            aria-label={tr("Hapus tugas", "Delete task")}
            className="text-red-500 hover:scale-110 transition-transform cursor-pointer"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      </div>
    );
  };

  const quadrants = [
    {
      key: "Q1",
      title: t("task.q1Header"),
      sub: t("task.q1Sub"),
      color: "text-red-600 dark:text-red-400",
      subColor: "text-red-400/80 dark:text-red-300/75",
      hoverColor: "hover:text-red-600 dark:hover:text-red-400",
      Icon: Flame,
    },
    {
      key: "Q2",
      title: t("task.q2Header"),
      sub: t("task.q2Sub"),
      color: "text-sky-600 dark:text-sky-400",
      subColor: "text-sky-400/80 dark:text-sky-300/75",
      hoverColor: "hover:text-sky-600 dark:hover:text-sky-400",
      Icon: CalendarDays,
    },
    {
      key: "Q3",
      title: t("task.q3Header"),
      sub: t("task.q3Sub"),
      color: "text-amber-500 dark:text-amber-400",
      subColor: "text-amber-400/80 dark:text-amber-300/75",
      hoverColor: "hover:text-amber-500 dark:hover:text-amber-400",
      Icon: Users,
    },
    {
      key: "Q4",
      title: t("task.q4Header"),
      sub: t("task.q4Sub"),
      color: "text-slate-500 dark:text-slate-300",
      subColor: "text-slate-400 dark:text-slate-400",
      hoverColor: "hover:text-slate-500 dark:hover:text-slate-200",
      Icon: Ban,
    },
  ];

  const siblingTasksForDrawer = useMemo(() => {
    if (!selectedTask) return [];
    if (selectedTask.projectId) {
      return tasks.filter((item) => item.projectId === selectedTask.projectId);
    }
    return tasks.filter((item) => !item.projectId);
  }, [selectedTask, tasks]);

  return (
    <div className="p-6 md:p-8 min-h-screen max-w-7xl mx-auto flex flex-col relative">
      {/* Header + View Switcher + Add Task */}
      <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center mb-5 gap-4 shrink-0">
        <div>
          <h1 className="text-3xl font-extrabold text-galaxy dark:text-slate-100 mb-1">
            {t("task.title")}
          </h1>
          <p className="text-galaxy/60 dark:text-slate-400 text-sm">
            {t("task.subtitle")}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 w-full lg:w-auto">
          {/* View Switcher */}
          <div
            className="inline-flex rounded-xl border border-venus/50 dark:border-slate-700 bg-white dark:bg-[#111827] p-1 shadow-xs"
            role="tablist"
            aria-label={tr("Tampilan Tugas", "Task View Switcher")}
          >
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === "matrix"}
              onClick={() => setViewMode("matrix")}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-extrabold transition-colors cursor-pointer ${
                viewMode === "matrix"
                  ? "bg-planetary dark:bg-blue-600 text-white"
                  : "text-galaxy/70 dark:text-slate-300 hover:bg-venus/20 dark:hover:bg-slate-800"
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              {tr("Matriks", "Matrix")}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === "kanban"}
              onClick={() => setViewMode("kanban")}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-extrabold transition-colors cursor-pointer ${
                viewMode === "kanban"
                  ? "bg-planetary dark:bg-blue-600 text-white"
                  : "text-galaxy/70 dark:text-slate-300 hover:bg-venus/20 dark:hover:bg-slate-800"
              }`}
            >
              <Columns3 className="w-3.5 h-3.5" />
              {tr("Kanban", "Kanban")}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === "table"}
              onClick={() => setViewMode("table")}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-extrabold transition-colors cursor-pointer ${
                viewMode === "table"
                  ? "bg-planetary dark:bg-blue-600 text-white"
                  : "text-galaxy/70 dark:text-slate-300 hover:bg-venus/20 dark:hover:bg-slate-800"
              }`}
            >
              <Table2 className="w-3.5 h-3.5" />
              {tr("Tabel", "Table")}
            </button>
          </div>

          <button
            type="button"
            onClick={() => openAddModal("Q1")}
            className="bg-planetary dark:bg-blue-600 text-white px-5 py-2.5 rounded-xl font-bold text-sm hover:bg-galaxy dark:hover:bg-blue-500 transition-colors flex items-center shadow-md whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-4 h-4 mr-2" /> {t("task.newTask")}
          </button>
        </div>
      </div>

      {/* Structured Filter Chips Bar (PM-10) */}
      <div className="mb-5 shrink-0 rounded-2xl border border-venus/40 dark:border-slate-800 bg-white dark:bg-[#111827] p-3.5 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-galaxy/40 dark:text-slate-400" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder={t("task.searchPlaceholder")}
              className="w-full bg-[#F8F9FB] dark:bg-slate-800 border border-venus/50 dark:border-slate-700 rounded-xl pl-9 pr-3 py-2 text-xs font-medium text-galaxy dark:text-slate-100 placeholder:text-gray-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-planetary dark:focus:border-blue-500"
            />
          </div>

          <select
            value={filterProjectId}
            onChange={(e) => setFilterProjectId(e.target.value)}
            aria-label={tr("Filter berdasarkan project", "Filter by project")}
            className="rounded-xl border border-venus/50 dark:border-slate-700 bg-[#F8F9FB] dark:bg-slate-800 px-3 py-2 text-xs font-bold text-galaxy dark:text-slate-100"
          >
            <option value="ALL">{tr("Semua Project", "All Projects")}</option>
            <option value="STANDALONE">{t("common.standalone")}</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          <select
            value={filterWorkflow}
            onChange={(e) => setFilterWorkflow(e.target.value)}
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

          {hasActiveFilters && (
            <button
              type="button"
              onClick={() => {
                setSearchTerm("");
                setFilterWorkflow("ALL");
                setFilterProjectId("ALL");
                setFilterQuadrant("ALL");
              }}
              className="inline-flex items-center gap-1 px-3 py-2 rounded-xl border border-venus/50 dark:border-slate-700 text-xs font-bold text-galaxy/65 dark:text-slate-300 hover:bg-venus/20 dark:hover:bg-slate-800 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              {tr("Reset", "Reset")}
            </button>
          )}
        </div>

        {/* Quadrant Quick Filter Chips */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-bold text-galaxy/50 dark:text-slate-400 mr-1">
            {tr("Kuadran:", "Quadrant:")}
          </span>
          {(["ALL", ...QUADRANT_OPTIONS] as const).map((q) => {
            const active = filterQuadrant === q;
            return (
              <button
                key={q}
                type="button"
                onClick={() => setFilterQuadrant(q)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold transition-colors cursor-pointer border ${
                  active
                    ? "bg-planetary dark:bg-blue-600 text-white border-planetary dark:border-blue-600"
                    : "bg-[#F8F9FB] dark:bg-slate-800 text-galaxy/70 dark:text-slate-300 border-venus/40 dark:border-slate-700 hover:border-planetary/50"
                }`}
              >
                {q === "ALL" ? tr("Semua", "All") : q}
              </button>
            );
          })}
          <span className="ml-auto text-[11px] font-bold text-galaxy/45 dark:text-slate-400">
            {filteredTasks.length} {tr("tugas", "tasks")}
          </span>
        </div>
      </div>

      {/* PENJELASAN MATRIKS (Only in Matrix View) */}
      {viewMode === "matrix" && (
        <div className="mb-5 shrink-0 rounded-2xl border border-venus/40 dark:border-slate-800 bg-white dark:bg-[#111827] shadow-sm overflow-hidden">
          <details className="group">
            <summary className="cursor-pointer select-none px-5 py-3 flex items-center justify-between gap-3">
              <span className="text-sm font-extrabold text-galaxy dark:text-slate-100">
                {t("task.howTitle")}
              </span>
              <span className="text-[11px] font-bold text-galaxy/45 dark:text-slate-400 group-open:hidden">
                {t("task.howOpen")}
              </span>
              <span className="text-[11px] font-bold text-galaxy/45 dark:text-slate-400 hidden group-open:inline">
                {t("task.howClose")}
              </span>
            </summary>
            <div className="px-5 pb-5 grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="rounded-xl p-3 border border-red-100 dark:border-red-900/40 bg-red-50/60 dark:bg-red-950/30">
                <p className="text-xs font-extrabold text-red-700 dark:text-red-300">
                  {t("task.q1GuideTitle")}
                </p>
                <p className="text-[11px] text-red-900/75 dark:text-red-200/80 mt-1">
                  {t("task.q1GuideDesc")}
                </p>
              </div>
              <div className="rounded-xl p-3 border border-sky-100 dark:border-sky-900/40 bg-sky-50/60 dark:bg-sky-950/30">
                <p className="text-xs font-extrabold text-sky-700 dark:text-sky-300">
                  {t("task.q2GuideTitle")}
                </p>
                <p className="text-[11px] text-sky-900/75 dark:text-sky-200/80 mt-1">
                  {t("task.q2GuideDesc")}
                </p>
              </div>
              <div className="rounded-xl p-3 border border-amber-100 dark:border-amber-900/40 bg-amber-50/60 dark:bg-amber-950/30">
                <p className="text-xs font-extrabold text-amber-700 dark:text-amber-300">
                  {t("task.q3GuideTitle")}
                </p>
                <p className="text-[11px] text-amber-900/75 dark:text-amber-200/80 mt-1">
                  {t("task.q3GuideDesc")}
                </p>
              </div>
              <div className="rounded-xl p-3 border border-gray-200 dark:border-slate-700 bg-gray-50 dark:bg-slate-800/70">
                <p className="text-xs font-extrabold text-gray-700 dark:text-slate-200">
                  {t("task.q4GuideTitle")}
                </p>
                <p className="text-[11px] text-gray-600 dark:text-slate-400 mt-1">
                  {t("task.q4GuideDesc")}
                </p>
              </div>
              <p className="md:col-span-2 text-[11px] text-galaxy/55 dark:text-slate-400">
                {t("task.howFooterPrefix")}
                <b>{t("task.howFooterBold")}</b>
                {t("task.howFooterSuffix")}
              </p>
            </div>
          </details>
        </div>
      )}

      {/* MAIN CONTENT AREA */}
      {isLoadingFetch ? (
        <div className="flex-1 flex items-center justify-center py-20">
          <Loader2 className="w-8 h-8 text-planetary dark:text-blue-400 animate-spin" />
        </div>
      ) : viewMode === "matrix" ? (
        <div className="flex-1 grid grid-cols-1 md:grid-cols-2 gap-6 min-h-0 pb-6">
          {quadrants.map(({ key, title, sub, color, subColor, hoverColor, Icon }) => {
            const quadTasks = filteredTasks.filter(
              (item) => item.quadrant === key
            );
            return (
              <div
                key={key}
                data-quad={key}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  void handleDrop(e.dataTransfer.getData("text/plain"), key);
                }}
                className="bg-white dark:bg-[#111827] rounded-3xl p-6 shadow-sm border border-venus/30 dark:border-slate-800 flex flex-col min-h-[280px] max-h-[520px]"
              >
                <div className="flex items-center justify-between border-b border-dashed border-venus/50 dark:border-slate-700 pb-4 mb-4 shrink-0">
                  <div className={`flex items-center gap-2 ${color}`}>
                    <Icon className="w-5 h-5" strokeWidth={2.5} />
                    <div>
                      <h2 className="font-extrabold text-sm tracking-wide">
                        {title}
                      </h2>
                      <p className={`text-[10px] font-bold mt-0.5 ${subColor}`}>
                        {sub}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => openAddModal(key)}
                    aria-label={tr(`Tambah tugas di ${key}`, `Add task in ${key}`)}
                    className={`text-galaxy/35 dark:text-slate-500 ${hoverColor} cursor-pointer`}
                  >
                    <Plus className="w-5 h-5" />
                  </button>
                </div>
                <div className="flex-1 overflow-y-auto pr-2 custom-scrollbar min-h-0">
                  {quadTasks.length === 0 && (
                    <p className="text-xs font-bold text-galaxy/35 dark:text-slate-500 text-center mt-10">
                      {t("task.empty")}
                    </p>
                  )}
                  {quadTasks.map((item) => renderTaskCard(item))}
                </div>
              </div>
            );
          })}
        </div>
      ) : viewMode === "kanban" ? (
        <div className="pb-8">
          <ProjectKanbanBoard
            tasks={filteredTasks}
            showProjectBadge
            canEdit
            onSelectTask={(task) => setSelectedTaskId(task.id)}
            onUpdated={() => fetchData(false)}
            onAddTask={(wf) => openAddModal("Q1", wf ?? "TODO")}
          />
        </div>
      ) : (
        <div className="pb-8">
          <ProjectTableView
            tasks={filteredTasks}
            showProjectColumn
            hideFilterBar
            canEdit
            onSelectTask={(task) => setSelectedTaskId(task.id)}
            onUpdated={() => fetchData(false)}
          />
        </div>
      )}

      {/* TASK DETAIL DRAWER */}
      <TaskDetailDrawer
        task={selectedTask}
        isOpen={Boolean(selectedTask)}
        onClose={() => setSelectedTaskId(null)}
        onUpdated={() => fetchData(false)}
        members={activeDrawerMembers}
        siblingTasks={siblingTasksForDrawer}
        canEdit
      />

      {/* ADD / EDIT TASK MODAL */}
      {isModalOpen && (
        <div
          className="fixed inset-0 bg-galaxy/50 dark:bg-black/75 backdrop-blur-sm flex items-center justify-center z-50 p-4"
          onClick={() => setIsModalOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label={editingId ? t("task.modalEdit") : t("task.modalNew")}
        >
          <div
            className="bg-white dark:bg-[#111827] border border-venus/40 dark:border-slate-800 w-full max-w-md rounded-3xl shadow-2xl overflow-hidden relative pt-12 pb-6 px-8"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setIsModalOpen(false)}
              aria-label={tr("Tutup modal", "Close modal")}
              className="absolute top-5 right-5 text-galaxy/40 dark:text-slate-400 hover:text-red-500 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
            <h3 className="font-extrabold text-galaxy dark:text-slate-100 text-lg text-center mb-6">
              {editingId ? t("task.modalEdit") : t("task.modalNew")}
            </h3>

            <form onSubmit={saveTask} className="space-y-5">
              <div>
                <label className="block text-xs font-bold text-galaxy/75 dark:text-slate-300 mb-1.5 text-center">
                  {t("task.fieldName")}
                </label>
                <input
                  type="text"
                  autoFocus
                  required
                  value={formData.title}
                  onChange={(e) =>
                    setFormData({ ...formData, title: e.target.value })
                  }
                  className="w-full bg-white dark:bg-slate-800 border border-venus/50 dark:border-slate-700 rounded-xl px-4 py-3 text-sm text-galaxy dark:text-slate-100 focus:ring-2 focus:ring-planetary/50 dark:focus:ring-blue-500/50 focus:outline-none text-center font-medium"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-galaxy/75 dark:text-slate-300 mb-1.5 text-center">
                    {t("task.fieldDeadline")}
                  </label>
                  <input
                    type="date"
                    value={formData.dueDate}
                    onChange={(e) =>
                      setFormData({ ...formData, dueDate: e.target.value })
                    }
                    className="w-full bg-white dark:bg-slate-800 border border-venus/50 dark:border-slate-700 rounded-xl px-4 py-3 text-sm focus:ring-2 focus:ring-planetary/50 focus:outline-none text-galaxy/85 dark:text-slate-100 text-center"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-galaxy/75 dark:text-slate-300 mb-1.5 text-center">
                    {t("task.fieldQuadrant")}
                  </label>
                  <select
                    value={formData.quad}
                    onChange={(e) =>
                      setFormData({ ...formData, quad: e.target.value })
                    }
                    className="w-full bg-white dark:bg-slate-800 border border-venus/50 dark:border-slate-700 rounded-xl px-4 py-3 text-sm text-galaxy dark:text-slate-100 focus:ring-2 focus:ring-planetary/50 focus:outline-none appearance-none text-center"
                  >
                    <option value="Q1">Q1 (Do First)</option>
                    <option value="Q2">Q2 (Schedule)</option>
                    <option value="Q3">Q3 (Delegate)</option>
                    <option value="Q4">Q4 (Eliminate)</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-galaxy/75 dark:text-slate-300 mb-1.5 text-center">
                  {t("task.fieldProject")}
                </label>
                <select
                  value={formData.projectId}
                  onChange={(e) => {
                    setFormData({
                      ...formData,
                      projectId: e.target.value,
                      assigneeId: "",
                    });
                    void muatAnggota(e.target.value);
                  }}
                  className="w-full bg-white dark:bg-slate-800 border border-venus/50 dark:border-slate-700 rounded-xl px-4 py-3 text-sm text-galaxy dark:text-slate-100 focus:ring-2 focus:ring-planetary/50 focus:outline-none appearance-none text-center"
                >
                  <option value="">{t("common.standalone")}</option>
                  {projects.map((proj) => (
                    <option key={proj.id} value={proj.id}>
                      {proj.name}
                    </option>
                  ))}
                </select>
              </div>

              {formData.projectId && (
                <div>
                  <label className="block text-xs font-bold text-galaxy/75 dark:text-slate-300 mb-1.5 text-center">
                    {t("common.assignedTo")}
                  </label>
                  <select
                    value={formData.assigneeId}
                    onChange={(e) =>
                      setFormData({ ...formData, assigneeId: e.target.value })
                    }
                    disabled={!formData.projectId}
                    className="w-full bg-white dark:bg-slate-800 border border-venus/50 dark:border-slate-700 rounded-xl px-4 py-3 text-sm text-galaxy dark:text-slate-100 focus:ring-2 focus:ring-planetary/50 focus:outline-none appearance-none text-center disabled:opacity-50"
                  >
                    <option value="">
                      {formData.projectId
                        ? t("common.unassigned")
                        : t("common.chooseProjectFirst")}
                    </option>
                    {anggota.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name || tr("Anggota", "Member")}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="pt-2">
                <button
                  type="submit"
                  disabled={isPending}
                  className="w-full bg-planetary dark:bg-blue-600 text-white py-3.5 rounded-xl font-bold text-sm hover:bg-galaxy dark:hover:bg-blue-500 transition-colors shadow-md flex items-center justify-center cursor-pointer"
                >
                  {isPending ? (
                    <Loader2 className="w-5 h-5 mr-2 animate-spin" />
                  ) : null}
                  {editingId ? t("common.saveChanges") : t("task.saveTask")}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
