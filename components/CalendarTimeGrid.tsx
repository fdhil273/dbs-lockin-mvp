"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Check, CalendarDays } from "lucide-react";

export type CalendarItemKind = "task" | "event" | "gcal" | "holiday";

export interface CalendarItem {
  id: string;
  title: string;
  kind: CalendarItemKind;
  startDate: string; // "YYYY-MM-DD" local
  endDate: string; // "YYYY-MM-DD" inclusive local (>= startDate)
  startIso: string; // "" if allDay or holiday
  endIso: string; // "" if allDay or holiday
  allDay: boolean;
  status?: string;
  quadrant?: string;
  type?: string;
  note?: string;
  projectId?: string | null;
  projectName?: string | null;
  assigneeId?: string | null;
  assigneeName?: string | null;
  source?: string;
  tanggalMerah?: boolean;
  hasExplicitEnd?: boolean;
  readOnly: boolean;
}

export interface CalendarTimeGridProps {
  mode: "minggu" | "hari";
  currentDate: Date;
  items: CalendarItem[];
  locale: string;
  lang: "en" | "id";
  todayStr: string;
  onSelectDay: (date: Date) => void;
  onSlotClick: (dateStr: string, hour: number) => void;
  onItemClick: (item: CalendarItem, clickedDateStr?: string) => void;
  onTaskDropOnSlot?: (taskId: string, dateYmd: string, hour: number) => void;
}

const HOUR_HEIGHT = 56;
const TOTAL_GRID_HEIGHT = 24 * HOUR_HEIGHT; // 1344px
const MIN_EVENT_HEIGHT = 28; // >= 28px -> equivalent to 30 min visual slot
const HOURS = Array.from({ length: 24 }, (_, idx) => idx);
const LABEL_HOURS = Array.from({ length: 23 }, (_, idx) => idx + 1); // 1..23

export function formatLocalDateYmd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function parseLocalDateYmd(ymd: string): Date {
  const parts = ymd.split("-").map((n) => Number.parseInt(n, 10));
  const y = Number.isFinite(parts[0]) ? parts[0] : new Date().getFullYear();
  const m = Number.isFinite(parts[1]) ? parts[1] - 1 : 0;
  const d = Number.isFinite(parts[2]) ? parts[2] : 1;
  return new Date(y, m, d, 0, 0, 0, 0);
}

export function getItemColorClasses(item: CalendarItem): {
  pill: string;
  block: string;
  dot: string;
} {
  if (item.kind === "holiday") {
    if (item.tanggalMerah) {
      return {
        pill: "bg-rose-100 dark:bg-rose-950/75 text-rose-800 dark:text-rose-200 border border-rose-300/80 dark:border-rose-800/70 hover:bg-rose-200/80 dark:hover:bg-rose-900/70",
        block:
          "bg-rose-100/95 dark:bg-rose-950/80 text-rose-900 dark:text-rose-100 border border-rose-300 dark:border-rose-800 border-l-4 border-l-rose-500 hover:bg-rose-200/80 dark:hover:bg-rose-900/75",
        dot: "bg-rose-500",
      };
    }
    return {
      pill: "bg-teal-100/90 dark:bg-teal-950/70 text-teal-800 dark:text-teal-200 border border-teal-300/70 dark:border-teal-800/60 hover:bg-teal-200/70 dark:hover:bg-teal-900/70",
      block:
        "bg-teal-100/90 dark:bg-teal-950/75 text-teal-900 dark:text-teal-100 border border-teal-300/70 dark:border-teal-800 border-l-4 border-l-teal-500",
      dot: "bg-teal-500",
    };
  }

  if (item.kind === "gcal") {
    return {
      pill: "bg-indigo-100/95 dark:bg-indigo-950/75 text-indigo-800 dark:text-indigo-200 border border-indigo-300/70 dark:border-indigo-700/70 hover:bg-indigo-200/80 dark:hover:bg-indigo-900/70",
      block:
        "bg-indigo-100/95 dark:bg-indigo-950/80 text-indigo-900 dark:text-indigo-100 border border-indigo-300/80 dark:border-indigo-700/70 border-l-4 border-l-indigo-500 hover:bg-indigo-200/80 dark:hover:bg-indigo-900/75",
      dot: "bg-indigo-500",
    };
  }

  if (item.kind === "task" && item.status === "DONE") {
    return {
      pill: "bg-emerald-100/90 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-200 border border-emerald-300/70 dark:border-emerald-800/70 line-through opacity-85 hover:bg-emerald-200/80 dark:hover:bg-emerald-900/70",
      block:
        "bg-emerald-100/90 dark:bg-emerald-950/75 text-emerald-900 dark:text-emerald-100 border border-emerald-300/80 dark:border-emerald-800 border-l-4 border-l-emerald-500 line-through opacity-85 hover:bg-emerald-200/80 dark:hover:bg-emerald-900/75",
      dot: "bg-emerald-500",
    };
  }

  if (item.kind === "event") {
    return {
      pill: "bg-amber-100/90 dark:bg-amber-950/70 text-amber-900 dark:text-amber-200 border border-amber-300/70 dark:border-amber-800/70 hover:bg-amber-200/80 dark:hover:bg-amber-900/70",
      block:
        "bg-amber-100/95 dark:bg-amber-950/80 text-amber-950 dark:text-amber-100 border border-amber-300/80 dark:border-amber-800 border-l-4 border-l-amber-500 hover:bg-amber-200/80 dark:hover:bg-amber-900/75",
      dot: "bg-amber-500",
    };
  }

  return {
    pill: "bg-sky-100/90 dark:bg-sky-950/70 text-sky-900 dark:text-sky-200 border border-sky-300/70 dark:border-sky-800/70 hover:bg-sky-200/80 dark:hover:bg-sky-900/70",
    block:
      "bg-sky-100/95 dark:bg-sky-950/80 text-sky-950 dark:text-sky-100 border border-sky-300/80 dark:border-sky-800 border-l-4 border-l-sky-500 hover:bg-sky-200/80 dark:hover:bg-sky-900/75",
    dot: "bg-sky-500",
  };
}

function formatHourGutterLabel(hour: number, lang: "en" | "id"): string {
  if (lang === "id") {
    return `${String(hour).padStart(2, "0")}:00`;
  }
  if (hour === 0) return "12 AM";
  if (hour === 12) return "12 PM";
  if (hour < 12) return `${hour} AM`;
  return `${hour - 12} PM`;
}

function formatShortTime(iso: string, locale: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
}

interface VisibleDay {
  date: Date;
  dateStr: string;
  weekdayShort: string;
  dayNum: number;
  isToday: boolean;
  hasTanggalMerah: boolean;
}

interface BannerPlacement {
  item: CalendarItem;
  startCol: number;
  endCol: number;
  span: number;
  lane: number;
  roundLeft: boolean;
  roundRight: boolean;
}

interface PositionedTimedEvent {
  item: CalendarItem;
  startMin: number;
  endMin: number;
  visualEndMin: number;
  topPx: number;
  heightPx: number;
  colIndex: number;
  totalCols: number;
}

function layoutTimedEventsForDay(dayItems: CalendarItem[]): PositionedTimedEvent[] {
  const parsed: Array<{
    item: CalendarItem;
    startMin: number;
    endMin: number;
    visualEndMin: number;
    topPx: number;
    heightPx: number;
  }> = [];

  const minVisualSpanMinutes = (MIN_EVENT_HEIGHT / HOUR_HEIGHT) * 60; // 30 minutes

  for (const item of dayItems) {
    const start = item.startIso ? new Date(item.startIso) : null;
    if (!start || Number.isNaN(start.getTime())) continue;

    const startMin = start.getHours() * 60 + start.getMinutes();
    let endMin = Math.min(24 * 60, startMin + 60);

    if (item.endIso) {
      const end = new Date(item.endIso);
      if (!Number.isNaN(end.getTime())) {
        const diffMin = Math.round((end.getTime() - start.getTime()) / 60000);
        if (diffMin > 0) {
          endMin = Math.min(24 * 60, startMin + diffMin);
        }
      }
    }

    const rawTop = (startMin / 60) * HOUR_HEIGHT;
    const rawHeight = ((endMin - startMin) / 60) * HOUR_HEIGHT;
    const heightPx = Math.max(MIN_EVENT_HEIGHT, Math.min(TOTAL_GRID_HEIGHT, rawHeight));
    const topPx = Math.max(0, Math.min(rawTop, TOTAL_GRID_HEIGHT - heightPx));
    const visualEndMin = Math.max(endMin, startMin + minVisualSpanMinutes);

    parsed.push({ item, startMin, endMin, visualEndMin, topPx, heightPx });
  }

  parsed.sort((a, b) => a.startMin - b.startMin || b.visualEndMin - a.visualEndMin);

  const clusters: Array<typeof parsed> = [];
  let currentCluster: typeof parsed = [];
  let clusterMaxEnd = -1;

  for (const ev of parsed) {
    if (currentCluster.length === 0 || ev.startMin < clusterMaxEnd) {
      currentCluster.push(ev);
      clusterMaxEnd = Math.max(clusterMaxEnd, ev.visualEndMin);
    } else {
      clusters.push(currentCluster);
      currentCluster = [ev];
      clusterMaxEnd = ev.visualEndMin;
    }
  }
  if (currentCluster.length > 0) {
    clusters.push(currentCluster);
  }

  const result: PositionedTimedEvent[] = [];

  for (const cluster of clusters) {
    const colEndTimes: number[] = [];
    const assignments: Array<{ ev: (typeof parsed)[number]; colIndex: number }> = [];

    for (const ev of cluster) {
      let placedCol = -1;
      for (let c = 0; c < colEndTimes.length; c++) {
        if (colEndTimes[c] <= ev.startMin) {
          placedCol = c;
          colEndTimes[c] = ev.visualEndMin;
          break;
        }
      }
      if (placedCol === -1) {
        placedCol = colEndTimes.length;
        colEndTimes.push(ev.visualEndMin);
      }
      assignments.push({ ev, colIndex: placedCol });
    }

    const totalCols = Math.max(1, colEndTimes.length);
    for (const { ev, colIndex } of assignments) {
      result.push({
        ...ev,
        colIndex,
        totalCols,
      });
    }
  }

  return result;
}

export default function CalendarTimeGrid({
  mode,
  currentDate,
  items,
  locale,
  lang,
  todayStr,
  onSelectDay,
  onSlotClick,
  onItemClick,
  onTaskDropOnSlot,
}: CalendarTimeGridProps): React.JSX.Element {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [now, setNow] = useState<Date | null>(null);
  const [dragOverSlot, setDragOverSlot] = useState<string | null>(null);

  useEffect(() => {
    const raf = window.requestAnimationFrame(() => {
      setNow(new Date());
    });
    const timer = window.setInterval(() => {
      setNow(new Date());
    }, 60_000);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = 7.5 * HOUR_HEIGHT;
    }
  }, [mode]);

  const visibleDays = useMemo<VisibleDay[]>(() => {
    const base = new Date(currentDate.getFullYear(), currentDate.getMonth(), currentDate.getDate());
    const count = mode === "hari" ? 1 : 7;
    const start =
      mode === "hari"
        ? base
        : new Date(base.getFullYear(), base.getMonth(), base.getDate() - base.getDay());

    const days: VisibleDay[] = [];
    for (let i = 0; i < count; i++) {
      const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
      const dateStr = formatLocalDateYmd(d);
      const hasTanggalMerah = items.some(
        (it) =>
          it.kind === "holiday" &&
          Boolean(it.tanggalMerah) &&
          it.startDate <= dateStr &&
          it.endDate >= dateStr
      );
      days.push({
        date: d,
        dateStr,
        weekdayShort: d.toLocaleDateString(locale, { weekday: "short" }).toUpperCase(),
        dayNum: d.getDate(),
        isToday: dateStr === todayStr,
        hasTanggalMerah,
      });
    }
    return days;
  }, [currentDate, mode, items, locale, todayStr]);

  const { bannerPlacements, bannerLaneCount } = useMemo(() => {
    if (visibleDays.length === 0) {
      return { bannerPlacements: [] as BannerPlacement[], bannerLaneCount: 0 };
    }
    const firstDate = visibleDays[0].dateStr;
    const lastDate = visibleDays[visibleDays.length - 1].dateStr;

    const bannerItems = items
      .filter(
        (item) =>
          (item.allDay || item.startDate < item.endDate || item.kind === "holiday") &&
          item.startDate <= lastDate &&
          item.endDate >= firstDate
      )
      .sort((a, b) => {
        if (a.startDate !== b.startDate) return a.startDate.localeCompare(b.startDate);
        if (a.endDate !== b.endDate) return b.endDate.localeCompare(a.endDate);
        if (a.kind === "holiday" && b.kind !== "holiday") return -1;
        if (b.kind === "holiday" && a.kind !== "holiday") return 1;
        return a.title.localeCompare(b.title);
      });

    const laneLastEndCols: number[] = [];
    const placements: BannerPlacement[] = [];

    for (const item of bannerItems) {
      const clampedStart = item.startDate < firstDate ? firstDate : item.startDate;
      const clampedEnd = item.endDate > lastDate ? lastDate : item.endDate;

      const startCol = visibleDays.findIndex((d) => d.dateStr === clampedStart);
      const endCol = visibleDays.findIndex((d) => d.dateStr === clampedEnd);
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
        roundLeft: item.startDate >= firstDate,
        roundRight: item.endDate <= lastDate,
      });
    }

    return { bannerPlacements: placements, bannerLaneCount: laneLastEndCols.length };
  }, [visibleDays, items]);

  const timedByDay = useMemo(() => {
    const map = new Map<string, PositionedTimedEvent[]>();
    for (const day of visibleDays) {
      const dayTimed = items.filter(
        (item) =>
          !item.allDay &&
          item.kind !== "holiday" &&
          item.startDate === item.endDate &&
          item.startDate === day.dateStr
      );
      map.set(day.dateStr, layoutTimedEventsForDay(dayTimed));
    }
    return map;
  }, [visibleDays, items]);

  const nowMinutes = now ? now.getHours() * 60 + now.getMinutes() : null;
  const nowTopPx = nowMinutes !== null ? (nowMinutes / 60) * HOUR_HEIGHT : null;
  const gridColsClass = mode === "hari" ? "grid-cols-1" : "grid-cols-7";
  const minWidthClass = mode === "minggu" ? "min-w-[680px]" : "min-w-full";

  return (
    <div ref={scrollRef} className="flex-1 min-h-0 overflow-auto custom-scrollbar relative bg-white dark:bg-[#111827]">
      <div className={minWidthClass}>
        {/* Sticky Top Header + All-Day / Multi-Day Banner */}
        <div className="sticky top-0 z-20 bg-white/95 dark:bg-[#111827]/95 backdrop-blur-sm border-b border-venus/40 dark:border-slate-800">
          {/* Day Headers Row */}
          <div className="flex">
            <div className="sticky left-0 z-30 bg-white dark:bg-[#111827] w-16 shrink-0 border-r border-venus/30 dark:border-slate-800 flex items-end justify-end pr-2.5 pb-1.5">
              <span className="text-[10px] font-bold tracking-wider text-galaxy/50 dark:text-slate-400">
                WIB
              </span>
            </div>
            <div className={`flex-1 grid ${gridColsClass} divide-x divide-venus/25 dark:divide-slate-800`}>
              {visibleDays.map((day) => {
                const isSunday = day.date.getDay() === 0;
                const isRedDay = (isSunday || day.hasTanggalMerah) && !day.isToday;
                const canSwitchToDay = mode === "minggu";

                return (
                  <div
                    key={day.dateStr}
                    className={`py-2 px-1 flex flex-col items-center justify-center gap-0.5 ${
                      day.isToday ? "bg-sky-50/40 dark:bg-blue-950/20" : ""
                    }`}
                  >
                    <span
                      className={`text-[11px] font-bold tracking-wider ${
                        day.isToday
                          ? "text-[#1a73e8] dark:text-blue-400"
                          : isRedDay
                          ? "text-rose-600 dark:text-rose-400"
                          : "text-galaxy/55 dark:text-slate-400"
                      }`}
                    >
                      {day.weekdayShort}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        if (canSwitchToDay) onSelectDay(day.date);
                      }}
                      title={
                        canSwitchToDay
                          ? lang === "en"
                            ? "Switch to Day view"
                            : "Lihat tampilan Hari"
                          : undefined
                      }
                      className={`w-9 h-9 md:w-10 md:h-10 rounded-full flex items-center justify-center text-lg md:text-xl font-semibold transition-colors ${
                        day.isToday
                          ? "bg-[#1a73e8] dark:bg-blue-600 text-white shadow-sm"
                          : isRedDay
                          ? "text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                          : "text-galaxy dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
                      } ${canSwitchToDay ? "cursor-pointer" : "cursor-default"}`}
                    >
                      {day.dayNum}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* All-Day / Multi-Day / Holiday Banner Row */}
          {bannerLaneCount > 0 && (
            <div className="flex border-t border-venus/30 dark:border-slate-800/80 bg-slate-50/60 dark:bg-slate-900/40">
              <div className="sticky left-0 z-10 bg-white dark:bg-[#111827] w-16 shrink-0 border-r border-venus/30 dark:border-slate-800 flex items-center justify-end pr-2.5 py-1.5">
                <span className="text-[10px] font-semibold text-galaxy/45 dark:text-slate-500 text-right leading-tight">
                  {lang === "en" ? "All day" : "Seharian"}
                </span>
              </div>
              <div className="flex-1 relative max-h-28 overflow-y-auto custom-scrollbar">
                {/* Background vertical column dividers */}
                <div
                  className={`absolute inset-0 grid ${gridColsClass} divide-x divide-venus/25 dark:divide-slate-800 pointer-events-none`}
                >
                  {visibleDays.map((day) => (
                    <div key={`bg-${day.dateStr}`} />
                  ))}
                </div>

                {/* Spanning banner pills */}
                <div
                  className={`relative grid ${gridColsClass} gap-y-1 p-1`}
                  style={{ gridAutoRows: "22px" }}
                >
                  {bannerPlacements.map((p) => {
                    const colors = getItemColorClasses(p.item);
                    const startTimeHint =
                      !p.item.allDay && p.item.startIso
                        ? `${formatShortTime(p.item.startIso, locale)} `
                        : "";
                    const roundedClass = `${p.roundLeft ? "rounded-l-md" : "rounded-l-none border-l-0"} ${
                      p.roundRight ? "rounded-r-md" : "rounded-r-none border-r-0"
                    }`;

                    return (
                      <button
                        key={`banner-${p.item.id}-${p.startCol}-${p.lane}`}
                        type="button"
                        onClick={() => onItemClick(p.item, visibleDays[p.startCol]?.dateStr)}
                        style={{
                          gridColumn: `${p.startCol + 1} / span ${p.span}`,
                          gridRow: `${p.lane + 1}`,
                        }}
                        title={p.item.title}
                        className={`h-[22px] px-2 text-[11px] font-bold flex items-center gap-1 truncate text-left transition-colors cursor-pointer mx-0.5 ${roundedClass} ${colors.pill}`}
                      >
                        {p.item.kind === "task" && p.item.status === "DONE" && (
                          <Check className="w-3 h-3 shrink-0" />
                        )}
                        {p.item.kind === "event" && (
                          <CalendarDays className="w-3 h-3 shrink-0 opacity-75" />
                        )}
                        <span className="truncate">
                          {startTimeHint}
                          {p.item.title}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* 24-Hour Scrollable Vertical Grid */}
        <div className="relative flex" style={{ height: `${TOTAL_GRID_HEIGHT}px` }}>
          {/* Left Time Gutter (sticky left-0 on mobile horizontal scroll) */}
          <div className="sticky left-0 z-10 w-16 shrink-0 select-none border-r border-venus/30 dark:border-slate-800 bg-white dark:bg-[#111827]">
            {LABEL_HOURS.map((hour) => (
              <span
                key={hour}
                style={{ top: `${hour * HOUR_HEIGHT}px` }}
                className="absolute right-2.5 -translate-y-1/2 text-[11px] font-medium text-galaxy/50 dark:text-slate-400 tabular-nums"
              >
                {formatHourGutterLabel(hour, lang)}
              </span>
            ))}
          </div>

          {/* Day Columns */}
          <div className={`flex-1 grid ${gridColsClass} divide-x divide-venus/25 dark:divide-slate-800 relative`}>
            {visibleDays.map((day) => {
              const timedEvents = timedByDay.get(day.dateStr) || [];

              return (
                <div
                  key={`col-${day.dateStr}`}
                  className={`relative ${day.isToday ? "bg-sky-50/20 dark:bg-blue-950/10" : ""}`}
                  style={{ height: `${TOTAL_GRID_HEIGHT}px` }}
                >
                  {/* 24 Hour Clickable & Droppable Slots */}
                  {HOURS.map((hour) => {
                    const slotKey = `${day.dateStr}:${hour}`;
                    const isDragOver = dragOverSlot === slotKey;
                    const hourLabel = formatHourGutterLabel(hour, lang);

                    return (
                      <div
                        key={hour}
                        role="button"
                        tabIndex={0}
                        onClick={() => onSlotClick(day.dateStr, hour)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            onSlotClick(day.dateStr, hour);
                          }
                        }}
                        onDragOver={(e) => {
                          if (!onTaskDropOnSlot) return;
                          e.preventDefault();
                          e.dataTransfer.dropEffect = "move";
                          if (dragOverSlot !== slotKey) setDragOverSlot(slotKey);
                        }}
                        onDragLeave={(e) => {
                          if (
                            dragOverSlot === slotKey &&
                            !e.currentTarget.contains(e.relatedTarget as Node | null)
                          ) {
                            setDragOverSlot(null);
                          }
                        }}
                        onDrop={(e) => {
                          if (!onTaskDropOnSlot) return;
                          e.preventDefault();
                          setDragOverSlot(null);
                          const taskId =
                            e.dataTransfer.getData("application/x-lockin-task-id") ||
                            e.dataTransfer.getData("text/plain");
                          if (taskId.trim()) {
                            onTaskDropOnSlot(taskId.trim(), day.dateStr, hour);
                          }
                        }}
                        aria-label={`${day.dateStr} ${hourLabel}`}
                        style={{ height: `${HOUR_HEIGHT}px` }}
                        className={`relative border-b border-slate-200/75 dark:border-slate-800/80 transition-colors cursor-pointer group ${
                          isDragOver
                            ? "bg-planetary/15 dark:bg-blue-500/25 ring-2 ring-inset ring-planetary/60 dark:ring-blue-400/70"
                            : "hover:bg-sky-50/60 dark:hover:bg-blue-950/30"
                        }`}
                      >
                        <div className="absolute inset-x-0 top-1/2 border-b border-dashed border-slate-100 dark:border-slate-800/40 pointer-events-none" />
                        {isDragOver && (
                          <div className="absolute inset-x-1 top-1 px-1.5 py-0.5 rounded bg-planetary dark:bg-blue-600 text-white text-[10px] font-bold truncate pointer-events-none shadow-xs">
                            {lang === "en" ? `Drop to block ${hourLabel}` : `Lepas di ${hourLabel}`}
                          </div>
                        )}
                      </div>
                    );
                  })}

                  {/* Positioned Timed Items */}
                  {timedEvents.map((ev, evIdx) => {
                    const colors = getItemColorClasses(ev.item);
                    const widthPct = 100 / ev.totalCols;
                    const leftPct = ev.colIndex * widthPct;
                    const startText = formatShortTime(ev.item.startIso, locale);
                    const endText = ev.item.endIso ? formatShortTime(ev.item.endIso, locale) : "";
                    const compact = ev.heightPx < 44;

                    return (
                      <div
                        key={`timed-${ev.item.id}-${day.dateStr}-${evIdx}`}
                        style={{
                          top: `${ev.topPx}px`,
                          height: `${ev.heightPx}px`,
                          left: `${leftPct}%`,
                          width: `${widthPct}%`,
                        }}
                        className="absolute px-[2px] py-[1px] z-[5] pointer-events-none"
                      >
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onItemClick(ev.item, day.dateStr);
                          }}
                          title={`${ev.item.title}${startText ? ` (${startText}${endText ? ` - ${endText}` : ""})` : ""}`}
                          className={`pointer-events-auto w-full h-full rounded-md px-2 py-1 text-left overflow-hidden flex flex-col justify-start shadow-xs transition-colors cursor-pointer ${colors.block}`}
                        >
                          <div className="flex items-center gap-1 min-w-0">
                            {ev.item.kind === "task" && ev.item.status === "DONE" && (
                              <Check className="w-3 h-3 shrink-0" />
                            )}
                            <span className="text-[11px] font-bold leading-tight truncate">
                              {compact && startText ? `${startText} · ` : ""}
                              {ev.item.title}
                            </span>
                          </div>
                          {!compact && startText && (
                            <span className="text-[10px] font-medium opacity-80 truncate leading-tight mt-0.5">
                              {startText}
                              {endText ? ` - ${endText}` : ""}
                            </span>
                          )}
                          {ev.heightPx >= 64 && ev.item.assigneeName && (
                            <span className="text-[10px] opacity-75 truncate mt-0.5">
                              {ev.item.assigneeName}
                            </span>
                          )}
                        </button>
                      </div>
                    );
                  })}

                  {/* Live Red Current-Time Indicator on Today's Column */}
                  {day.isToday && nowTopPx !== null && (
                    <div
                      style={{ top: `${nowTopPx}px` }}
                      className="absolute inset-x-0 z-[8] pointer-events-none flex items-center"
                    >
                      <span className="w-2.5 h-2.5 rounded-full bg-red-500 dark:bg-red-400 -ml-[5px] shrink-0 shadow-xs" />
                      <div className="flex-1 h-[2px] bg-red-500 dark:bg-red-400" />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
