"use client";

import React, {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  useTransition,
} from "react";
import Link from "next/link";
import {
  AlertCircle,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Edit,
  GripVertical,
  ListTodo,
  Loader2,
  PanelLeft,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import {
  createTask,
  deleteTask,
  editTask,
  getProjectMembers,
  getTasks,
  toggleTaskStatus,
} from "@/app/actions/task";
import { getProjects } from "@/app/actions/project";
import { useAppPrefs } from "@/components/AppPreferencesProvider";
import CalendarTimeGrid, {
  type CalendarItem,
  type CalendarItemKind,
  formatLocalDateYmd,
  getItemColorClasses,
  parseLocalDateYmd,
} from "@/components/CalendarTimeGrid";

type ViewMode = "bulan" | "minggu" | "hari";

interface CalendarFilters {
  showTasks: boolean;
  showEvents: boolean;
  showGcal: boolean;
  showHolidays: boolean;
}

interface ProjectOption {
  id: string;
  name: string;
}

interface MemberOption {
  id: string;
  name: string;
}

interface RawTaskRow {
  id: string;
  title: string;
  quadrant: string;
  status: string;
  type: string;
  dueDate: Date | string | null;
  endDate: Date | string | null;
  note: string | null;
  projectId: string | null;
  project?: { name: string } | null;
  assigneeId: string | null;
  assignee?: { id: string; name: string | null } | null;
}

interface RawGcalEvent {
  id?: string;
  title?: string;
  startDate?: string;
  endDate?: string;
  startIso?: string;
  endIso?: string;
  allDay?: boolean;
  source?: string;
  date?: string;
  at?: string;
}

interface RawHoliday {
  id?: string;
  title?: string;
  startDate?: string;
  endDate?: string;
  tanggalMerah?: boolean;
  source?: string;
  date?: string;
}

interface BacklogTaskItem {
  id: string;
  title: string;
  quadrant: string;
  type: string;
  note: string;
  projectId: string | null;
  projectName: string | null;
  assigneeId: string | null;
  assigneeName: string | null;
}

interface GcalApiResponse {
  events?: RawGcalEvent[];
  holidays?: RawHoliday[];
  oauthConnected?: boolean;
  hasCalendarScope?: boolean;
}

interface CalendarCell {
  day: number;
  month: number;
  year: number;
  isCurrentMonth: boolean;
  dateStr: string;
}

interface MonthSpanPlacement {
  item: CalendarItem;
  startCol: number;
  endCol: number;
  span: number;
  lane: number;
  roundLeft: boolean;
  roundRight: boolean;
}

const FILTERS_STORAGE_KEY = "lockin_cal_filters";
const FILTERS_EVENT = "lockin-cal-filters-change";
const DEFAULT_FILTERS: CalendarFilters = {
  showTasks: true,
  showEvents: true,
  showGcal: true,
  showHolidays: true,
};
const DEFAULT_FILTERS_JSON = JSON.stringify(DEFAULT_FILTERS);
const MAX_MONTH_SPAN_LANES = 2;
const MAX_MONTH_CELL_ROWS = 3;

function isYmd(val: unknown): val is string {
  return typeof val === "string" && /^\d{4}-\d{2}-\d{2}$/.test(val);
}

function toDatetimeLocalValue(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${y}-${m}-${day}T${hh}:${mm}`;
}

function formatShortTimeFromIso(iso: string, locale: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
}

function subscribeFiltersStore(callback: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (ev: StorageEvent) => {
    if (ev.key === null || ev.key === FILTERS_STORAGE_KEY) {
      callback();
    }
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(FILTERS_EVENT, callback);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(FILTERS_EVENT, callback);
  };
}

function getFiltersSnapshot(): string {
  if (typeof window === "undefined") return DEFAULT_FILTERS_JSON;
  try {
    return window.localStorage.getItem(FILTERS_STORAGE_KEY) || DEFAULT_FILTERS_JSON;
  } catch {
    return DEFAULT_FILTERS_JSON;
  }
}

function getServerFiltersSnapshot(): string {
  return DEFAULT_FILTERS_JSON;
}

function parseFilters(raw: string): CalendarFilters {
  try {
    const parsed = JSON.parse(raw) as Partial<CalendarFilters>;
    return {
      showTasks: typeof parsed.showTasks === "boolean" ? parsed.showTasks : true,
      showEvents: typeof parsed.showEvents === "boolean" ? parsed.showEvents : true,
      showGcal: typeof parsed.showGcal === "boolean" ? parsed.showGcal : true,
      showHolidays: typeof parsed.showHolidays === "boolean" ? parsed.showHolidays : true,
    };
  } catch {
    return DEFAULT_FILTERS;
  }
}

function saveFiltersToStorage(next: CalendarFilters): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(FILTERS_STORAGE_KEY, JSON.stringify(next));
    window.dispatchEvent(new Event(FILTERS_EVENT));
  } catch {
    // Ignore storage quota errors
  }
}

function buildMonthCells(year: number, month: number): CalendarCell[] {
  const firstDay = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const daysInPrevMonth = new Date(year, month, 0).getDate();
  const cells: CalendarCell[] = [];

  for (let i = 0; i < firstDay; i++) {
    const dayNum = daysInPrevMonth - firstDay + i + 1;
    const prevDate = new Date(year, month - 1, dayNum);
    cells.push({
      day: dayNum,
      month: prevDate.getMonth(),
      year: prevDate.getFullYear(),
      isCurrentMonth: false,
      dateStr: formatLocalDateYmd(prevDate),
    });
  }

  for (let dayNum = 1; dayNum <= daysInMonth; dayNum++) {
    const d = new Date(year, month, dayNum);
    cells.push({
      day: dayNum,
      month,
      year,
      isCurrentMonth: true,
      dateStr: formatLocalDateYmd(d),
    });
  }

  const remaining = 42 - cells.length;
  for (let dayNum = 1; dayNum <= remaining; dayNum++) {
    const nextDate = new Date(year, month + 1, dayNum);
    cells.push({
      day: dayNum,
      month: nextDate.getMonth(),
      year: nextDate.getFullYear(),
      isCurrentMonth: false,
      dateStr: formatLocalDateYmd(nextDate),
    });
  }

  return cells;
}

function mapRawDataToItems(tasksData: RawTaskRow[], gcalData: GcalApiResponse): CalendarItem[] {
  const unified: CalendarItem[] = [];

  for (const task of tasksData) {
    if (!task.dueDate) continue;
    const startObj = new Date(task.dueDate);
    if (Number.isNaN(startObj.getTime())) continue;

    const startDate = formatLocalDateYmd(startObj);
    const endObj = task.endDate ? new Date(task.endDate) : null;
    const validEnd = endObj && !Number.isNaN(endObj.getTime()) ? endObj : null;
    const rawEndDate = validEnd ? formatLocalDateYmd(validEnd) : startDate;
    const endDate = rawEndDate >= startDate ? rawEndDate : startDate;
    const kind: CalendarItemKind = task.type === "EVENT" ? "event" : "task";

    unified.push({
      id: task.id,
      title: task.title,
      kind,
      startDate,
      endDate,
      startIso: startObj.toISOString(),
      endIso: validEnd ? validEnd.toISOString() : "",
      allDay: false,
      status: task.status,
      quadrant: task.quadrant,
      type: task.type || "TASK",
      note: task.note || "",
      projectId: task.projectId,
      projectName: task.project?.name || null,
      assigneeId: task.assigneeId,
      assigneeName: task.assignee?.name || null,
      hasExplicitEnd: Boolean(validEnd),
      readOnly: false,
    });
  }

  if (Array.isArray(gcalData.events)) {
    for (const ev of gcalData.events) {
      const title = String(ev?.title || "").trim();
      if (!title) continue;
      const startDate = isYmd(ev.startDate) ? ev.startDate : isYmd(ev.date) ? ev.date : "";
      if (!startDate) continue;
      const endDate = isYmd(ev.endDate) && ev.endDate >= startDate ? ev.endDate : startDate;
      const allDay = Boolean(ev.allDay);

      let startIso = "";
      let endIso = "";
      if (!allDay) {
        if (typeof ev.startIso === "string" && ev.startIso.trim()) {
          startIso = ev.startIso.trim();
        } else if (typeof ev.at === "string" && ev.at.trim()) {
          const atVal = ev.at.trim();
          startIso = /^\d{2}:\d{2}/.test(atVal) ? `${startDate}T${atVal.slice(0, 5)}:00` : atVal;
        } else {
          startIso = `${startDate}T09:00:00`;
        }
        if (typeof ev.endIso === "string" && ev.endIso.trim()) {
          endIso = ev.endIso.trim();
        }
      }

      const source = String(ev.source || "gcal-ics");
      unified.push({
        id: String(ev.id || `gcal:${startDate}:${title}`),
        title,
        kind: "gcal",
        startDate,
        endDate,
        startIso,
        endIso,
        allDay,
        quadrant: "GCAL",
        type: "EVENT",
        note: source === "gcal-oauth" ? "Google Calendar (Sync)" : "Google Calendar",
        source,
        readOnly: true,
      });
    }
  }

  if (Array.isArray(gcalData.holidays)) {
    for (const h of gcalData.holidays) {
      const title = String(h?.title || "").trim();
      if (!title) continue;
      const startDate = isYmd(h.startDate) ? h.startDate : isYmd(h.date) ? h.date : "";
      if (!startDate) continue;
      const endDate = isYmd(h.endDate) && h.endDate >= startDate ? h.endDate : startDate;
      const source = h.source === "internasional" ? "internasional" : "nasional";
      const tanggalMerah = Boolean(h.tanggalMerah);

      unified.push({
        id: String(h.id || `holiday:${source}:${startDate}:${title}`),
        title,
        kind: "holiday",
        startDate,
        endDate,
        startIso: "",
        endIso: "",
        allDay: true,
        quadrant: "HOLIDAY",
        type: "EVENT",
        note:
          source === "nasional"
            ? tanggalMerah
              ? "Hari Libur Nasional"
              : "Peringatan Nasional"
            : "International Observance",
        source,
        tanggalMerah,
        readOnly: true,
      });
    }
  }

  return unified;
}

function extractBacklogTasks(tasksData: RawTaskRow[]): BacklogTaskItem[] {
  const backlog: BacklogTaskItem[] = [];
  for (const task of tasksData) {
    if (task.dueDate) continue;
    if ((task.type || "TASK") === "EVENT") continue;
    if (task.status === "DONE") continue;
    backlog.push({
      id: task.id,
      title: task.title,
      quadrant: task.quadrant || "Q2",
      type: task.type || "TASK",
      note: task.note || "",
      projectId: task.projectId,
      projectName: task.project?.name || null,
      assigneeId: task.assigneeId,
      assigneeName: task.assignee?.name || null,
    });
  }
  return backlog;
}

async function loadScheduleData(): Promise<{
  items: CalendarItem[];
  backlogTasks: BacklogTaskItem[];
  projects: ProjectOption[];
  hasCalendarScope: boolean;
  oauthConnected: boolean;
}> {
  const [tasksData, projectsData, gcalData] = await Promise.all([
    getTasks() as Promise<RawTaskRow[]>,
    getProjects() as Promise<ProjectOption[]>,
    fetch("/api/jadwal/gcal", { cache: "no-store" })
      .then((r) =>
        r.ok
          ? (r.json() as Promise<GcalApiResponse>)
          : ({ events: [], holidays: [], hasCalendarScope: false, oauthConnected: false } as GcalApiResponse)
      )
      .catch(
        () => ({ events: [], holidays: [], hasCalendarScope: false, oauthConnected: false }) as GcalApiResponse
      ),
  ]);

  return {
    items: mapRawDataToItems(tasksData, gcalData),
    backlogTasks: extractBacklogTasks(tasksData),
    projects: projectsData.map((p) => ({ id: p.id, name: p.name })),
    hasCalendarScope: Boolean(gcalData.hasCalendarScope),
    oauthConnected: Boolean(gcalData.oauthConnected),
  };
}

function isSpanningItem(item: CalendarItem): boolean {
  return item.allDay || item.startDate < item.endDate || item.kind === "holiday";
}

function compareDayItems(a: CalendarItem, b: CalendarItem): number {
  const aSpan = isSpanningItem(a) ? 0 : 1;
  const bSpan = isSpanningItem(b) ? 0 : 1;
  if (aSpan !== bSpan) return aSpan - bSpan;
  if (a.kind === "holiday" && b.kind !== "holiday") return -1;
  if (b.kind === "holiday" && a.kind !== "holiday") return 1;
  if (a.startIso && b.startIso) return a.startIso.localeCompare(b.startIso);
  return a.title.localeCompare(b.title);
}

function getItemsOverlappingDate(items: CalendarItem[], dateStr: string): CalendarItem[] {
  return items
    .filter((item) => item.startDate <= dateStr && item.endDate >= dateStr)
    .sort(compareDayItems);
}

interface CalendarSidebarProps {
  lang: "en" | "id";
  t: (key: string, fallback?: string) => string;
  monthNames: string[];
  todayStr: string;
  selectedDateStr: string;
  miniMonthDate: Date;
  onPrevMiniMonth: () => void;
  onNextMiniMonth: () => void;
  onSelectMiniDate: (cell: CalendarCell) => void;
  onCreateClick: () => void;
  filters: CalendarFilters;
  onToggleFilter: (key: keyof CalendarFilters) => void;
  counts: { tasks: number; events: number; gcal: number; holidays: number };
  holidayDates: Set<string>;
  backlogTasks: BacklogTaskItem[];
  onScheduleBacklogTask: (task: BacklogTaskItem) => void;
  mode: ViewMode;
}

function CalendarSidebar({
  lang,
  t,
  monthNames,
  todayStr,
  selectedDateStr,
  miniMonthDate,
  onPrevMiniMonth,
  onNextMiniMonth,
  onSelectMiniDate,
  onCreateClick,
  filters,
  onToggleFilter,
  counts,
  holidayDates,
  backlogTasks,
  onScheduleBacklogTask,
  mode,
}: CalendarSidebarProps): React.JSX.Element {
  const [backlogExpanded, setBacklogExpanded] = useState(true);
  const miniYear = miniMonthDate.getFullYear();
  const miniMonth = miniMonthDate.getMonth();
  const miniCells = useMemo(() => buildMonthCells(miniYear, miniMonth), [miniYear, miniMonth]);
  const miniWeekLetters =
    lang === "en" ? ["S", "M", "T", "W", "T", "F", "S"] : ["M", "S", "S", "R", "K", "J", "S"];

  const calendarFilterOptions: Array<{
    key: keyof CalendarFilters;
    label: string;
    count: number;
    boxActiveClass: string;
    boxBorderClass: string;
  }> = [
    {
      key: "showTasks",
      label: lang === "en" ? "Tasks" : "Tugas",
      count: counts.tasks,
      boxActiveClass: "bg-sky-500 border-sky-500 text-white",
      boxBorderClass: "border-sky-400 dark:border-sky-500",
    },
    {
      key: "showEvents",
      label: lang === "en" ? "Events" : "Acara",
      count: counts.events,
      boxActiveClass: "bg-amber-500 border-amber-500 text-white",
      boxBorderClass: "border-amber-400 dark:border-amber-500",
    },
    {
      key: "showGcal",
      label: "Google Calendar",
      count: counts.gcal,
      boxActiveClass: "bg-indigo-500 border-indigo-500 text-white",
      boxBorderClass: "border-indigo-400 dark:border-indigo-500",
    },
    {
      key: "showHolidays",
      label: lang === "en" ? "Holidays" : "Hari Libur",
      count: counts.holidays,
      boxActiveClass: "bg-rose-500 border-rose-500 text-white",
      boxBorderClass: "border-rose-400 dark:border-rose-500",
    },
  ];

  const quadrantBadgeClass = (q: string) => {
    if (q === "Q1") return "bg-rose-100 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300";
    if (q === "Q2") return "bg-sky-100 dark:bg-sky-950/70 text-sky-700 dark:text-sky-300";
    if (q === "Q3") return "bg-amber-100 dark:bg-amber-950/70 text-amber-700 dark:text-amber-300";
    return "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300";
  };

  return (
    <div className="flex flex-col gap-4 h-full min-h-0 overflow-y-auto custom-scrollbar pr-0.5">
      {/* Prominent Create Button */}
      <button
        type="button"
        onClick={onCreateClick}
        className="w-full py-3 px-4 rounded-2xl bg-planetary dark:bg-blue-600 text-white font-bold text-sm shadow-md hover:bg-galaxy dark:hover:bg-blue-500 transition-all flex items-center justify-center gap-2 cursor-pointer shrink-0"
      >
        <Plus className="w-4 h-4" />
        <span>{t("jadwal.create")}</span>
      </button>

      {/* Interactive Mini Month Calendar */}
      <div className="bg-white dark:bg-[#111827] rounded-2xl border border-venus/40 dark:border-slate-800 p-3.5 shadow-xs shrink-0">
        <div className="flex items-center justify-between mb-2.5">
          <span className="text-xs font-extrabold text-galaxy dark:text-slate-100">
            {monthNames[miniMonth]} {miniYear}
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onPrevMiniMonth}
              aria-label={lang === "en" ? "Previous month" : "Bulan sebelumnya"}
              className="p-1 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 text-galaxy/70 dark:text-slate-300 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onNextMiniMonth}
              aria-label={lang === "en" ? "Next month" : "Bulan berikutnya"}
              className="p-1 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 text-galaxy/70 dark:text-slate-300 cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-7 gap-y-1 text-center">
          {miniWeekLetters.map((letter, idx) => (
            <span
              key={`mini-h-${idx}`}
              className={`text-[10px] font-bold py-1 ${
                idx === 0
                  ? "text-rose-500 dark:text-rose-400"
                  : "text-galaxy/45 dark:text-slate-500"
              }`}
            >
              {letter}
            </span>
          ))}
          {miniCells.map((cell, idx) => {
            const isToday = cell.dateStr === todayStr;
            const isSelected = cell.dateStr === selectedDateStr;
            const isRedDay = (idx % 7 === 0 || holidayDates.has(cell.dateStr)) && cell.isCurrentMonth;

            return (
              <button
                key={`mini-c-${cell.dateStr}`}
                type="button"
                onClick={() => onSelectMiniDate(cell)}
                className={`w-7 h-7 mx-auto rounded-full flex items-center justify-center text-[11px] transition-colors cursor-pointer ${
                  isToday
                    ? "bg-[#1a73e8] dark:bg-blue-600 text-white font-bold shadow-xs"
                    : isSelected
                    ? "bg-sky-100 dark:bg-blue-900/60 text-planetary dark:text-blue-200 ring-1 ring-planetary/50 dark:ring-blue-500/60 font-bold"
                    : !cell.isCurrentMonth
                    ? "text-galaxy/30 dark:text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800"
                    : isRedDay
                    ? "text-rose-600 dark:text-rose-400 font-semibold hover:bg-rose-50 dark:hover:bg-rose-950/40"
                    : "text-galaxy/80 dark:text-slate-200 font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
                }`}
              >
                {cell.day}
              </button>
            );
          })}
        </div>
      </div>

      {/* Collapsible Task Backlog / Time-Blocking Section */}
      <div className="bg-white dark:bg-[#111827] rounded-2xl border border-venus/40 dark:border-slate-800 p-3.5 shadow-xs shrink-0">
        <button
          type="button"
          onClick={() => setBacklogExpanded((prev) => !prev)}
          aria-expanded={backlogExpanded}
          className="w-full flex items-center justify-between gap-2 text-left cursor-pointer"
        >
          <span className="flex items-center gap-1.5 min-w-0">
            <ListTodo className="w-3.5 h-3.5 text-planetary dark:text-blue-400 shrink-0" />
            <span className="text-xs font-extrabold uppercase tracking-wider text-galaxy/70 dark:text-slate-300 truncate">
              {lang === "en" ? "Task Backlog" : "Backlog Tugas"}
            </span>
          </span>
          <span className="flex items-center gap-1.5 shrink-0">
            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-sky-100 dark:bg-blue-950/70 text-planetary dark:text-blue-300 tabular-nums">
              {backlogTasks.length}
            </span>
            {backlogExpanded ? (
              <ChevronUp className="w-3.5 h-3.5 text-galaxy/50 dark:text-slate-400" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5 text-galaxy/50 dark:text-slate-400" />
            )}
          </span>
        </button>

        {backlogExpanded && (
          <div className="mt-2.5 space-y-2">
            <p className="text-[10px] font-medium text-galaxy/55 dark:text-slate-400 leading-snug">
              {mode === "bulan"
                ? lang === "en"
                  ? "Drag onto a day or switch to Week/Day to time-block, or click to schedule."
                  : "Seret ke tanggal atau buka Minggu/Hari untuk time-blocking, atau klik untuk menjadwalkan."
                : lang === "en"
                  ? "Drag a task onto any hour slot to time-block (1h), or click to schedule."
                  : "Seret tugas ke slot jam untuk time-blocking (1j), atau klik untuk menjadwalkan."}
            </p>

            {backlogTasks.length === 0 ? (
              <div className="rounded-xl border border-dashed border-venus/50 dark:border-slate-700/80 py-3 px-2.5 text-center text-[11px] font-medium text-galaxy/45 dark:text-slate-500">
                {lang === "en"
                  ? "All active tasks are scheduled!"
                  : "Semua tugas aktif sudah terjadwal!"}
              </div>
            ) : (
              <div className="max-h-48 overflow-y-auto custom-scrollbar space-y-1.5 pr-0.5">
                {backlogTasks.map((task) => (
                  <div
                    key={`backlog-${task.id}`}
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData("application/x-lockin-task-id", task.id);
                      e.dataTransfer.setData("text/plain", task.id);
                      e.dataTransfer.effectAllowed = "move";
                    }}
                    className="group flex items-center gap-1.5 p-2 rounded-xl border border-venus/40 dark:border-slate-700/80 bg-[#F8F9FB] dark:bg-slate-800/70 hover:border-planetary/50 dark:hover:border-blue-500/60 hover:bg-sky-50/50 dark:hover:bg-blue-950/30 transition-colors cursor-grab active:cursor-grabbing"
                  >
                    <GripVertical
                      className="w-3.5 h-3.5 text-galaxy/35 dark:text-slate-500 shrink-0"
                      aria-hidden="true"
                    />
                    <button
                      type="button"
                      onClick={() => onScheduleBacklogTask(task)}
                      title={
                        lang === "en"
                          ? `Schedule "${task.title}"`
                          : `Jadwalkan "${task.title}"`
                      }
                      className="flex-1 min-w-0 text-left cursor-pointer"
                    >
                      <p className="text-[11px] font-bold text-galaxy dark:text-slate-100 truncate">
                        {task.title}
                      </p>
                      <div className="flex items-center gap-1.5 mt-0.5">
                        <span
                          className={`text-[9px] font-extrabold px-1.5 py-0.2 rounded ${quadrantBadgeClass(
                            task.quadrant
                          )}`}
                        >
                          {task.quadrant}
                        </span>
                        {task.projectName && (
                          <span className="text-[10px] text-galaxy/50 dark:text-slate-400 truncate">
                            {task.projectName}
                          </span>
                        )}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => onScheduleBacklogTask(task)}
                      aria-label={
                        lang === "en"
                          ? `Schedule task ${task.title}`
                          : `Jadwalkan tugas ${task.title}`
                      }
                      className="p-1 rounded-lg text-galaxy/45 dark:text-slate-400 hover:text-planetary dark:hover:text-blue-400 hover:bg-white dark:hover:bg-slate-700/80 shrink-0 cursor-pointer"
                    >
                      <Clock className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* My Calendars Filter List */}
      <div className="bg-white dark:bg-[#111827] rounded-2xl border border-venus/40 dark:border-slate-800 p-3.5 shadow-xs shrink-0">
        <h3 className="text-xs font-extrabold uppercase tracking-wider text-galaxy/55 dark:text-slate-400 mb-3">
          {lang === "en" ? "My Calendars" : "Kalender Saya"}
        </h3>
        <div className="space-y-2">
          {calendarFilterOptions.map((opt) => {
            const checked = filters[opt.key];
            return (
              <button
                key={opt.key}
                type="button"
                role="checkbox"
                aria-checked={checked}
                onClick={() => onToggleFilter(opt.key)}
                className="w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-xl hover:bg-slate-100/80 dark:hover:bg-slate-800/70 transition-colors text-left cursor-pointer"
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <span
                    className={`w-4 h-4 rounded-[5px] border-2 flex items-center justify-center transition-colors shrink-0 ${
                      checked ? opt.boxActiveClass : `bg-transparent ${opt.boxBorderClass}`
                    }`}
                  >
                    {checked && <Check className="w-3 h-3 stroke-[3]" />}
                  </span>
                  <span className="text-xs font-semibold text-galaxy dark:text-slate-200 truncate">
                    {opt.label}
                  </span>
                </span>
                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-galaxy/55 dark:text-slate-400 tabular-nums shrink-0">
                  {opt.count}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export default function JadwalPage(): React.JSX.Element {
  const { lang, t } = useAppPrefs();
  const locale = lang === "en" ? "en-US" : "id-ID";

  const [items, setItems] = useState<CalendarItem[]>([]);
  const [backlogTasks, setBacklogTasks] = useState<BacklogTaskItem[]>([]);
  const [hasCalendarScope, setHasCalendarScope] = useState(false);
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [isPending, startTransition] = useTransition();
  const [isLoadingFetch, setIsLoadingFetch] = useState(true);
  const [searchTerm, setSearchTerm] = useState("");
  const [mode, setMode] = useState<ViewMode>("bulan");
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [anggota, setAnggota] = useState<MemberOption[]>([]);
  const [dragOverMonthDate, setDragOverMonthDate] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const [currentDate, setCurrentDate] = useState<Date>(() => new Date());
  const [miniMonthDate, setMiniMonthDate] = useState<Date>(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [pushToGcal, setPushToGcal] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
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

  const [selectedDayDate, setSelectedDayDate] = useState<string | null>(null);

  const showNotice = useCallback((ok: boolean, text: string) => {
    setStatusNotice({ ok, text });
    window.setTimeout(() => {
      setStatusNotice((prev) => (prev?.text === text ? null : prev));
    }, 4000);
  }, []);

  const rawFiltersStr = useSyncExternalStore(
    subscribeFiltersStore,
    getFiltersSnapshot,
    getServerFiltersSnapshot
  );
  const filters = useMemo(() => parseFilters(rawFiltersStr), [rawFiltersStr]);

  const handleToggleFilter = useCallback(
    (key: keyof CalendarFilters) => {
      saveFiltersToStorage({ ...filters, [key]: !filters[key] });
    },
    [filters]
  );

  const fetchData = useCallback(async (): Promise<CalendarItem[]> => {
    const data = await loadScheduleData();
    setItems(data.items);
    setBacklogTasks(data.backlogTasks);
    setHasCalendarScope(data.hasCalendarScope);
    setProjects(data.projects);
    setIsLoadingFetch(false);
    return data.items;
  }, []);

  useEffect(() => {
    let active = true;
    loadScheduleData()
      .then((data) => {
        if (!active) return;
        setItems(data.items);
        setBacklogTasks(data.backlogTasks);
        setHasCalendarScope(data.hasCalendarScope);
        setProjects(data.projects);
        setIsLoadingFetch(false);
      })
      .catch(() => {
        if (active) setIsLoadingFetch(false);
      });
    return () => {
      active = false;
    };
  }, []);

  // Auto-collapse desktop sidebar below lg (1024px) & close mobile drawer on lg+
  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(min-width: 1024px)");
    const syncLayout = (matches: boolean) => {
      if (!matches) {
        setSidebarOpen(false);
      } else {
        setMobileSidebarOpen(false);
      }
    };
    syncLayout(mq.matches);
    const onChange = (e: MediaQueryListEvent) => syncLayout(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  // Escape key dismissal for modals and mobile drawer
  useEffect(() => {
    if (!isModalOpen && !selectedDayDate && !mobileSidebarOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (isModalOpen) {
        setIsModalOpen(false);
      } else if (selectedDayDate) {
        setSelectedDayDate(null);
      } else if (mobileSidebarOpen) {
        setMobileSidebarOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isModalOpen, selectedDayDate, mobileSidebarOpen]);

  const currentYear = currentDate.getFullYear();
  const currentMonth = currentDate.getMonth();
  const monthNames = useMemo(() => t("jadwal.months").split(","), [t]);
  const dayNames = useMemo(() => t("jadwal.daysShort").split(","), [t]);
  const todayStr = formatLocalDateYmd(new Date());
  const selectedDateStr = formatLocalDateYmd(currentDate);

  const counts = useMemo(() => {
    let tasks = 0;
    let events = 0;
    let gcal = 0;
    let holidays = 0;
    for (const item of items) {
      if (item.kind === "task") tasks++;
      else if (item.kind === "event") events++;
      else if (item.kind === "gcal") gcal++;
      else if (item.kind === "holiday") holidays++;
    }
    return { tasks, events, gcal, holidays };
  }, [items]);

  const holidayDates = useMemo(() => {
    const set = new Set<string>();
    for (const item of items) {
      if (item.kind === "holiday" && item.tanggalMerah) {
        let cursor = parseLocalDateYmd(item.startDate);
        const end = parseLocalDateYmd(item.endDate);
        let guard = 0;
        while (cursor <= end && guard < 31) {
          set.add(formatLocalDateYmd(cursor));
          cursor = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate() + 1);
          guard++;
        }
      }
    }
    return set;
  }, [items]);

  const filteredItems = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return items.filter((item) => {
      if (item.kind === "task" && !filters.showTasks) return false;
      if (item.kind === "event" && !filters.showEvents) return false;
      if (item.kind === "gcal" && !filters.showGcal) return false;
      if (item.kind === "holiday" && !filters.showHolidays) return false;

      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        Boolean(item.note && item.note.toLowerCase().includes(q)) ||
        Boolean(item.assigneeName && item.assigneeName.toLowerCase().includes(q)) ||
        Boolean(item.projectName && item.projectName.toLowerCase().includes(q))
      );
    });
  }, [items, filters, searchTerm]);

  const calendarCells = useMemo(
    () => buildMonthCells(currentYear, currentMonth),
    [currentYear, currentMonth]
  );

  const weekRows = useMemo(() => {
    const rows: CalendarCell[][] = [];
    for (let r = 0; r < 6; r++) {
      rows.push(calendarCells.slice(r * 7, r * 7 + 7));
    }
    return rows;
  }, [calendarCells]);

  const navigatePeriod = (delta: -1 | 1) => {
    let next: Date;
    if (mode === "bulan") {
      const targetMonth = currentMonth + delta;
      const maxDay = new Date(currentYear, targetMonth + 1, 0).getDate();
      next = new Date(currentYear, targetMonth, Math.min(currentDate.getDate(), maxDay));
    } else if (mode === "minggu") {
      next = new Date(currentYear, currentMonth, currentDate.getDate() + delta * 7);
    } else {
      next = new Date(currentYear, currentMonth, currentDate.getDate() + delta);
    }
    setCurrentDate(next);
    setMiniMonthDate(new Date(next.getFullYear(), next.getMonth(), 1));
  };

  const goToToday = () => {
    const now = new Date();
    setCurrentDate(now);
    setMiniMonthDate(new Date(now.getFullYear(), now.getMonth(), 1));
  };

  const periodHeader = useMemo(() => {
    if (mode === "bulan") {
      return `${monthNames[currentMonth]} ${currentYear}`;
    }
    if (mode === "hari") {
      return currentDate.toLocaleDateString(locale, {
        day: "numeric",
        month: "long",
        year: "numeric",
      });
    }
    const weekStart = new Date(currentYear, currentMonth, currentDate.getDate() - currentDate.getDay());
    const weekEnd = new Date(
      weekStart.getFullYear(),
      weekStart.getMonth(),
      weekStart.getDate() + 6
    );
    if (
      weekStart.getFullYear() === weekEnd.getFullYear() &&
      weekStart.getMonth() === weekEnd.getMonth()
    ) {
      return `${monthNames[weekStart.getMonth()]} ${weekStart.getFullYear()}`;
    }
    const shortFmt = new Intl.DateTimeFormat(locale, { month: "short" });
    if (weekStart.getFullYear() === weekEnd.getFullYear()) {
      return `${shortFmt.format(weekStart)} - ${shortFmt.format(weekEnd)} ${weekEnd.getFullYear()}`;
    }
    return `${shortFmt.format(weekStart)} ${weekStart.getFullYear()} - ${shortFmt.format(weekEnd)} ${weekEnd.getFullYear()}`;
  }, [mode, monthNames, currentMonth, currentYear, currentDate, locale]);

  const muatAnggota = async (projectId: string) => {
    if (!projectId) {
      setAnggota([]);
      return;
    }
    const members = (await getProjectMembers(projectId)) as MemberOption[];
    setAnggota(members);
  };

  const openFormModal = (dateStr: string = "", item: CalendarItem | null = null, clickedDateStr?: string) => {
    if (item?.readOnly) {
      setSelectedDayDate(clickedDateStr || item.startDate);
      return;
    }
    setFormError(null);
    if (item) {
      setEditingId(item.id);
      setPushToGcal(false);
      const startObj = item.startIso ? new Date(item.startIso) : parseLocalDateYmd(item.startDate);
      const endObj =
        item.hasExplicitEnd && item.endIso ? new Date(item.endIso) : null;

      setFormData({
        title: item.title,
        category: item.quadrant || "Q2",
        fromDate: Number.isNaN(startObj.getTime()) ? `${item.startDate}T09:00` : toDatetimeLocalValue(startObj),
        toDate: endObj && !Number.isNaN(endObj.getTime()) ? toDatetimeLocalValue(endObj) : "",
        note: item.note || "",
        type: item.type || "TASK",
        projectId: item.projectId || "",
        assigneeId: item.assigneeId || "",
      });
      void muatAnggota(item.projectId || "");
    } else {
      setEditingId(null);
      setPushToGcal(hasCalendarScope);
      setAnggota([]);
      let defaultFrom: string;
      if (dateStr) {
        defaultFrom = `${dateStr}T09:00`;
      } else {
        const base = new Date(
          currentDate.getFullYear(),
          currentDate.getMonth(),
          currentDate.getDate(),
          new Date().getHours() + 1,
          0,
          0,
          0
        );
        defaultFrom = toDatetimeLocalValue(base);
      }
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

  const handleScheduleBacklogTask = (task: BacklogTaskItem) => {
    setFormError(null);
    setEditingId(task.id);
    setPushToGcal(false);
    const targetDate = formatLocalDateYmd(currentDate);
    const nextHour = Math.min(22, Math.max(8, new Date().getHours() + 1));
    const fromDate = `${targetDate}T${String(nextHour).padStart(2, "0")}:00`;
    const toDate = `${targetDate}T${String(nextHour + 1).padStart(2, "0")}:00`;
    setFormData({
      title: task.title,
      category: task.quadrant || "Q2",
      fromDate,
      toDate,
      note: task.note || "",
      type: task.type || "TASK",
      projectId: task.projectId || "",
      assigneeId: task.assigneeId || "",
    });
    void muatAnggota(task.projectId || "");
    setMobileSidebarOpen(false);
    setIsModalOpen(true);
  };

  const handleTaskDropOnSlot = (taskId: string, dateYmd: string, hour: number) => {
    const task = backlogTasks.find((tk) => tk.id === taskId);
    if (!task) return;
    const hh = String(hour).padStart(2, "0");
    const fromDate = `${dateYmd}T${hh}:00`;
    const toDate =
      hour < 23 ? `${dateYmd}T${String(hour + 1).padStart(2, "0")}:00` : `${dateYmd}T23:59`;

    startTransition(async () => {
      try {
        await editTask(
          task.id,
          task.title,
          task.quadrant || "Q2",
          fromDate,
          task.projectId || "",
          task.type || "TASK",
          toDate,
          task.note || "",
          task.assigneeId || ""
        );
        await fetchData();
        showNotice(
          true,
          lang === "en"
            ? `Time-blocked "${task.title}" on ${dateYmd} at ${hh}:00.`
            : `Tugas "${task.title}" dijadwalkan pada ${dateYmd} pukul ${hh}:00.`
        );
      } catch {
        showNotice(
          false,
          lang === "en"
            ? "Failed to time-block task."
            : "Gagal menjadwalkan tugas ke slot waktu."
        );
      }
    });
  };

  const handleSlotClick = (dateStr: string, hour: number) => {
    setFormError(null);
    setEditingId(null);
    setPushToGcal(hasCalendarScope);
    setAnggota([]);
    const hh = String(hour).padStart(2, "0");
    const fromDate = `${dateStr}T${hh}:00`;
    const toDate =
      hour < 23
        ? `${dateStr}T${String(hour + 1).padStart(2, "0")}:00`
        : `${dateStr}T23:59`;

    setFormData({
      title: "",
      category: "Q2",
      fromDate,
      toDate,
      note: "",
      type: "EVENT",
      projectId: "",
      assigneeId: "",
    });
    setIsModalOpen(true);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.title.trim()) return;

    if (formData.fromDate && formData.toDate) {
      const fromMs = Date.parse(formData.fromDate);
      const toMs = Date.parse(formData.toDate);
      if (!Number.isNaN(fromMs) && !Number.isNaN(toMs) && toMs < fromMs) {
        setFormError(
          lang === "en"
            ? "End date/time must be after or equal to start date/time."
            : "Tanggal/waktu selesai harus sama atau setelah waktu mulai."
        );
        return;
      }
    }
    setFormError(null);

    const shouldPushToGcal =
      !editingId && formData.type === "EVENT" && hasCalendarScope && pushToGcal;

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

      if (shouldPushToGcal) {
        try {
          const startDateObj = new Date(formData.fromDate);
          const endDateObj = formData.toDate ? new Date(formData.toDate) : null;
          const res = await fetch("/api/jadwal/gcal", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              title: formData.title.trim(),
              startIso: !Number.isNaN(startDateObj.getTime())
                ? startDateObj.toISOString()
                : undefined,
              endIso:
                endDateObj && !Number.isNaN(endDateObj.getTime())
                  ? endDateObj.toISOString()
                  : undefined,
              description: formData.note.trim() || undefined,
              allDay: false,
            }),
          });
          if (res.ok) {
            showNotice(
              true,
              lang === "en"
                ? "Event saved & pushed to Google Calendar."
                : "Acara tersimpan & dikirim ke Google Calendar."
            );
          } else {
            const errJson = (await res.json().catch(() => ({}))) as { error?: string };
            showNotice(
              false,
              errJson.error ||
                (lang === "en"
                  ? "Saved in LockIn, but failed to push to Google Calendar."
                  : "Tersimpan di LockIn, namun gagal mengirim ke Google Calendar.")
            );
          }
        } catch {
          showNotice(
            false,
            lang === "en"
              ? "Saved in LockIn, but network error pushing to Google Calendar."
              : "Tersimpan di LockIn, namun gagal terhubung ke Google Calendar."
          );
        }
      }

      await fetchData();
      setIsModalOpen(false);
    });
  };

  const handleToggle = (id: string, currentStatus: string) => {
    startTransition(async () => {
      await toggleTaskStatus(id, currentStatus);
      await fetchData();
    });
  };

  const handleDelete = (id: string) => {
    if (confirm(t("jadwal.confirmDelete"))) {
      startTransition(async () => {
        await deleteTask(id);
        await fetchData();
        setIsModalOpen(false);
      });
    }
  };

  const selectedDayItems = useMemo(() => {
    if (!selectedDayDate) return [];
    return getItemsOverlappingDate(filteredItems, selectedDayDate);
  }, [filteredItems, selectedDayDate]);

  const modeLabels: Record<ViewMode, string> = {
    bulan: t("jadwal.modeMonth"),
    minggu: t("jadwal.modeWeek"),
    hari: t("jadwal.modeDay"),
  };

  const handleSidebarToggleClick = () => {
    if (typeof window !== "undefined" && window.matchMedia("(min-width: 1024px)").matches) {
      setSidebarOpen((prev) => !prev);
    } else {
      setMobileSidebarOpen((prev) => !prev);
    }
  };

  return (
    <div className="h-full flex flex-col overflow-hidden p-4 md:p-6 gap-4 relative">
      {/* Top Toolbar */}
      <header className="shrink-0 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 md:gap-3">
          <button
            type="button"
            onClick={handleSidebarToggleClick}
            aria-label={lang === "en" ? "Toggle calendar sidebar" : "Buka/tutup sidebar kalender"}
            title={lang === "en" ? "Toggle sidebar" : "Toggle sidebar"}
            className="p-2 rounded-xl bg-white dark:bg-[#111827] border border-venus/40 dark:border-slate-700 text-galaxy/75 dark:text-slate-200 hover:bg-milkyway dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <PanelLeft className="w-4 h-4" />
          </button>

          <h1 className="text-xl md:text-2xl font-extrabold text-galaxy dark:text-slate-100 flex items-center gap-2">
            <CalendarDays className="w-6 h-6 text-planetary dark:text-blue-400 shrink-0" />
            <span>{t("jadwal.title")}</span>
          </h1>

          <button
            type="button"
            onClick={goToToday}
            className="px-3.5 py-1.5 bg-white dark:bg-[#111827] border border-venus/50 dark:border-slate-700 rounded-full text-xs md:text-sm font-bold text-galaxy dark:text-slate-200 hover:bg-milkyway dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            {t("jadwal.today")}
          </button>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => navigatePeriod(-1)}
              aria-label={lang === "en" ? "Previous period" : "Periode sebelumnya"}
              className="p-1.5 bg-white dark:bg-[#111827] border border-venus/40 dark:border-slate-700 rounded-full hover:bg-milkyway dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4 text-galaxy/75 dark:text-slate-300" />
            </button>
            <button
              type="button"
              onClick={() => navigatePeriod(1)}
              aria-label={lang === "en" ? "Next period" : "Periode berikutnya"}
              className="p-1.5 bg-white dark:bg-[#111827] border border-venus/40 dark:border-slate-700 rounded-full hover:bg-milkyway dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <ChevronRight className="w-4 h-4 text-galaxy/75 dark:text-slate-300" />
            </button>
          </div>

          <h2 className="text-base md:text-lg font-extrabold text-galaxy dark:text-slate-100 min-w-[140px]">
            {periodHeader}
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2 md:gap-3">
          {/* Interactive Search Input */}
          <div className="relative flex items-center">
            <Search className="w-4 h-4 text-galaxy/45 dark:text-slate-400 absolute left-3 pointer-events-none" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder={lang === "en" ? "Search schedule..." : "Cari jadwal..."}
              className="w-40 sm:w-52 pl-9 pr-7 py-1.5 rounded-xl bg-white dark:bg-[#111827] border border-venus/45 dark:border-slate-700 text-xs md:text-sm text-galaxy dark:text-slate-100 placeholder:text-galaxy/40 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-planetary/35 dark:focus:ring-blue-500/40"
            />
            {searchTerm && (
              <button
                type="button"
                onClick={() => setSearchTerm("")}
                aria-label={lang === "en" ? "Clear search" : "Hapus pencarian"}
                className="absolute right-2 text-galaxy/45 dark:text-slate-400 hover:text-galaxy dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* View Mode Switcher */}
          <div className="flex rounded-xl overflow-hidden border border-venus/50 dark:border-slate-700 bg-white dark:bg-[#111827]">
            {(["bulan", "minggu", "hari"] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                className={`px-3 py-1.5 text-xs font-bold transition-colors cursor-pointer ${
                  mode === m
                    ? "bg-planetary dark:bg-blue-600 text-white"
                    : "text-galaxy/70 dark:text-slate-300 hover:bg-milkyway dark:hover:bg-slate-800"
                }`}
              >
                {modeLabels[m]}
              </button>
            ))}
          </div>

          {/* Create Button visible on mobile/tablet or whenever desktop sidebar is collapsed */}
          <button
            type="button"
            onClick={() => openFormModal()}
            className={`${
              sidebarOpen ? "inline-flex lg:hidden" : "inline-flex"
            } items-center gap-1.5 bg-planetary dark:bg-blue-600 text-white px-3.5 py-1.5 rounded-xl font-bold text-xs md:text-sm hover:bg-galaxy dark:hover:bg-blue-500 shadow-sm cursor-pointer`}
          >
            <Plus className="w-4 h-4" />
            <span>{t("jadwal.create")}</span>
          </button>
        </div>
      </header>

      {statusNotice && (
        <div
          role={statusNotice.ok ? "status" : "alert"}
          className={`shrink-0 flex items-center justify-between gap-2 px-4 py-2 rounded-xl text-xs font-bold border ${
            statusNotice.ok
              ? "bg-emerald-50 dark:bg-emerald-950/60 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200"
              : "bg-rose-50 dark:bg-rose-950/60 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200"
          }`}
        >
          <span className="flex items-center gap-2">
            {statusNotice.ok ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{statusNotice.text}</span>
          </span>
          <button
            type="button"
            onClick={() => setStatusNotice(null)}
            aria-label={lang === "en" ? "Dismiss notification" : "Tutup notifikasi"}
            className="opacity-70 hover:opacity-100 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Main Content Area: Collapsible Sidebar + Calendar Canvas */}
      <div className="flex-1 min-h-0 flex gap-4 overflow-hidden">
        {/* Desktop Collapsible Sidebar (auto-collapsed below lg) */}
        {sidebarOpen && (
          <aside className="hidden lg:flex w-64 shrink-0 flex-col min-h-0">
            <CalendarSidebar
              lang={lang}
              t={t}
              monthNames={monthNames}
              todayStr={todayStr}
              selectedDateStr={selectedDateStr}
              miniMonthDate={miniMonthDate}
              onPrevMiniMonth={() =>
                setMiniMonthDate((d) => new Date(d.getFullYear(), d.getMonth() - 1, 1))
              }
              onNextMiniMonth={() =>
                setMiniMonthDate((d) => new Date(d.getFullYear(), d.getMonth() + 1, 1))
              }
              onSelectMiniDate={(cell) => {
                setCurrentDate(new Date(cell.year, cell.month, cell.day));
                setMiniMonthDate(new Date(cell.year, cell.month, 1));
              }}
              onCreateClick={() => openFormModal()}
              filters={filters}
              onToggleFilter={handleToggleFilter}
              counts={counts}
              holidayDates={holidayDates}
              backlogTasks={backlogTasks}
              onScheduleBacklogTask={handleScheduleBacklogTask}
              mode={mode}
            />
          </aside>
        )}

        {/* Mobile / Tablet Drawer Sidebar (z-[110] above global Sidebar z-[100]) */}
        {mobileSidebarOpen && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label={lang === "en" ? "Calendar sidebar" : "Sidebar kalender"}
            className="lg:hidden fixed inset-0 z-[110] bg-galaxy/40 dark:bg-black/65 backdrop-blur-xs flex"
          >
            <div className="w-72 max-w-[85vw] bg-[#F8F9FB] dark:bg-[#0B101B] h-full p-4 flex flex-col gap-3 shadow-2xl border-r border-venus/40 dark:border-slate-800">
              <div className="flex items-center justify-between">
                <span className="text-sm font-extrabold text-galaxy dark:text-slate-100">
                  {t("jadwal.title")}
                </span>
                <button
                  type="button"
                  onClick={() => setMobileSidebarOpen(false)}
                  aria-label={lang === "en" ? "Close calendar sidebar" : "Tutup sidebar kalender"}
                  className="p-1.5 rounded-lg text-galaxy/60 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex-1 min-h-0">
                <CalendarSidebar
                  lang={lang}
                  t={t}
                  monthNames={monthNames}
                  todayStr={todayStr}
                  selectedDateStr={selectedDateStr}
                  miniMonthDate={miniMonthDate}
                  onPrevMiniMonth={() =>
                    setMiniMonthDate((d) => new Date(d.getFullYear(), d.getMonth() - 1, 1))
                  }
                  onNextMiniMonth={() =>
                    setMiniMonthDate((d) => new Date(d.getFullYear(), d.getMonth() + 1, 1))
                  }
                  onSelectMiniDate={(cell) => {
                    setCurrentDate(new Date(cell.year, cell.month, cell.day));
                    setMiniMonthDate(new Date(cell.year, cell.month, 1));
                    setMobileSidebarOpen(false);
                  }}
                  onCreateClick={() => {
                    setMobileSidebarOpen(false);
                    openFormModal();
                  }}
                  filters={filters}
                  onToggleFilter={handleToggleFilter}
                  counts={counts}
                  holidayDates={holidayDates}
                  backlogTasks={backlogTasks}
                  onScheduleBacklogTask={handleScheduleBacklogTask}
                  mode={mode}
                />
              </div>
            </div>
            <div className="flex-1" onClick={() => setMobileSidebarOpen(false)} />
          </div>
        )}

        {/* Main Calendar Canvas */}
        <section className="flex-1 min-w-0 min-h-0 flex flex-col bg-white dark:bg-[#111827] rounded-2xl border border-venus/40 dark:border-slate-800 overflow-hidden shadow-xs">
          {isLoadingFetch ? (
            <div className="flex-1 flex items-center justify-center">
              <Loader2 className="w-8 h-8 text-planetary dark:text-blue-400 animate-spin" />
            </div>
          ) : mode === "bulan" ? (
            <div className="flex-1 min-h-0 flex flex-col">
              {/* Sun-Sat Header */}
              <div className="grid grid-cols-7 border-b border-venus/40 dark:border-slate-800 bg-[#F8F9FB] dark:bg-slate-900/80 shrink-0">
                {dayNames.map((day, idx) => (
                  <div
                    key={day}
                    className={`py-2.5 text-center text-[10px] md:text-xs font-bold tracking-wider ${
                      idx === 0
                        ? "text-rose-500 dark:text-rose-400"
                        : "text-galaxy/60 dark:text-slate-400"
                    }`}
                  >
                    {day}
                  </div>
                ))}
              </div>

              {/* 6-Week Grid with Multi-Day Spanning Bars */}
              <div className="flex-1 min-h-0 grid grid-rows-6 divide-y divide-venus/30 dark:divide-slate-800">
                {weekRows.map((weekCells, weekIdx) => {
                  const weekStart = weekCells[0].dateStr;
                  const weekEnd = weekCells[6].dateStr;

                  const spanningItems = filteredItems
                    .filter(
                      (item) =>
                        isSpanningItem(item) &&
                        item.startDate <= weekEnd &&
                        item.endDate >= weekStart
                    )
                    .sort((a, b) => {
                      if (a.startDate !== b.startDate) return a.startDate.localeCompare(b.startDate);
                      if (a.endDate !== b.endDate) return b.endDate.localeCompare(a.endDate);
                      if (a.kind === "holiday" && b.kind !== "holiday") return -1;
                      if (b.kind === "holiday" && a.kind !== "holiday") return 1;
                      return a.title.localeCompare(b.title);
                    });

                  const laneLastEndCols: number[] = [];
                  const placements: MonthSpanPlacement[] = [];

                  for (const item of spanningItems) {
                    const clampedStart = item.startDate < weekStart ? weekStart : item.startDate;
                    const clampedEnd = item.endDate > weekEnd ? weekEnd : item.endDate;
                    const startCol = weekCells.findIndex((c) => c.dateStr === clampedStart);
                    const endCol = weekCells.findIndex((c) => c.dateStr === clampedEnd);
                    if (startCol === -1 || endCol === -1 || endCol < startCol) continue;

                    let laneIdx = -1;
                    for (let l = 0; l < laneLastEndCols.length; l++) {
                      if (laneLastEndCols[l] < startCol) {
                        laneIdx = l;
                        laneLastEndCols[l] = endCol;
                        break;
                      }
                    }
                    if (laneIdx === -1) {
                      laneIdx = laneLastEndCols.length;
                      laneLastEndCols.push(endCol);
                    }

                    placements.push({
                      item,
                      startCol,
                      endCol,
                      span: endCol - startCol + 1,
                      lane: laneIdx,
                      roundLeft: item.startDate >= weekStart,
                      roundRight: item.endDate <= weekEnd,
                    });
                  }

                  const visiblePlacements = placements.filter(
                    (p) => p.lane < MAX_MONTH_SPAN_LANES
                  );

                  return (
                    <div key={`week-${weekIdx}`} className="relative min-h-0">
                      {/* 7 Day Cells */}
                      <div className="grid grid-cols-7 divide-x divide-venus/30 dark:divide-slate-800 h-full">
                        {weekCells.map((cell, dow) => {
                          const isToday = cell.dateStr === todayStr;
                          const isSelected = cell.dateStr === selectedDateStr;
                          const isRedDay =
                            (dow === 0 || holidayDates.has(cell.dateStr)) && !isToday;

                          // Highest visible spanning lane occupying this column (0..MAX_MONTH_SPAN_LANES)
                          let maxColLane = -1;
                          for (const p of visiblePlacements) {
                            if (dow >= p.startCol && dow <= p.endCol && p.lane > maxColLane) {
                              maxColLane = p.lane;
                            }
                          }
                          const occupiedSpanRows = maxColLane + 1;

                          const hiddenSpanCount = placements.filter(
                            (p) =>
                              p.lane >= MAX_MONTH_SPAN_LANES && dow >= p.startCol && dow <= p.endCol
                          ).length;

                          const dayTimedItems = filteredItems
                            .filter(
                              (item) =>
                                !isSpanningItem(item) && item.startDate === cell.dateStr
                            )
                            .sort(compareDayItems);

                          const allDayItems = getItemsOverlappingDate(filteredItems, cell.dateStr);
                          const needsMoreRow =
                            hiddenSpanCount > 0 ||
                            occupiedSpanRows + dayTimedItems.length > MAX_MONTH_CELL_ROWS;
                          const availableTimedSlots = Math.max(
                            0,
                            MAX_MONTH_CELL_ROWS - (needsMoreRow ? 1 : 0) - occupiedSpanRows
                          );
                          const visibleTimed = dayTimedItems.slice(0, availableTimedSlots);
                          const hiddenTimedCount = Math.max(
                            0,
                            dayTimedItems.length - visibleTimed.length
                          );
                          const totalHidden = hiddenSpanCount + hiddenTimedCount;

                          return (
                            <div
                              key={cell.dateStr}
                              onClick={() => {
                                setCurrentDate(new Date(cell.year, cell.month, cell.day));
                                if (allDayItems.length > 0) {
                                  setSelectedDayDate(cell.dateStr);
                                } else {
                                  openFormModal(cell.dateStr);
                                }
                              }}
                              onDragOver={(e) => {
                                e.preventDefault();
                                e.dataTransfer.dropEffect = "move";
                                if (dragOverMonthDate !== cell.dateStr) {
                                  setDragOverMonthDate(cell.dateStr);
                                }
                              }}
                              onDragLeave={(e) => {
                                if (
                                  dragOverMonthDate === cell.dateStr &&
                                  !e.currentTarget.contains(e.relatedTarget as Node | null)
                                ) {
                                  setDragOverMonthDate(null);
                                }
                              }}
                              onDrop={(e) => {
                                e.preventDefault();
                                setDragOverMonthDate(null);
                                const taskId =
                                  e.dataTransfer.getData("application/x-lockin-task-id") ||
                                  e.dataTransfer.getData("text/plain");
                                if (taskId.trim()) {
                                  handleTaskDropOnSlot(taskId.trim(), cell.dateStr, 9);
                                }
                              }}
                              className={`min-w-0 pt-1 px-1 md:px-1.5 pb-1 flex flex-col cursor-pointer transition-colors overflow-hidden ${
                                dragOverMonthDate === cell.dateStr
                                  ? "bg-planetary/15 dark:bg-blue-500/25 ring-2 ring-inset ring-planetary/60 dark:ring-blue-400/70"
                                  : !cell.isCurrentMonth
                                  ? "bg-slate-50/75 dark:bg-[#0D1322]"
                                  : "bg-white dark:bg-[#111827]"
                              } ${
                                isSelected && !isToday && dragOverMonthDate !== cell.dateStr
                                  ? "ring-1 ring-inset ring-planetary/30 dark:ring-blue-500/35"
                                  : ""
                              } hover:bg-milkyway/80 dark:hover:bg-slate-800/50`}
                            >
                              {/* Day Number Header (fixed 24px height + 2px margin -> 30px top offset) */}
                              <div className="h-6 mb-0.5 flex items-center justify-center shrink-0">
                                <span
                                  className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold ${
                                    isToday
                                      ? "bg-[#1a73e8] dark:bg-blue-600 text-white shadow-xs"
                                      : !cell.isCurrentMonth
                                      ? "text-galaxy/35 dark:text-slate-600"
                                      : isRedDay
                                      ? "text-rose-600 dark:text-rose-400"
                                      : "text-galaxy/80 dark:text-slate-200"
                                  }`}
                                >
                                  {cell.day}
                                </span>
                              </div>

                              {/* Spacer reserving exact height for spanning lanes on this column */}
                              {occupiedSpanRows > 0 && (
                                <div
                                  style={{ height: `${occupiedSpanRows * 20}px` }}
                                  className="shrink-0"
                                />
                              )}

                              {/* Compact Timed Items */}
                              <div className="flex-1 min-h-0 flex flex-col gap-0.5 overflow-hidden">
                                {visibleTimed.map((item) => {
                                  const colors = getItemColorClasses(item);
                                  const timeLabel = formatShortTimeFromIso(item.startIso, locale);

                                  return (
                                    <button
                                      key={`m-timed-${item.id}`}
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        openFormModal("", item, cell.dateStr);
                                      }}
                                      title={item.title}
                                      className={`w-full text-left flex items-center gap-1 px-1 py-0.5 rounded text-[10px] md:text-[11px] font-semibold truncate hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-colors cursor-pointer ${
                                        item.status === "DONE" && item.kind === "task"
                                          ? "line-through text-galaxy/45 dark:text-slate-500"
                                          : "text-galaxy/85 dark:text-slate-200"
                                      }`}
                                    >
                                      <span
                                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${colors.dot}`}
                                      />
                                      <span className="truncate">
                                        {timeLabel ? `${timeLabel} ` : ""}
                                        {item.title}
                                      </span>
                                    </button>
                                  );
                                })}

                                {totalHidden > 0 && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setSelectedDayDate(cell.dateStr);
                                    }}
                                    className="text-left px-1 text-[10px] font-bold text-planetary dark:text-blue-400 hover:underline cursor-pointer shrink-0"
                                  >
                                    +{totalHidden} {t("jadwal.more")}
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      {/* Spanning Multi-Day & All-Day Overlay Grid */}
                      {visiblePlacements.length > 0 && (
                        <div
                          className="absolute top-[30px] inset-x-0 pointer-events-none grid grid-cols-7 gap-y-[2px]"
                          style={{ gridAutoRows: "18px" }}
                        >
                          {visiblePlacements.map((p) => {
                            const colors = getItemColorClasses(p.item);
                            const edgeClasses = `${
                              p.roundLeft
                                ? "ml-1 rounded-l-md"
                                : "-ml-[1px] rounded-l-none border-l-0"
                            } ${
                              p.roundRight
                                ? "mr-1 rounded-r-md"
                                : "-mr-[1px] rounded-r-none border-r-0"
                            }`;

                            return (
                              <button
                                key={`m-span-${p.item.id}-${weekIdx}-${p.startCol}`}
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openFormModal("", p.item, weekCells[p.startCol]?.dateStr);
                                }}
                                style={{
                                  gridColumn: `${p.startCol + 1} / span ${p.span}`,
                                  gridRow: `${p.lane + 1}`,
                                }}
                                title={p.item.title}
                                className={`pointer-events-auto h-[18px] px-1.5 text-[10px] md:text-[11px] font-bold flex items-center gap-1 truncate text-left transition-colors cursor-pointer ${edgeClasses} ${colors.pill}`}
                              >
                                <span className="truncate">{p.item.title}</span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <CalendarTimeGrid
              mode={mode}
              currentDate={currentDate}
              items={filteredItems}
              locale={locale}
              lang={lang}
              todayStr={todayStr}
              onSelectDay={(date) => {
                setCurrentDate(date);
                setMiniMonthDate(new Date(date.getFullYear(), date.getMonth(), 1));
                setMode("hari");
              }}
              onSlotClick={handleSlotClick}
              onItemClick={(item, clickedDateStr) => openFormModal("", item, clickedDateStr)}
              onTaskDropOnSlot={handleTaskDropOnSlot}
            />
          )}
        </section>
      </div>

      {/* Day Details Modal */}
      {selectedDayDate && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={lang === "en" ? "Day schedule details" : "Detail jadwal harian"}
          onClick={(e) => {
            if (e.target === e.currentTarget) setSelectedDayDate(null);
          }}
          className="fixed inset-0 bg-galaxy/50 dark:bg-black/70 backdrop-blur-xs flex items-center justify-center z-[115] p-4"
        >
          <div className="bg-white dark:bg-[#111827] border border-venus/30 dark:border-slate-800 w-full max-w-md rounded-3xl shadow-2xl p-6 max-h-[80vh] flex flex-col">
            <div className="flex justify-between items-center mb-4 gap-3">
              <h3 className="font-extrabold text-lg md:text-xl text-galaxy dark:text-slate-100">
                {parseLocalDateYmd(selectedDayDate).toLocaleDateString(locale, {
                  weekday: "long",
                  day: "numeric",
                  month: "long",
                  year: "numeric",
                })}
              </h3>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => openFormModal(selectedDayDate)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-planetary/10 dark:bg-blue-950/60 text-planetary dark:text-blue-300 text-xs font-bold hover:bg-planetary/20 dark:hover:bg-blue-900/60 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{lang === "en" ? "Add" : "Tambah"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedDayDate(null)}
                  aria-label={lang === "en" ? "Close day details" : "Tutup detail harian"}
                  className="text-galaxy/50 dark:text-slate-400 hover:text-red-500 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto space-y-2.5 custom-scrollbar pr-1">
              {selectedDayItems.length === 0 ? (
                <p className="text-sm text-galaxy/50 dark:text-slate-400 text-center py-6">
                  {t("jadwal.emptyDay")}
                </p>
              ) : (
                selectedDayItems.map((item) => {
                  const isTask = item.kind === "task";
                  const isHoliday = item.kind === "holiday";
                  const isGcal = item.kind === "gcal";
                  const colors = getItemColorClasses(item);
                  const isMultiDay = item.startDate < item.endDate;

                  const timeText = item.allDay
                    ? lang === "en"
                      ? "All day"
                      : "Sepanjang hari"
                    : `${formatShortTimeFromIso(item.startIso, locale)}${
                        item.endIso ? ` - ${formatShortTimeFromIso(item.endIso, locale)}` : ""
                      }`;

                  return (
                    <div
                      key={`detail-${item.id}`}
                      className={`flex items-center justify-between gap-3 p-3 rounded-xl border ${colors.pill}`}
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        {isTask && !item.readOnly ? (
                          <button
                            type="button"
                            onClick={() => handleToggle(item.id, item.status || "TODO")}
                            aria-label={
                              item.status === "DONE"
                                ? lang === "en"
                                  ? `Mark "${item.title}" as incomplete`
                                  : `Tandai "${item.title}" belum selesai`
                                : lang === "en"
                                  ? `Mark "${item.title}" as complete`
                                  : `Tandai "${item.title}" selesai`
                            }
                            className="mt-0.5 hover:scale-110 shrink-0 cursor-pointer"
                          >
                            <CheckCircle2
                              className={`w-5 h-5 ${
                                item.status === "DONE"
                                  ? "text-emerald-600 dark:text-emerald-400"
                                  : "text-sky-600/45 dark:text-sky-400/50"
                              }`}
                            />
                          </button>
                        ) : (
                          <div className="mt-0.5 w-5 h-5 rounded-full bg-white/70 dark:bg-slate-900/60 flex items-center justify-center shrink-0">
                            <CalendarDays className="w-3 h-3" />
                          </div>
                        )}
                        <div className="min-w-0">
                          <p
                            className={`text-sm font-bold leading-snug ${
                              item.status === "DONE" && isTask ? "line-through opacity-70" : ""
                            }`}
                          >
                            {item.title}
                          </p>
                          <p className="text-[11px] font-semibold opacity-80 mt-0.5">
                            {isMultiDay ? `${item.startDate} → ${item.endDate} · ` : ""}
                            {timeText}
                          </p>
                          {item.assigneeName && (
                            <p className="text-[10px] font-bold opacity-85 mt-0.5">
                              {item.assigneeName}
                            </p>
                          )}
                          {item.note && (
                            <p className="text-[10px] opacity-75 mt-1 italic leading-tight line-clamp-2">
                              {item.note}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {isGcal ? (
                          <span className="px-2 py-0.5 rounded-md bg-indigo-200/80 dark:bg-indigo-900/70 text-indigo-800 dark:text-indigo-200 text-[10px] font-extrabold">
                            GCal
                          </span>
                        ) : isHoliday ? (
                          <span className="px-2 py-0.5 rounded-md bg-white/75 dark:bg-slate-900/60 text-[10px] font-extrabold">
                            {item.tanggalMerah
                              ? lang === "en"
                                ? "Holiday"
                                : "Libur"
                              : lang === "en"
                              ? "Observance"
                              : "Peringatan"}
                          </span>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedDayDate(null);
                                openFormModal("", item);
                              }}
                              aria-label={
                                lang === "en"
                                  ? `Edit "${item.title}"`
                                  : `Ubah "${item.title}"`
                              }
                              className="p-1.5 rounded-lg hover:bg-white/60 dark:hover:bg-slate-800/70 cursor-pointer"
                            >
                              <Edit className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDelete(item.id)}
                              aria-label={
                                lang === "en"
                                  ? `Delete "${item.title}"`
                                  : `Hapus "${item.title}"`
                              }
                              className="p-1.5 rounded-lg hover:bg-red-100/80 dark:hover:bg-red-950/60 hover:text-red-600 cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* Create / Edit Modal */}
      {isModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={editingId ? t("jadwal.modalEdit") : t("jadwal.modalAdd")}
          onClick={(e) => {
            if (e.target === e.currentTarget) setIsModalOpen(false);
          }}
          className="fixed inset-0 bg-slate-900/40 dark:bg-black/70 backdrop-blur-xs flex items-center justify-center z-[120] p-4"
        >
          <div className="bg-white dark:bg-[#111827] border border-venus/30 dark:border-slate-800 w-full max-w-md rounded-[20px] shadow-2xl p-6 md:p-8 relative max-h-[90vh] overflow-y-auto custom-scrollbar">
            <button
              type="button"
              onClick={() => setIsModalOpen(false)}
              aria-label={lang === "en" ? "Close modal" : "Tutup jendela"}
              className="absolute top-6 right-6 text-slate-400 hover:text-red-500 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
            <h3 className="font-extrabold text-[#1e3a8a] dark:text-slate-100 text-xl mb-5">
              {editingId ? t("jadwal.modalEdit") : t("jadwal.modalAdd")}
            </h3>

            <form onSubmit={handleSave} className="space-y-4">
              <div className="flex bg-[#f1f5f9] dark:bg-slate-800 rounded-xl p-1">
                <button
                  type="button"
                  onClick={() => setFormData({ ...formData, type: "TASK" })}
                  className={`flex-1 py-2 text-sm font-bold rounded-lg transition-all cursor-pointer ${
                    formData.type === "TASK"
                      ? "bg-white dark:bg-slate-700 text-sky-700 dark:text-sky-300 shadow-xs"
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
                      ? "bg-white dark:bg-slate-700 text-amber-600 dark:text-amber-300 shadow-xs"
                      : "text-slate-500 dark:text-slate-400"
                  }`}
                >
                  {t("jadwal.typeEvent")}
                </button>
              </div>

              <div className={`grid gap-4 ${formData.projectId ? "grid-cols-2" : "grid-cols-1"}`}>
                <div>
                  <label className="block text-sm font-bold text-slate-600 dark:text-slate-300 mb-1.5">
                    {t("common.project")}
                  </label>
                  <select
                    value={formData.projectId}
                    onChange={(e) => {
                      const pid = e.target.value;
                      setFormData({ ...formData, projectId: pid, assigneeId: "" });
                      void muatAnggota(pid);
                    }}
                    className="w-full bg-[#f1f5f9] dark:bg-slate-800 border border-transparent dark:border-slate-700 rounded-xl px-3 py-2.5 text-sm text-galaxy dark:text-slate-100"
                  >
                    <option value="">{t("common.noProject")}</option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
                {formData.projectId && (
                  <div>
                    <label className="block text-sm font-bold text-slate-600 dark:text-slate-300 mb-1.5">
                      {t("common.assignedTo")}
                    </label>
                    <select
                      value={formData.assigneeId}
                      onChange={(e) => setFormData({ ...formData, assigneeId: e.target.value })}
                      className="w-full bg-[#f1f5f9] dark:bg-slate-800 border border-transparent dark:border-slate-700 rounded-xl px-3 py-2.5 text-sm text-galaxy dark:text-slate-100"
                    >
                      <option value="">{t("common.unassigned")}</option>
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
                <label className="block text-sm font-bold text-slate-600 dark:text-slate-300 mb-1.5">
                  {t("jadwal.fieldTitle")}
                </label>
                <input
                  type="text"
                  autoFocus
                  required
                  value={formData.title}
                  onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                  className="w-full bg-[#f1f5f9] dark:bg-slate-800 border border-transparent dark:border-slate-700 rounded-xl px-4 py-2.5 text-sm text-galaxy dark:text-slate-100 focus:ring-2 focus:ring-[#1e3a8a]/40 focus:bg-white dark:focus:bg-slate-800 outline-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-bold text-slate-600 dark:text-slate-300 mb-1.5">
                    {t("jadwal.fieldFrom")}
                  </label>
                  <input
                    type="datetime-local"
                    required
                    value={formData.fromDate}
                    onChange={(e) => {
                      setFormError(null);
                      setFormData({ ...formData, fromDate: e.target.value });
                    }}
                    className="w-full bg-[#f1f5f9] dark:bg-slate-800 border border-transparent dark:border-slate-700 rounded-xl px-3 py-2.5 text-sm text-galaxy dark:text-slate-100 focus:ring-2 focus:ring-[#1e3a8a]/40 focus:bg-white dark:focus:bg-slate-800 outline-none"
                  />
                </div>
                <div>
                  <label className="block text-sm font-bold text-slate-600 dark:text-slate-300 mb-1.5">
                    {t("jadwal.fieldTo")}
                  </label>
                  <input
                    type="datetime-local"
                    min={formData.fromDate || undefined}
                    value={formData.toDate}
                    onChange={(e) => {
                      setFormError(null);
                      setFormData({ ...formData, toDate: e.target.value });
                    }}
                    className={`w-full bg-[#f1f5f9] dark:bg-slate-800 border rounded-xl px-3 py-2.5 text-sm text-galaxy dark:text-slate-100 focus:ring-2 focus:bg-white dark:focus:bg-slate-800 outline-none ${
                      formError
                        ? "border-rose-400 dark:border-rose-500 focus:ring-rose-400/40"
                        : "border-transparent dark:border-slate-700 focus:ring-[#1e3a8a]/40"
                    }`}
                  />
                </div>
              </div>

              {formError && (
                <div
                  role="alert"
                  className="flex items-center gap-2 rounded-xl border border-rose-200 dark:border-rose-900/70 bg-rose-50 dark:bg-rose-950/50 px-3 py-2 text-xs font-bold text-rose-700 dark:text-rose-300"
                >
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              {!editingId && formData.type === "EVENT" && (
                <div className="rounded-xl border border-indigo-200/70 dark:border-indigo-900/60 bg-indigo-50/50 dark:bg-indigo-950/30 p-3 space-y-1.5">
                  <label
                    className={`flex items-center gap-2.5 text-xs font-bold ${
                      hasCalendarScope
                        ? "text-indigo-900 dark:text-indigo-200 cursor-pointer"
                        : "text-slate-500 dark:text-slate-400 cursor-not-allowed"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={hasCalendarScope && pushToGcal}
                      disabled={!hasCalendarScope}
                      onChange={(e) => setPushToGcal(e.target.checked)}
                      className="w-4 h-4 rounded accent-indigo-600 cursor-pointer disabled:cursor-not-allowed"
                    />
                    <span>
                      {lang === "en"
                        ? "Push to Google Calendar"
                        : "Kirim ke Google Calendar"}
                    </span>
                  </label>
                  {!hasCalendarScope && (
                    <p className="text-[11px] text-slate-600 dark:text-slate-400 pl-6 leading-snug">
                      {lang === "en" ? (
                        <>
                          2-way sync requires Google Calendar permission.{" "}
                          <Link
                            href="/dashboard/settings"
                            className="font-bold text-planetary dark:text-blue-400 underline"
                          >
                            Reconnect in Settings
                          </Link>
                          .
                        </>
                      ) : (
                        <>
                          Sinkronisasi 2 arah butuh izin Google Calendar.{" "}
                          <Link
                            href="/dashboard/settings"
                            className="font-bold text-planetary dark:text-blue-400 underline"
                          >
                            Hubungkan ulang di Pengaturan
                          </Link>
                          .
                        </>
                      )}
                    </p>
                  )}
                </div>
              )}

              {formData.type === "TASK" && (
                <div>
                  <label className="block text-sm font-bold text-slate-600 dark:text-slate-300 mb-1.5">
                    {t("jadwal.fieldCategory")}
                  </label>
                  <select
                    value={formData.category}
                    onChange={(e) => setFormData({ ...formData, category: e.target.value })}
                    className="w-full bg-[#f1f5f9] dark:bg-slate-800 border border-transparent dark:border-slate-700 rounded-xl px-4 py-2.5 text-sm text-galaxy dark:text-slate-100 focus:ring-2 focus:bg-white dark:focus:bg-slate-800 outline-none font-medium"
                  >
                    <option value="Q1">Q1 (Do First)</option>
                    <option value="Q2">Q2 (Schedule)</option>
                    <option value="Q3">Q3 (Delegate)</option>
                    <option value="Q4">Q4 (Eliminate)</option>
                  </select>
                </div>
              )}

              <div>
                <label className="block text-sm font-bold text-slate-600 dark:text-slate-300 mb-1.5">
                  {t("jadwal.fieldNote")}
                </label>
                <textarea
                  rows={2}
                  value={formData.note}
                  onChange={(e) => setFormData({ ...formData, note: e.target.value })}
                  className="w-full bg-[#f1f5f9] dark:bg-slate-800 border border-transparent dark:border-slate-700 rounded-xl px-4 py-2.5 text-sm text-galaxy dark:text-slate-100 focus:ring-2 focus:bg-white dark:focus:bg-slate-800 outline-none resize-none custom-scrollbar"
                />
              </div>

              <div className="pt-2 flex items-center gap-2.5">
                {editingId && (
                  <button
                    type="button"
                    disabled={isPending}
                    onClick={() => handleDelete(editingId)}
                    aria-label={lang === "en" ? "Delete schedule" : "Hapus jadwal"}
                    className="px-4 py-3.5 rounded-xl border border-red-200 dark:border-red-900/70 bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-900/50 transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-5 h-5" />
                  </button>
                )}
                <button
                  type="submit"
                  disabled={isPending}
                  className="flex-1 bg-[#2445B0] dark:bg-blue-600 text-white py-3.5 rounded-xl font-bold hover:bg-[#1e3a8a] dark:hover:bg-blue-500 shadow-lg flex items-center justify-center cursor-pointer"
                >
                  {isPending ? <Loader2 className="w-5 h-5 mr-2 animate-spin" /> : null}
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
