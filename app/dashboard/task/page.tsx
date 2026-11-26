"use client";

import { useState, useEffect, useTransition } from "react";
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

export default function TaskMatrixPage() {
  const { lang, t } = useAppPrefs();
  const locale = lang === "en" ? "en-US" : "id-ID";

  const [tasks, setTasks] = useState<any[]>([]);
  const [projects, setProjects] = useState<any[]>([]);

  const [isPending, startTransition] = useTransition();
  const [isLoadingFetch, setIsLoadingFetch] = useState(true);

  const [searchTerm, setSearchTerm] = useState("");
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  const [formData, setFormData] = useState({
    title: "",
    quad: "Q1",
    dueDate: "",
    projectId: "",
    assigneeId: "",
  });
  const [anggota, setAnggota] = useState<{ id: string; name: string }[]>([]);

  const fetchData = async () => {
    setIsLoadingFetch(true);
    const [tasksData, projectsData] = await Promise.all([getTasks(), getProjects()]);
    const onlyTasks = tasksData.filter(
      (item: any) => item.type === "TASK" || item.type === null || item.type === undefined
    );
    setTasks(onlyTasks);
    setProjects(projectsData);
    setIsLoadingFetch(false);
  };

  useEffect(() => {
    fetchData();
  }, []);

  const filteredTasks = tasks.filter(
    (item) => item.title.toLowerCase().includes(searchTerm.toLowerCase()) && item.type !== "EVENT"
  );

  const handleDrop = async (id: string, quad: string) => {
    if (!id) return;
    setTasks((prev: any[]) => prev.map((item) => (item.id === id ? { ...item, quadrant: quad } : item)));
    try {
      await moveTask(id, quad);
    } finally {
      await fetchData();
    }
  };

  const muatAnggota = async (projectId: string) => {
    if (!projectId) {
      setAnggota([]);
      return;
    }
    const a = await getProjectMembers(projectId);
    setAnggota(a as any);
  };

  const openAddModal = (quad = "Q1") => {
    setEditingId(null);
    setFormData({ title: "", quad, dueDate: "", projectId: "", assigneeId: "" });
    setAnggota([]);
    setIsModalOpen(true);
  };

  const openEditModal = (task: any) => {
    setEditingId(task.id);
    let formattedDate = "";
    if (task.dueDate) {
      const d = new Date(task.dueDate);
      formattedDate = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().split("T")[0];
    }
    setFormData({
      title: task.title,
      quad: task.quadrant,
      dueDate: formattedDate,
      projectId: task.projectId || "",
      assigneeId: task.assigneeId || "",
    });
    muatAnggota(task.projectId || "");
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
          formData.assigneeId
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
          formData.assigneeId
        );
      }
      await fetchData();
      setIsModalOpen(false);
    });
  };

  const handleDelete = (id: string) => {
    if (confirm(t("task.confirmDelete"))) {
      startTransition(async () => {
        await deleteTaskAction(id);
        await fetchData();
      });
    }
  };

  const handleToggle = (id: string, currentStatus: string) => {
    startTransition(async () => {
      await toggleTaskStatus(id, currentStatus);
      await fetchData();
    });
  };

  const TaskItem = ({ task }: { task: any }) => {
    const isDone = task.status === "DONE";
    const displayDate = task.dueDate
      ? new Date(task.dueDate).toLocaleDateString(locale, { day: "numeric", month: "short" })
      : null;

    return (
      <div
        draggable
        data-id={task.id}
        onDragStart={(e) => e.dataTransfer.setData("text/plain", task.id)}
        className={`bg-[#F8F9FB] dark:bg-slate-800/80 rounded-xl p-4 mb-3 border border-transparent dark:border-slate-700/60 hover:border-venus/50 dark:hover:border-slate-600 hover:bg-white dark:hover:bg-slate-800 transition-all group flex justify-between items-start shrink-0 ${
          isPending ? "opacity-50" : ""
        }`}
      >
        <div>
          <h4
            className={`font-bold text-sm mb-2 ${
              isDone ? "text-galaxy/40 dark:text-slate-500 line-through" : "text-galaxy dark:text-slate-100"
            }`}
          >
            {task.title}
          </h4>
          {task.assignee?.name && (
            <p className="text-[10px] font-bold text-planetary dark:text-blue-400 -mt-1.5 mb-2">
              👤 {task.assignee.name}
            </p>
          )}
          <div className="flex flex-wrap gap-3">
            {displayDate && (
              <div className="flex items-center gap-1 text-[11px] font-semibold text-galaxy/55 dark:text-slate-400">
                <Calendar className="w-3 h-3" /> {displayDate}
              </div>
            )}
            {task.project && (
              <div className="flex items-center gap-1 text-[11px] font-semibold text-planetary dark:text-blue-400">
                <Folder className="w-3 h-3" fill="currentColor" /> {task.project.name}
              </div>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2 opacity-0 group-hover:opacity-100 transition-opacity">
          <button
            onClick={() => handleToggle(task.id, task.status)}
            className="text-emerald-500 hover:scale-110 transition-transform cursor-pointer"
          >
            <CheckCircle2 className="w-4 h-4" />
          </button>
          <button
            onClick={() => openEditModal(task)}
            className="text-galaxy/40 dark:text-slate-400 hover:text-planetary dark:hover:text-blue-400 hover:scale-110 transition-transform cursor-pointer"
          >
            <Edit className="w-4 h-4" />
          </button>
          <button
            onClick={() => handleDelete(task.id)}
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

  return (
    <div className="p-8 h-[calc(100vh)] max-w-7xl mx-auto flex flex-col relative">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-6 gap-4 shrink-0">
        <div>
          <h1 className="text-3xl font-extrabold text-galaxy dark:text-slate-100 mb-1">
            {t("task.title")}
          </h1>
          <p className="text-galaxy/60 dark:text-slate-400 text-sm">{t("task.subtitle")}</p>
        </div>
        <div className="flex gap-3 w-full md:w-auto">
          <div className="relative w-full md:w-64">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-galaxy/40 dark:text-slate-400" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder={t("task.searchPlaceholder")}
              className="w-full bg-white dark:bg-[#111827] border border-venus/50 dark:border-slate-700 rounded-xl pl-10 pr-4 py-2.5 text-sm text-galaxy dark:text-slate-100 placeholder:text-gray-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-planetary dark:focus:border-blue-500 shadow-sm"
            />
          </div>
          <button
            onClick={() => openAddModal("Q1")}
            className="bg-planetary dark:bg-blue-600 text-white px-5 py-2.5 rounded-xl font-bold text-sm hover:bg-galaxy dark:hover:bg-blue-500 transition-colors flex items-center shadow-md whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-4 h-4 mr-2" /> {t("task.newTask")}
          </button>
        </div>
      </div>

      {/* PENJELASAN MATRIKS */}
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
              <p className="text-xs font-extrabold text-red-700 dark:text-red-300">{t("task.q1GuideTitle")}</p>
              <p className="text-[11px] text-red-900/75 dark:text-red-200/80 mt-1">{t("task.q1GuideDesc")}</p>
            </div>
            <div className="rounded-xl p-3 border border-sky-100 dark:border-sky-900/40 bg-sky-50/60 dark:bg-sky-950/30">
              <p className="text-xs font-extrabold text-sky-700 dark:text-sky-300">{t("task.q2GuideTitle")}</p>
              <p className="text-[11px] text-sky-900/75 dark:text-sky-200/80 mt-1">{t("task.q2GuideDesc")}</p>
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
              <p className="text-[11px] text-gray-600 dark:text-slate-400 mt-1">{t("task.q4GuideDesc")}</p>
            </div>
            <p className="md:col-span-2 text-[11px] text-galaxy/55 dark:text-slate-400">
              {t("task.howFooterPrefix")}
              <b>{t("task.howFooterBold")}</b>
              {t("task.howFooterSuffix")}
            </p>
          </div>
        </details>
      </div>

      {isLoadingFetch ? (
        <div className="flex-1 flex items-center justify-center">
          <Loader2 className="w-8 h-8 text-planetary dark:text-blue-400 animate-spin" />
        </div>
      ) : (
        <div className="flex-1 grid grid-cols-1 md:grid-cols-2 gap-6 min-h-0 pb-4">
          {quadrants.map(({ key, title, sub, color, subColor, hoverColor, Icon }) => {
            const quadTasks = filteredTasks.filter((item) => item.quadrant === key);
            return (
              <div
                key={key}
                data-quad={key}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  handleDrop(e.dataTransfer.getData("text/plain"), key);
                }}
                className="bg-white dark:bg-[#111827] rounded-3xl p-6 shadow-sm border border-venus/30 dark:border-slate-800 flex flex-col h-full min-h-0"
              >
                <div className="flex items-center justify-between border-b border-dashed border-venus/50 dark:border-slate-700 pb-4 mb-4 shrink-0">
                  <div className={`flex items-center gap-2 ${color}`}>
                    <Icon className="w-5 h-5" strokeWidth={2.5} />
                    <h2 className="font-extrabold text-sm tracking-wide">{title}</h2>
                    <p className={`text-[10px] font-bold mt-0.5 ${subColor}`}>{sub}</p>
                  </div>
                  <button
                    onClick={() => openAddModal(key)}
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
                  {quadTasks.map((item) => (
                    <TaskItem key={item.id} task={item} />
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {isModalOpen && (
        <div className="fixed inset-0 bg-galaxy/50 dark:bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-white dark:bg-[#111827] border border-transparent dark:border-slate-800 w-full max-w-md rounded-3xl shadow-2xl overflow-hidden relative pt-12 pb-6 px-8">
            <button
              onClick={() => setIsModalOpen(false)}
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
                  onChange={(e) => setFormData({ ...formData, title: e.target.value })}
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
                    onChange={(e) => setFormData({ ...formData, dueDate: e.target.value })}
                    className="w-full bg-white dark:bg-slate-800 border border-venus/50 dark:border-slate-700 rounded-xl px-4 py-3 text-sm focus:ring-2 focus:ring-planetary/50 focus:outline-none text-galaxy/85 dark:text-slate-100 text-center"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-galaxy/75 dark:text-slate-300 mb-1.5 text-center">
                    {t("task.fieldQuadrant")}
                  </label>
                  <select
                    value={formData.quad}
                    onChange={(e) => setFormData({ ...formData, quad: e.target.value })}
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
                    setFormData({ ...formData, projectId: e.target.value, assigneeId: "" });
                    muatAnggota(e.target.value);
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
                    onChange={(e) => setFormData({ ...formData, assigneeId: e.target.value })}
                    disabled={!formData.projectId}
                    className="w-full bg-white dark:bg-slate-800 border border-venus/50 dark:border-slate-700 rounded-xl px-4 py-3 text-sm text-galaxy dark:text-slate-100 focus:ring-2 focus:ring-planetary/50 focus:outline-none appearance-none text-center disabled:opacity-50"
                  >
                    <option value="">
                      {formData.projectId ? t("common.unassigned") : t("common.chooseProjectFirst")}
                    </option>
                    {anggota.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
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
                  {isPending ? <Loader2 className="w-5 h-5 mr-2 animate-spin" /> : null}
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
