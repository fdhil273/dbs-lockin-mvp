"use client";

import { useState, useEffect, useTransition } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Plus,
  Loader2,
  X,
  CheckCircle2,
  Edit,
  Trash2,
  CalendarDays,
} from "lucide-react";
import {
  getTasks,
  createTask,
  editTask,
  toggleTaskStatus,
  deleteTask,
  getProjectMembers,
} from "@/app/actions/task";
import { getProjects } from "@/app/actions/project";
import { useAppPrefs } from "@/components/AppPreferencesProvider";

export default function JadwalPage() {
  const { lang, t } = useAppPrefs();
  const locale = lang === "en" ? "en-US" : "id-ID";

  const [tasks, setTasks] = useState<any[]>([]);
  const [projects, setProjects] = useState<any[]>([]);
  const [isPending, startTransition] = useTransition();
  const [isLoadingFetch, setIsLoadingFetch] = useState(true);
  const [searchTerm] = useState("");
  const [mode, setMode] = useState<"bulan" | "minggu" | "hari">("bulan");
  const [anggota, setAnggota] = useState<{ id: string; name: string }[]>([]);

  const [currentDate, setCurrentDate] = useState(new Date());
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  const [formData, setFormData] = useState({
    title: "",
    category: "Q2",
    fromDate: "",
    toDate: "",
    note: "",
    type: "TASK",
    projectId: "",
    assigneeId: "",
  });

  const [selectedDayTasks, setSelectedDayTasks] = useState<{ date: string; tasks: any[] } | null>(null);

  const fetchData = async () => {
    setIsLoadingFetch(true);
    const [tasksData, projectsData] = await Promise.all([getTasks(), getProjects()]);
    setTasks(tasksData);
    setProjects(projectsData);
    setIsLoadingFetch(false);
  };

  useEffect(() => {
    fetchData();
  }, []);

  const currentYear = currentDate.getFullYear();
  const currentMonth = currentDate.getMonth();
  const firstDayOfMonth = new Date(currentYear, currentMonth, 1).getDay();
  const daysInMonth = new Date(currentYear, currentMonth + 1, 0).getDate();
  const daysInPrevMonth = new Date(currentYear, currentMonth, 0).getDate();
  const monthNames = t("jadwal.months").split(",");
  const dayNames = t("jadwal.daysShort").split(",");

  const getFormatDate = (y: number, m: number, d: number) =>
    `${y}-${(m + 1).toString().padStart(2, "0")}-${d.toString().padStart(2, "0")}`;

  const extractDateString = (dateVal: any) => {
    if (!dateVal) return "";
    const d = new Date(dateVal);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  };

  const calendarCells = [];
  for (let i = 0; i < firstDayOfMonth; i++) {
    const dayNum = daysInPrevMonth - firstDayOfMonth + i + 1;
    let prevMonth = currentMonth - 1,
      prevYear = currentYear;
    if (prevMonth < 0) {
      prevMonth = 11;
      prevYear--;
    }
    calendarCells.push({
      day: dayNum,
      month: prevMonth,
      year: prevYear,
      isCurrentMonth: false,
      dateStr: getFormatDate(prevYear, prevMonth, dayNum),
    });
  }
  for (let i = 1; i <= daysInMonth; i++) {
    calendarCells.push({
      day: i,
      month: currentMonth,
      year: currentYear,
      isCurrentMonth: true,
      dateStr: getFormatDate(currentYear, currentMonth, i),
    });
  }
  const remainingCells = 42 - calendarCells.length;
  for (let i = 1; i <= remainingCells; i++) {
    let nextMonth = currentMonth + 1,
      nextYear = currentYear;
    if (nextMonth > 11) {
      nextMonth = 0;
      nextYear++;
    }
    calendarCells.push({
      day: i,
      month: nextMonth,
      year: nextYear,
      isCurrentMonth: false,
      dateStr: getFormatDate(nextYear, nextMonth, i),
    });
  }

  const nextMonth = () => setCurrentDate(new Date(currentYear, currentMonth + 1, 1));
  const prevMonth = () => setCurrentDate(new Date(currentYear, currentMonth - 1, 1));
  const goToToday = () => setCurrentDate(new Date());

  const todayStr = getFormatDate(new Date().getFullYear(), new Date().getMonth(), new Date().getDate());

  const validTasks = tasks.filter((item) => item.dueDate);
  const searchedTasks = validTasks.filter((item) =>
    item.title.toLowerCase().includes(searchTerm.toLowerCase())
  );

  const muatAnggota = async (projectId: string) => {
    if (!projectId) {
      setAnggota([]);
      return;
    }
    const a = await getProjectMembers(projectId);
    setAnggota(a as any);
  };

  const openFormModal = (dateStr: string = "", task: any = null) => {
    if (task) {
      setEditingId(task.id);
      const fmt = (dStr: any) => {
        if (!dStr) return "";
        const d = new Date(dStr);
        return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
      };
      setFormData({
        title: task.title,
        category: task.quadrant,
        fromDate: fmt(task.dueDate),
        toDate: fmt(task.endDate),
        note: task.note || "",
        type: task.type || "TASK",
        projectId: task.projectId || "",
        assigneeId: task.assigneeId || "",
      });
      muatAnggota(task.projectId || "");
    } else {
      setEditingId(null);
      setAnggota([]);
      const targetDate = dateStr ? new Date(dateStr) : new Date();
      if (dateStr) targetDate.setHours(9, 0, 0, 0);
      else targetDate.setHours(targetDate.getHours() + 1, 0, 0, 0);
      const tzOffset = targetDate.getTimezoneOffset() * 60000;
      const defaultFrom = new Date(targetDate.getTime() - tzOffset).toISOString().slice(0, 16);
      setFormData({
        title: "",
        category: "Q2",
        fromDate: defaultFrom,
        toDate: "",
        note: "",
        type: "TASK",
        projectId: "",
        assigneeId: "",
      });
    }
    setIsModalOpen(true);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.title.trim()) return;
    startTransition(async () => {
      if (editingId) {
        await editTask(
          editingId,
          formData.title,
          formData.category,
          formData.fromDate,
          formData.projectId,
          formData.type,
          formData.toDate,
          formData.note,
          formData.assigneeId
        );
      } else {
        await createTask(
          formData.title,
          formData.category,
          formData.fromDate,
          formData.projectId,
          formData.type,
          formData.toDate,
          formData.note,
          formData.assigneeId
        );
      }
      await fetchData();
      setIsModalOpen(false);

      if (selectedDayTasks) {
        const updated = await getTasks();
        const validUpdated = updated.filter((item) => item.dueDate);
        setSelectedDayTasks({
          date: selectedDayTasks.date,
          tasks: validUpdated.filter((item) => extractDateString(item.dueDate) === selectedDayTasks.date),
        });
      }
    });
  };

  const handleToggle = (id: string, currentStatus: string) => {
    startTransition(async () => {
      await toggleTaskStatus(id, currentStatus);
      await fetchData();
      if (selectedDayTasks) {
        setSelectedDayTasks((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            tasks: prev.tasks.map((item) =>
              item.id === id ? { ...item, status: currentStatus === "TODO" ? "DONE" : "TODO" } : item
            ),
          };
        });
      }
    });
  };

  const handleDelete = (id: string) => {
    if (confirm(t("jadwal.confirmDelete"))) {
      startTransition(async () => {
        await deleteTask(id);
        await fetchData();
        if (selectedDayTasks) {
          setSelectedDayTasks((prev) => {
            if (!prev) return prev;
            return { ...prev, tasks: prev.tasks.filter((item) => item.id !== id) };
          });
        }
      });
    }
  };

  const modeLabels: Record<"bulan" | "minggu" | "hari", string> = {
    bulan: t("jadwal.modeMonth"),
    minggu: t("jadwal.modeWeek"),
    hari: t("jadwal.modeDay"),
  };

  return (
    <div className="p-8 h-full max-w-7xl mx-auto flex flex-col relative overflow-hidden">
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-6 gap-4 shrink-0">
        <div className="flex flex-wrap items-center gap-4 md:gap-6">
          <h1 className="text-3xl font-extrabold text-galaxy dark:text-slate-100 flex items-center gap-3">
            <CalendarDays className="w-8 h-8 text-planetary dark:text-blue-400" />
            {t("jadwal.title")}
          </h1>
          <button
            onClick={goToToday}
            className="px-4 py-2 bg-white dark:bg-[#111827] border border-venus/50 dark:border-slate-700 rounded-lg text-sm font-bold text-galaxy dark:text-slate-200 hover:bg-milkyway dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            {t("jadwal.today")}
          </button>
          <div className="flex rounded-lg overflow-hidden border border-venus/50 dark:border-slate-700">
            {(["bulan", "minggu", "hari"] as const).map((m) => (
              <button
                key={m}
                onClick={() => setMode(m)}
                className={`px-3 py-2 text-xs font-bold capitalize transition-colors cursor-pointer ${
                  mode === m
                    ? "bg-planetary dark:bg-blue-600 text-white"
                    : "bg-white dark:bg-[#111827] text-galaxy/65 dark:text-slate-300 hover:bg-milkyway dark:hover:bg-slate-800"
                }`}
              >
                {modeLabels[m]}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={prevMonth}
              className="p-2 bg-white dark:bg-[#111827] border border-venus/40 dark:border-slate-700 rounded-full hover:bg-milkyway dark:hover:bg-slate-800 cursor-pointer"
            >
              <ChevronLeft className="w-5 h-5 text-galaxy/70 dark:text-slate-300" />
            </button>
            <button
              onClick={nextMonth}
              className="p-2 bg-white dark:bg-[#111827] border border-venus/40 dark:border-slate-700 rounded-full hover:bg-milkyway dark:hover:bg-slate-800 cursor-pointer"
            >
              <ChevronRight className="w-5 h-5 text-galaxy/70 dark:text-slate-300" />
            </button>
          </div>
          <h2 className="text-xl font-extrabold text-galaxy dark:text-slate-100 w-48">
            {monthNames[currentMonth]} {currentYear}
          </h2>
        </div>
        <div className="flex gap-3">
          <button
            onClick={() => openFormModal()}
            className="bg-planetary dark:bg-blue-600 text-white px-5 py-2.5 rounded-xl font-bold text-sm hover:bg-galaxy dark:hover:bg-blue-500 flex items-center shadow-md cursor-pointer"
          >
            <Plus className="w-4 h-4 mr-2" /> {t("jadwal.create")}
          </button>
        </div>
      </div>

      {mode !== "bulan" &&
        (() => {
          const dasar = new Date(currentDate);
          const geser = (dasar.getDay() + 6) % 7;
          const senin = new Date(dasar);
          senin.setDate(dasar.getDate() - geser);

          const hariIni = mode === "hari";
          const jumlah = hariIni ? 1 : 7;
          const mulai = hariIni ? new Date(currentDate) : senin;
          const kolom = [];

          for (let i = 0; i < jumlah; i++) {
            const d = new Date(mulai);
            d.setDate(mulai.getDate() + i);
            const kunci = extractDateString(d);
            const isi = searchedTasks.filter((item) => extractDateString(item.dueDate) === kunci);
            kolom.push({ d, kunci, isi });
          }

          return (
            <div className={"flex-1 overflow-hidden " + (hariIni ? "" : "grid grid-cols-7 gap-2")}>
              {kolom.map((k) => (
                <div
                  key={k.kunci}
                  className="bg-white dark:bg-[#111827] rounded-2xl border border-venus/50 dark:border-slate-800 shadow-sm flex flex-col min-h-0 overflow-hidden"
                >
                  <div className="px-3 py-2 border-b border-venus/40 dark:border-slate-800 flex items-center justify-between shrink-0">
                    <span className="text-xs font-extrabold text-galaxy dark:text-slate-100">
                      {k.d.toLocaleDateString(locale, { weekday: "short", day: "numeric" })}
                    </span>
                    <button
                      onClick={() => openFormModal(k.kunci)}
                      className="text-galaxy/35 dark:text-slate-400 hover:text-planetary dark:hover:text-blue-400 cursor-pointer"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="flex-1 overflow-y-auto p-2 space-y-1 custom-scrollbar">
                    {k.isi.length === 0 && (
                      <p className="text-[11px] text-galaxy/35 dark:text-slate-500 px-1">
                        {t("jadwal.emptyDay")}
                      </p>
                    )}
                    {k.isi.map((task) => {
                      const jam = new Date(task.dueDate).toLocaleTimeString(locale, {
                        hour: "2-digit",
                        minute: "2-digit",
                      });
                      const ev = task.type === "EVENT";
                      return (
                        <button
                          key={task.id}
                          onClick={() => openFormModal("", task)}
                          className={`w-full text-left rounded-lg px-2 py-1.5 border cursor-pointer ${
                            task.status === "DONE" && !ev
                              ? "bg-emerald-50 dark:bg-emerald-950/60 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 line-through"
                              : ev
                              ? "bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-800/60 text-amber-900 dark:text-amber-200"
                              : "bg-sky-50 dark:bg-sky-950/50 border-sky-200 dark:border-sky-800/60 text-sky-900 dark:text-sky-200"
                          }`}
                        >
                          <span className="block text-[10px] font-bold truncate">
                            {ev ? "📅 " : jam + " "}
                            {task.title}
                          </span>
                          {task.assignee?.name && (
                            <span className="block text-[9px] opacity-75 truncate">👤 {task.assignee.name}</span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          );
        })()}

      {isLoadingFetch ? (
        <div className="flex-1 flex items-center justify-center">
          <Loader2 className="w-8 h-8 text-planetary dark:text-blue-400 animate-spin" />
        </div>
      ) : (
        <div
          className={
            "flex-1 flex flex-col bg-white dark:bg-[#111827] rounded-2xl border border-venus/50 dark:border-slate-800 shadow-sm overflow-hidden" +
            (mode === "bulan" ? "" : " hidden")
          }
        >
          <div className="grid grid-cols-7 border-b border-venus/50 dark:border-slate-800 bg-[#F8F9FB] dark:bg-slate-900/80 shrink-0">
            {dayNames.map((day) => (
              <div
                key={day}
                className="py-2.5 md:py-3 text-center text-[10px] md:text-xs font-bold text-galaxy/60 dark:text-slate-400"
              >
                {day}
              </div>
            ))}
          </div>
          <div className="flex-1 grid grid-cols-7 grid-rows-6 h-full bg-venus/30 dark:bg-slate-800 gap-[1px]">
            {calendarCells.map((cell, idx) => {
              const dayTasks = searchedTasks.filter(
                (item) => extractDateString(item.dueDate) === cell.dateStr
              );

              return (
                <div
                  key={idx}
                  onClick={() => {
                    if (dayTasks.length > 0) setSelectedDayTasks({ date: cell.dateStr, tasks: dayTasks });
                    else openFormModal(cell.dateStr);
                  }}
                  className={`p-1 md:p-2 relative cursor-pointer hover:bg-milkyway dark:hover:bg-slate-800/70 overflow-hidden flex flex-col transition-colors ${
                    !cell.isCurrentMonth
                      ? "bg-gray-50/60 dark:bg-[#0D1322]"
                      : "bg-white dark:bg-[#111827]"
                  }`}
                >
                  <div className="flex justify-center mb-1 shrink-0">
                    <span
                      className={`w-6 h-6 md:w-7 md:h-7 flex items-center justify-center rounded-full text-xs md:text-sm font-bold ${
                        cell.dateStr === todayStr
                          ? "bg-[#1e3a8a] dark:bg-blue-600 text-white"
                          : !cell.isCurrentMonth
                          ? "text-galaxy/35 dark:text-slate-600"
                          : "text-galaxy/75 dark:text-slate-200"
                      }`}
                    >
                      {cell.day}
                    </span>
                  </div>
                  <div className="flex-1 flex flex-col gap-1 overflow-hidden">
                    {dayTasks.slice(0, 3).map((task) => {
                      const time = new Date(task.dueDate).toLocaleTimeString(locale, {
                        hour: "2-digit",
                        minute: "2-digit",
                      });
                      const isEvent = task.type === "EVENT";

                      let badgeStyle = "";
                      if (task.status === "DONE" && !isEvent) {
                        badgeStyle =
                          "bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/60 line-through";
                      } else if (isEvent) {
                        badgeStyle =
                          "bg-amber-100/80 dark:bg-amber-950/60 text-amber-900 dark:text-amber-200 border-amber-300/50 dark:border-amber-700/50 hover:bg-amber-200 dark:hover:bg-amber-900/60";
                      } else {
                        badgeStyle =
                          "bg-sky-100/80 dark:bg-sky-950/60 text-sky-900 dark:text-sky-200 border-sky-300/50 dark:border-sky-700/50 hover:bg-sky-200 dark:hover:bg-sky-900/60";
                      }

                      return (
                        <div
                          key={task.id}
                          onClick={(e) => {
                            e.stopPropagation();
                            openFormModal("", task);
                          }}
                          className={`text-[9px] md:text-[11px] font-bold px-1.5 py-0.5 rounded md:rounded-md truncate border transition-colors ${badgeStyle}`}
                        >
                          {task.status === "DONE" && !isEvent ? "✓ " : isEvent ? "📅 " : `${time} `}
                          {task.title}
                          {task.assignee?.name ? " · " + task.assignee.name : ""}
                        </div>
                      );
                    })}
                    {dayTasks.length > 3 && (
                      <div className="text-[9px] md:text-[10px] font-bold text-galaxy/55 dark:text-slate-400 text-center pt-0.5">
                        + {dayTasks.length - 3} {t("jadwal.more")}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {selectedDayTasks && (
        <div className="fixed inset-0 bg-galaxy/50 dark:bg-black/70 backdrop-blur-sm flex items-center justify-center z-[50] p-4">
          <div className="bg-white dark:bg-[#111827] border border-transparent dark:border-slate-800 w-full max-w-md rounded-3xl shadow-2xl p-6 max-h-[80vh] flex flex-col">
            <div className="flex justify-between items-center mb-6">
              <h3 className="font-extrabold text-xl text-galaxy dark:text-slate-100">
                {new Date(selectedDayTasks.date).toLocaleDateString(locale, {
                  weekday: "long",
                  day: "numeric",
                  month: "long",
                })}
              </h3>
              <button
                onClick={() => setSelectedDayTasks(null)}
                className="text-galaxy/50 dark:text-slate-400 hover:text-red-500 cursor-pointer"
              >
                <X className="w-6 h-6" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto space-y-3 custom-scrollbar pr-2">
              {selectedDayTasks.tasks.map((task) => {
                const isEvent = task.type === "EVENT";
                return (
                  <div
                    key={task.id}
                    className={`flex items-center justify-between p-3 border rounded-xl ${
                      isEvent
                        ? "bg-amber-50/50 dark:bg-amber-950/40 border-amber-100 dark:border-amber-800/50"
                        : "bg-sky-50/50 dark:bg-sky-950/40 border-sky-100 dark:border-sky-800/50"
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      {isEvent ? (
                        <div className="w-5 h-5 rounded-full bg-amber-100 dark:bg-amber-900/60 border border-amber-300 dark:border-amber-700 flex items-center justify-center shrink-0">
                          <CalendarDays className="w-3 h-3 text-amber-600 dark:text-amber-300" />
                        </div>
                      ) : (
                        <button
                          onClick={() => handleToggle(task.id, task.status)}
                          className="hover:scale-110 shrink-0 cursor-pointer"
                        >
                          <CheckCircle2
                            className={`w-5 h-5 ${
                              task.status === "DONE"
                                ? "text-emerald-500"
                                : "text-sky-600/35 dark:text-sky-400/40"
                            }`}
                          />
                        </button>
                      )}
                      <div>
                        <p
                          className={`text-sm font-bold ${
                            task.status === "DONE" && !isEvent
                              ? "text-galaxy/40 dark:text-slate-500 line-through"
                              : "text-galaxy dark:text-slate-100"
                          }`}
                        >
                          {task.title}
                        </p>
                        <p className="text-[11px] font-bold text-galaxy/55 dark:text-slate-400">
                          {new Date(task.dueDate).toLocaleTimeString(locale, {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                          {task.endDate
                            ? ` - ${new Date(task.endDate).toLocaleTimeString(locale, {
                                hour: "2-digit",
                                minute: "2-digit",
                              })}`
                            : ""}
                        </p>
                        {task.assignee?.name && (
                          <p className="text-[10px] font-bold text-planetary dark:text-blue-400 mt-0.5">
                            👤 {task.assignee.name}
                          </p>
                        )}
                        {task.note && (
                          <p className="text-[10px] text-galaxy/65 dark:text-slate-400 mt-1 italic leading-tight line-clamp-2">
                            {task.note}
                          </p>
                        )}
                      </div>
                    </div>
                    <div className="flex gap-2 shrink-0">
                      <button
                        onClick={() => {
                          setSelectedDayTasks(null);
                          openFormModal("", task);
                        }}
                        className="p-1 text-galaxy/40 dark:text-slate-400 hover:text-planetary dark:hover:text-blue-400 cursor-pointer"
                      >
                        <Edit className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => handleDelete(task.id)}
                        className="p-1 text-galaxy/40 dark:text-slate-400 hover:text-red-500 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {isModalOpen && (
        <div className="fixed inset-0 bg-slate-900/40 dark:bg-black/70 backdrop-blur-sm flex items-center justify-center z-[100] p-4">
          <div className="bg-white dark:bg-[#111827] border border-transparent dark:border-slate-800 w-full max-w-md rounded-[20px] shadow-2xl p-8 relative">
            <button
              onClick={() => setIsModalOpen(false)}
              className="absolute top-6 right-6 text-slate-400 hover:text-red-500 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
            <h3 className="font-extrabold text-[#1e3a8a] dark:text-slate-100 text-xl mb-6">
              {editingId ? t("jadwal.modalEdit") : t("jadwal.modalAdd")}
            </h3>

            <form onSubmit={handleSave} className="space-y-4">
              <div className="flex bg-[#f1f5f9] dark:bg-slate-800 rounded-xl p-1 mb-4">
                <button
                  type="button"
                  onClick={() => setFormData({ ...formData, type: "TASK" })}
                  className={`flex-1 py-2 text-sm font-bold rounded-lg transition-all cursor-pointer ${
                    formData.type === "TASK"
                      ? "bg-white dark:bg-slate-700 text-sky-700 dark:text-sky-300 shadow-sm"
                      : "text-slate-500 dark:text-slate-400"
                  }`}
                >
                  {t("jadwal.typeTask")}
                </button>
                <button
                  type="button"
                  onClick={() => setFormData({ ...formData, type: "EVENT" })}
                  className={`flex-1 py-2 text-sm font-bold rounded-lg transition-all cursor-pointer ${
                    formData.type === "EVENT"
                      ? "bg-white dark:bg-slate-700 text-amber-600 dark:text-amber-300 shadow-sm"
                      : "text-slate-500 dark:text-slate-400"
                  }`}
                >
                  {t("jadwal.typeEvent")}
                </button>
              </div>

              <div className={"grid gap-4 " + (formData.projectId ? "grid-cols-2" : "grid-cols-1")}>
                <div>
                  <label className="block text-sm font-bold text-slate-600 dark:text-slate-300 mb-2">
                    {t("common.project")}
                  </label>
                  <select
                    value={formData.projectId}
                    onChange={(e) => {
                      setFormData({ ...formData, projectId: e.target.value, assigneeId: "" });
                      muatAnggota(e.target.value);
                    }}
                    className="w-full bg-[#f1f5f9] dark:bg-slate-800 border border-transparent dark:border-slate-700 rounded-xl px-3 py-3 text-sm text-galaxy dark:text-slate-100"
                  >
                    <option value="">{t("common.noProject")}</option>
                    {projects.map((p: any) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
                {formData.projectId && (
                  <div>
                    <label className="block text-sm font-bold text-slate-600 dark:text-slate-300 mb-2">
                      {t("common.assignedTo")}
                    </label>
                    <select
                      value={formData.assigneeId}
                      onChange={(e) => setFormData({ ...formData, assigneeId: e.target.value })}
                      disabled={!formData.projectId}
                      className="w-full bg-[#f1f5f9] dark:bg-slate-800 border border-transparent dark:border-slate-700 rounded-xl px-3 py-3 text-sm text-galaxy dark:text-slate-100 disabled:opacity-50"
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
              </div>

              <div>
                <label className="block text-sm font-bold text-slate-600 dark:text-slate-300 mb-2">
                  {t("jadwal.fieldTitle")}
                </label>
                <input
                  type="text"
                  autoFocus
                  required
                  value={formData.title}
                  onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                  className="w-full bg-[#f1f5f9] dark:bg-slate-800 border border-transparent dark:border-slate-700 rounded-xl px-4 py-3 text-sm text-galaxy dark:text-slate-100 focus:ring-2 focus:ring-[#1e3a8a]/40 focus:bg-white dark:focus:bg-slate-800 outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-bold text-slate-600 dark:text-slate-300 mb-2">
                    {t("jadwal.fieldFrom")}
                  </label>
                  <input
                    type="datetime-local"
                    required
                    value={formData.fromDate}
                    onChange={(e) => setFormData({ ...formData, fromDate: e.target.value })}
                    className="w-full bg-[#f1f5f9] dark:bg-slate-800 border border-transparent dark:border-slate-700 rounded-xl px-4 py-3 text-sm text-galaxy dark:text-slate-100 focus:ring-2 focus:ring-[#1e3a8a]/40 focus:bg-white dark:focus:bg-slate-800 outline-none"
                  />
                </div>
                <div>
                  <label className="block text-sm font-bold text-slate-600 dark:text-slate-300 mb-2">
                    {t("jadwal.fieldTo")}
                  </label>
                  <input
                    type="datetime-local"
                    value={formData.toDate}
                    onChange={(e) => setFormData({ ...formData, toDate: e.target.value })}
                    className="w-full bg-[#f1f5f9] dark:bg-slate-800 border border-transparent dark:border-slate-700 rounded-xl px-4 py-3 text-sm text-galaxy dark:text-slate-100 focus:ring-2 focus:ring-[#1e3a8a]/40 focus:bg-white dark:focus:bg-slate-800 outline-none"
                  />
                </div>
              </div>

              {formData.type === "TASK" && (
                <div>
                  <label className="block text-sm font-bold text-slate-600 dark:text-slate-300 mb-2">
                    {t("jadwal.fieldCategory")}
                  </label>
                  <select
                    value={formData.category}
                    onChange={(e) => setFormData({ ...formData, category: e.target.value })}
                    className="w-full bg-[#f1f5f9] dark:bg-slate-800 border border-transparent dark:border-slate-700 rounded-xl px-4 py-3 text-sm text-galaxy dark:text-slate-100 focus:ring-2 focus:bg-white dark:focus:bg-slate-800 outline-none font-medium"
                  >
                    <option value="Q1">Q1 (Do First)</option>
                    <option value="Q2">Q2 (Schedule)</option>
                    <option value="Q3">Q3 (Delegate)</option>
                    <option value="Q4">Q4 (Eliminate)</option>
                  </select>
                </div>
              )}

              <div>
                <label className="block text-sm font-bold text-slate-600 dark:text-slate-300 mb-2">
                  {t("jadwal.fieldNote")}
                </label>
                <textarea
                  rows={2}
                  value={formData.note}
                  onChange={(e) => setFormData({ ...formData, note: e.target.value })}
                  className="w-full bg-[#f1f5f9] dark:bg-slate-800 border border-transparent dark:border-slate-700 rounded-xl px-4 py-3 text-sm text-galaxy dark:text-slate-100 focus:ring-2 focus:bg-white dark:focus:bg-slate-800 outline-none resize-none custom-scrollbar"
                />
              </div>

              <div className="pt-2">
                <button
                  type="submit"
                  disabled={isPending}
                  className="w-full bg-[#2445B0] dark:bg-blue-600 text-white py-3.5 rounded-xl font-bold hover:bg-[#1e3a8a] dark:hover:bg-blue-500 shadow-lg flex items-center justify-center cursor-pointer"
                >
                  {isPending ? <Loader2 className="w-5 h-5 mr-2 animate-spin" /> : null}{" "}
                  {t("jadwal.saveData")}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
