"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import {
  AlertCircle,
  ArrowUpRight,
  Bookmark,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Edit3,
  FileCode,
  FileSpreadsheet,
  FileText,
  FolderKanban,
  Headphones,
  HelpCircle,
  Image as ImageIcon,
  ImagePlus,
  Loader2,
  MessageSquare,
  Mic,
  MonitorUp,
  PanelLeftClose,
  PanelLeftOpen,
  Paperclip,
  Pencil,
  Plus,
  Presentation,
  RotateCw,
  Search,
  Send,
  Sparkles,
  StopCircle,
  Trash2,
  UploadCloud,
  User,
  Users,
  X,
  Zap,
} from "lucide-react";

import {
  deleteSession,
  getSessionChats,
  getSidebarSessions,
  renameSession,
  saveTriageResult,
} from "@/app/actions/ai";
import { createNote } from "@/app/actions/note";
import { getProjects } from "@/app/actions/task";
import { type Lang, useAppPrefs } from "@/components/AppPreferencesProvider";
import MeetingSourcePicker, {
  type MeetingSourceSelection,
} from "@/components/MeetingSourcePicker";
import NotulenPlayer, { type NotulenRecord } from "@/components/NotulenPlayer";
import Toast from "@/components/Toast";
import type { MeetingHighlight, MomStyle } from "@/lib/meeting-store";

type RecordingMode = "mic" | "screen" | "online" | "offline_meeting";

type MeetingResult = NotulenRecord & {
  noteId: string;
  meetingId: string;
  isFallback?: boolean;
  highlighted?: boolean;
};

type LiveQaSource = {
  kind: "note" | "meeting" | "project" | "transcript";
  id?: string;
  title: string;
};

type LiveQaItem = {
  id: string;
  question: string;
  answer: string;
  sources: LiveQaSource[];
  isError?: boolean;
};

const MOM_STYLE_OPTIONS: Array<{ value: MomStyle; labelId: string; labelEn: string }> = [
  { value: "formal", labelId: "Formal (Resmi)", labelEn: "Formal" },
  { value: "executive", labelId: "Eksekutif", labelEn: "Executive" },
  { value: "standup", labelId: "Standup Agile", labelEn: "Standup" },
  { value: "lecture", labelId: "Kuliah / Materi", labelEn: "Lecture / Study" },
  { value: "brief", labelId: "Ringkas (TL;DR)", labelEn: "Brief (TL;DR)" },
];

const LIVE_BOOKMARK_TAGS: Array<{ tag: "Decision" | "Action" | "Important"; labelId: string; labelEn: string }> = [
  { tag: "Decision", labelId: "Keputusan", labelEn: "Decision" },
  { tag: "Action", labelId: "Tindakan", labelEn: "Action" },
  { tag: "Important", labelId: "Penting", labelEn: "Important" },
];

const AUDIO_VIDEO_ACCEPT = ".mp3,.wav,.m4a,.mp4,.webm,.ogg,audio/*,video/mp4,video/webm";
const MAX_MEETING_UPLOAD_BYTES = 100 * 1024 * 1024;

function isAudioVideoFile(file: File): boolean {
  const lowerName = file.name.toLowerCase();
  const lowerMime = (file.type || "").toLowerCase();
  if (/\.(mp3|wav|m4a|mp4|webm|ogg)$/i.test(lowerName)) return true;
  if (lowerMime.startsWith("audio/") || lowerMime === "video/mp4" || lowerMime === "video/webm") {
    return true;
  }
  return false;
}

function formatElapsedClock(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function pickSupportedAudioMime(): string {
  if (typeof MediaRecorder === "undefined") return "";
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/ogg;codecs=opus",
    "audio/mp4",
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return "";
}

function extFromAudioMime(mime: string): string {
  const lower = mime.toLowerCase();
  if (lower.includes("ogg")) return "ogg";
  if (lower.includes("mp4") || lower.includes("m4a")) return "m4a";
  if (lower.includes("wav")) return "wav";
  if (lower.includes("mpeg") || lower.includes("mp3")) return "mp3";
  return "webm";
}

type TriageEvent = {
  title: string;
  date?: string | null;
};

type TriageTask = {
  title: string;
  quadrant: string;
  assignee?: string | null;
  dueDate?: string | null;
};

type TriageData = {
  message?: string;
  summary?: string;
  project?: { id?: string; name?: string } | null;
  events?: TriageEvent[];
  tasks?: TriageTask[];
  money?: unknown[];
  savingTargets?: unknown[];
  sessionId?: string;
};

type SessionSummary = {
  id: string;
  title: string;
  createdAt?: Date | string;
};

type ProjectItem = {
  id: string;
  name: string;
};

type ChatEntry = {
  id: string;
  prompt: string | null;
  triageData: TriageData | null;
  meetingData?: MeetingResult | null;
  createdAt?: Date | string;
};

type AttachmentKind = "image" | "pdf" | "doc" | "text";

type ChatAttachmentItem = {
  id: string;
  name: string;
  kind: AttachmentKind;
  previewUrl?: string;
  extractedText: string;
};

type DisplayAttachmentChip = {
  name: string;
  kind: AttachmentKind;
};

function inferAttachmentKind(fileName: string, mimeType = ""): AttachmentKind {
  const lowerName = fileName.toLowerCase();
  const lowerMime = mimeType.toLowerCase();
  if (
    lowerMime.startsWith("image/") ||
    /\.(png|jpe?g|jfif|webp|gif|bmp|svg)$/i.test(lowerName)
  ) {
    return "image";
  }
  if (lowerMime === "application/pdf" || lowerName.endsWith(".pdf")) {
    return "pdf";
  }
  if (/\.(docx|xlsx|pptx|doc|xls|ppt)$/i.test(lowerName)) {
    return "doc";
  }
  return "text";
}

function serializeAttachmentsTranscript(
  userPrompt: string,
  items: ChatAttachmentItem[]
): string {
  if (items.length === 0) return userPrompt;
  const blocks = items.map((att) => {
    const safeName = att.name.replace(/[\r\n\]]+/g, " ").trim() || "file";
    const safeBody = att.extractedText
      .replace(/\[\[\/?attachment[^\]]*\]\]/gi, "")
      .slice(0, 9000);
    return `[[attachment:${att.kind}:${safeName}]]\n${safeBody}\n[[/attachment]]`;
  });
  return [userPrompt.trim(), ...blocks].filter(Boolean).join("\n\n");
}

function parsePromptAttachments(prompt: string | null): {
  text: string;
  attachments: DisplayAttachmentChip[];
} {
  if (!prompt) return { text: "", attachments: [] };
  const attachments: DisplayAttachmentChip[] = [];
  let remaining = prompt;

  remaining = remaining.replace(
    /\[\[attachment:(image|pdf|doc|text):([^\]]+)\]\][\s\S]*?\[\[\/attachment\]\]/g,
    (_m, kind: AttachmentKind, name: string) => {
      attachments.push({ kind, name: name.trim() });
      return "";
    }
  );

  remaining = remaining.replace(
    /\[\[isi\s+([^\]]+)\]\][\s\S]*?(?=\r?\n*\[\[isi\s+[^\]]+\]\]|$)/g,
    (_m, name: string) => {
      const trimmedName = name.trim();
      attachments.push({
        kind: inferAttachmentKind(trimmedName),
        name: trimmedName,
      });
      return "";
    }
  );

  return {
    text: remaining.replace(/\n{3,}/g, "\n\n").trim(),
    attachments,
  };
}

function AttachmentBadge({
  kind,
  name,
}: {
  kind: AttachmentKind;
  name: string;
}) {
  const lower = name.toLowerCase();
  if (kind === "image") {
    return (
      <span className="inline-flex items-center justify-center w-6 h-6 rounded-md bg-blue-100 dark:bg-blue-950/70 text-blue-600 dark:text-blue-300 shrink-0">
        <ImageIcon className="w-3.5 h-3.5" />
      </span>
    );
  }
  if (kind === "pdf") {
    return (
      <span className="inline-flex items-center justify-center w-6 h-6 rounded-md bg-rose-100 dark:bg-rose-950/70 text-rose-600 dark:text-rose-300 shrink-0">
        <FileText className="w-3.5 h-3.5" />
      </span>
    );
  }
  if (kind === "doc") {
    const isSheet = /\.xlsx?$/i.test(lower);
    const isSlide = /\.pptx?$/i.test(lower);
    return (
      <span
        className={`inline-flex items-center justify-center w-6 h-6 rounded-md shrink-0 ${
          isSheet
            ? "bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300"
            : isSlide
            ? "bg-amber-100 dark:bg-amber-950/70 text-amber-700 dark:text-amber-300"
            : "bg-indigo-100 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300"
        }`}
      >
        {isSheet ? (
          <FileSpreadsheet className="w-3.5 h-3.5" />
        ) : isSlide ? (
          <Presentation className="w-3.5 h-3.5" />
        ) : (
          <FileText className="w-3.5 h-3.5" />
        )}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center justify-center w-6 h-6 rounded-md bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 shrink-0">
      <FileCode className="w-3.5 h-3.5" />
    </span>
  );
}

function makeClientId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

type TranslateFn = (key: string, idText: string, enText: string) => string;

function renderInlineMarkdown(text: string, keyPrefix: string) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("**") && part.endsWith("**")) {
      return (
        <strong
          key={`${keyPrefix}-b-${idx}`}
          className="font-bold text-gray-900 dark:text-slate-100"
        >
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("`") && part.endsWith("`")) {
      return (
        <code
          key={`${keyPrefix}-c-${idx}`}
          className="px-1.5 py-0.5 rounded bg-gray-100 dark:bg-slate-800 text-xs font-mono text-blue-700 dark:text-blue-300"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <span key={`${keyPrefix}-t-${idx}`}>{part}</span>;
  });
}

function renderSummaryMarkdown(markdown: string) {
  const lines = (markdown || "").split(/\r?\n/);
  return lines.map((line, i) => {
    const trimmed = line.trim();
    if (!trimmed) return <div key={i} className="h-1.5" />;
    if (/^---+$/.test(trimmed)) {
      return <hr key={i} className="my-2.5 border-gray-200 dark:border-slate-700" />;
    }
    if (trimmed.startsWith("### ")) {
      return (
        <h5
          key={i}
          className="text-xs font-bold uppercase tracking-wide text-blue-700 dark:text-blue-400 mt-3 mb-1"
        >
          {renderInlineMarkdown(trimmed.slice(4), `h3-${i}`)}
        </h5>
      );
    }
    if (trimmed.startsWith("## ")) {
      return (
        <h4
          key={i}
          className="text-sm font-bold text-gray-900 dark:text-slate-100 mt-3 mb-1"
        >
          {renderInlineMarkdown(trimmed.slice(3), `h2-${i}`)}
        </h4>
      );
    }
    if (trimmed.startsWith("# ")) {
      return (
        <h3
          key={i}
          className="text-base font-bold text-gray-900 dark:text-slate-100 mt-3 mb-1.5"
        >
          {renderInlineMarkdown(trimmed.slice(2), `h1-${i}`)}
        </h3>
      );
    }
    if (/^[-*•]\s+/.test(trimmed)) {
      return (
        <div
          key={i}
          className="flex items-start gap-2 text-sm text-gray-700 dark:text-slate-200 leading-relaxed"
        >
          <span className="text-blue-500 dark:text-blue-400 mt-0.5">•</span>
          <span className="flex-1">
            {renderInlineMarkdown(trimmed.replace(/^[-*•]\s+/, ""), `li-${i}`)}
          </span>
        </div>
      );
    }
    return (
      <p key={i} className="text-sm text-gray-700 dark:text-slate-200 leading-relaxed">
        {renderInlineMarkdown(trimmed, `p-${i}`)}
      </p>
    );
  });
}

function formatMeetingDueDate(
  iso: string | null,
  lang: Lang,
  isEvent: boolean
): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const locale = lang === "en" ? "en-US" : "id-ID";
  if (isEvent) {
    return d.toLocaleString(locale, {
      timeZone: "Asia/Jakarta",
      weekday: "short",
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  }
  const hasTime =
    d.toLocaleTimeString("en-GB", {
      timeZone: "Asia/Jakarta",
      hour: "2-digit",
      minute: "2-digit",
    }) !== "00:00";
  return d.toLocaleString(locale, {
    timeZone: "Asia/Jakarta",
    day: "numeric",
    month: "short",
    ...(hasTime ? { hour: "2-digit", minute: "2-digit" } : {}),
  });
}

function quadrantBadgeClass(quadrant: string): string {
  switch (quadrant) {
    case "Q1":
      return "bg-red-100 dark:bg-red-950/70 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-800/70";
    case "Q2":
      return "bg-blue-100 dark:bg-blue-950/70 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800/70";
    case "Q3":
      return "bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800/70";
    default:
      return "bg-gray-200 dark:bg-slate-700 text-gray-700 dark:text-slate-200 border border-gray-300 dark:border-slate-600";
  }
}

function TriageCard({
  data,
  projects,
  tr,
  onToast,
}: {
  data: TriageData;
  projects: ProjectItem[];
  tr: TranslateFn;
  onToast: (t: { ok: boolean; msg: string }) => void;
}) {
  // Kalau AI membuat project baru, langsung pilih itu.
  const [selectedProject, setSelectedProject] = useState(data?.project?.id || "");
  const [isSaving, setIsSaving] = useState(false);
  const [isSaved, setIsSaved] = useState(false);

  const handleApprove = async () => {
    setIsSaving(true);
    try {
      // Tugas & jadwal disimpan; catatan rapat dibuat lewat tombol rapat di pill.
      await saveTriageResult(data, selectedProject, { simpanCatatan: false, judulCatatan: "" });
      setIsSaved(true);
      onToast({
        ok: true,
        msg: tr("ai.tasksSaved", "Tugas & jadwal tersimpan.", "Tasks & schedules saved."),
      });
    } catch {
      onToast({
        ok: false,
        msg: tr("ai.tasksSaveError", "Gagal menyimpan ke database.", "Failed to save to database."),
      });
    } finally {
      setIsSaving(false);
    }
  };

  if (!data) return null;

  return (
    <div className="relative bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 p-5 rounded-2xl rounded-tl-none shadow-sm space-y-4 w-full">
      {isSaved && (
        <div className="absolute top-4 right-4 bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 px-3 py-1 text-xs font-bold rounded-full flex items-center gap-1">
          <CheckCircle2 className="w-3 h-3" /> {tr("ai.saved", "Tersimpan", "Saved")}
        </div>
      )}
      <div className="bg-blue-50/50 dark:bg-blue-950/30 p-4 rounded-xl border border-blue-100 dark:border-blue-900/60">
        <p className="text-gray-800 dark:text-slate-100 leading-relaxed">
          {data.message || data.summary}
        </p>
      </div>
      {(data.events?.length ?? 0) > 0 && (
        <div>
          <h4 className="font-bold text-gray-800 dark:text-slate-100 mb-2 flex items-center gap-2">
            <CalendarDays className="w-4 h-4 text-indigo-500 dark:text-indigo-400" />{" "}
            {tr("nav.schedule", "Jadwal", "Schedule")}
          </h4>
          <div className="space-y-2">
            {data.events?.map((e, i) => (
              <div
                key={i}
                className="bg-indigo-50/50 dark:bg-indigo-950/30 border border-indigo-100 dark:border-indigo-900/60 p-3 rounded-lg text-sm text-indigo-900 dark:text-indigo-200"
              >
                📅 {e.title}
              </div>
            ))}
          </div>
        </div>
      )}
      {(data.tasks?.length ?? 0) > 0 && (
        <div>
          <h4 className="font-bold text-gray-800 dark:text-slate-100 mb-2 flex items-center gap-2">
            <MessageSquare className="w-4 h-4 text-blue-500 dark:text-blue-400" />{" "}
            {tr("common.tasks", "Tugas", "Tasks")}
          </h4>
          <div className="space-y-2">
            {data.tasks?.map((task, i) => (
              <div
                key={i}
                className="flex items-center justify-between bg-gray-50 dark:bg-slate-800/80 border border-gray-100 dark:border-slate-700 p-3 rounded-lg"
              >
                <div>
                  <p className="text-sm font-medium text-gray-800 dark:text-slate-100">
                    {task.title}
                  </p>
                  {task.assignee && (
                    <p className="text-xs text-gray-500 dark:text-slate-400">
                      {tr("common.assignedTo", "Ditugaskan ke", "Assigned to")}: {task.assignee}
                    </p>
                  )}
                </div>
                <span
                  className={`px-2 py-1 text-xs font-bold rounded-md ${quadrantBadgeClass(
                    task.quadrant
                  )}`}
                >
                  {task.quadrant}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
      {((data.tasks?.length ?? 0) > 0 || (data.events?.length ?? 0) > 0) && !isSaved && (
        <div className="mt-4 pt-4 border-t border-gray-100 dark:border-slate-800 flex gap-3">
          <div className="flex-1">
            <select
              value={selectedProject}
              onChange={(e) => setSelectedProject(e.target.value)}
              className="w-full bg-gray-50 dark:bg-slate-800 border border-gray-200 dark:border-slate-700 rounded-lg px-3 py-2 text-xs text-gray-700 dark:text-slate-200 outline-none"
            >
              <option value="">
                {tr("common.noProject", "— tanpa project —", "— no project —")}
              </option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            onClick={() => void handleApprove()}
            disabled={isSaving}
            className="bg-gray-900 dark:bg-blue-600 text-white px-4 py-2 rounded-lg font-bold text-xs hover:bg-blue-600 dark:hover:bg-blue-500 flex items-center shadow-sm transition-colors"
          >
            {isSaving ? (
              <Loader2 className="w-4 h-4 animate-spin mr-2" />
            ) : (
              <CheckCircle2 className="w-4 h-4 mr-2" />
            )}
            {tr("ai.saveTasksBtn", "Simpan Tugas", "Save Tasks")}
          </button>
        </div>
      )}
    </div>
  );
}

function MeetingSummaryCard({
  data,
  lang,
  tr,
  onRecordUpdated,
}: {
  data: MeetingResult;
  lang: Lang;
  tr: TranslateFn;
  onRecordUpdated?: (updated: NotulenRecord) => void;
}) {
  const [showPlayer, setShowPlayer] = useState(
    Boolean(data.audioUrl || data.segments.length > 0 || data.highlighted)
  );
  const [showTranscript, setShowTranscript] = useState(false);

  const noteLink = data.meetingId
    ? `/dashboard/notes?meetingId=${encodeURIComponent(data.meetingId)}`
    : "/dashboard/notes";

  return (
    <div
      id={data.meetingId ? `meeting-card-${data.meetingId}` : undefined}
      className={`bg-white dark:bg-slate-900 border p-5 rounded-2xl rounded-tl-none shadow-sm space-y-4 w-full transition-shadow ${
        data.highlighted
          ? "border-blue-500 dark:border-blue-400 ring-2 ring-blue-500/30 dark:ring-blue-400/30 shadow-md"
          : "border-gray-200 dark:border-slate-700"
      }`}
    >
      {/* Card Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-gray-100 dark:border-slate-800">
        <div className="space-y-1.5 min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/70">
              <Sparkles className="w-3 h-3" />
              {data.isFallback
                ? tr("ai.meetingCardFallbackBadge", "Transkrip Tersimpan", "Transcript Saved")
                : tr("meeting.summaryTitle", "Ringkasan Rapat Tersimpan", "Meeting Summary Saved")}
            </span>
            <span
              className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                data.mode === "online"
                  ? "bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800/70"
                  : "bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800/70"
              }`}
            >
              {data.mode === "online" ? (
                <Headphones className="w-3 h-3" />
              ) : (
                <Mic className="w-3 h-3" />
              )}
              {data.mode === "online"
                ? tr("notulen.onlineMode", "Online", "Online")
                : tr("notulen.offlineMode", "Offline Mic", "Offline Mic")}
            </span>
            {data.sourceTitle && (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-gray-100 dark:bg-slate-800 text-gray-600 dark:text-slate-300 border border-gray-200 dark:border-slate-700 max-w-xs truncate">
                <Headphones className="w-3 h-3 shrink-0" />
                <span className="truncate">{data.sourceTitle}</span>
              </span>
            )}
          </div>
          <h3 className="text-base font-bold text-gray-900 dark:text-slate-100">{data.title}</h3>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowPlayer((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800/60 hover:bg-blue-100 dark:hover:bg-blue-900/60 transition-colors cursor-pointer"
          >
            <Headphones className="w-3.5 h-3.5" />
            {showPlayer
              ? tr("notulen.hidePlayer", "Sembunyikan Pemutar Notulen", "Hide Notulen Player")
              : tr("notulen.showPlayer", "Tampilkan Pemutar Notulen", "Show Notulen Player")}
          </button>

          <Link
            href={noteLink}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800/60 hover:bg-amber-100 dark:hover:bg-amber-950/70 transition-colors shrink-0"
          >
            <FileText className="w-3.5 h-3.5" />
            {tr("ai.openNotes", "Buka Notes", "Open Notes")}
            <ArrowUpRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      </div>

      {/* Viral Notulen Interactive Replay Player */}
      {showPlayer && (
        <NotulenPlayer record={data} lang={lang} onRecordUpdated={onRecordUpdated} />
      )}

      {/* Summary Preview */}
      {data.summary && (
        <div className="bg-blue-50/40 dark:bg-slate-800/60 border border-blue-100 dark:border-slate-700/80 rounded-xl p-4 space-y-1">
          {renderSummaryMarkdown(data.summary)}
        </div>
      )}

      {/* Auto-created Tasks */}
      {data.createdTasks.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-xs font-bold uppercase tracking-wider text-gray-700 dark:text-slate-200 flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              {tr("meeting.createdTasks", "Tugas Otomatis", "Auto-Created Tasks")} (
              {data.createdTasks.length})
            </h4>
            <Link
              href="/dashboard/task"
              className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline"
            >
              {tr("ai.viewTasks", "Lihat Task Matrix", "View Task Matrix")}
              <ArrowUpRight className="w-3.5 h-3.5" />
            </Link>
          </div>
          <div className="space-y-1.5">
            {data.createdTasks.map((task) => {
              const dueLabel = formatMeetingDueDate(task.dueDate, lang, false);
              return (
                <div
                  key={task.id}
                  className="flex items-center justify-between gap-3 bg-gray-50 dark:bg-slate-800/80 border border-gray-200 dark:border-slate-700 px-3 py-2.5 rounded-xl"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-gray-800 dark:text-slate-100">
                      {task.title}
                    </p>
                    {dueLabel && (
                      <p className="text-[11px] text-gray-500 dark:text-slate-400 mt-0.5">
                        {tr("ai.dueLabel", "Tenggat:", "Due:")} {dueLabel}
                      </p>
                    )}
                  </div>
                  <span
                    className={`px-2 py-0.5 text-xs font-bold rounded-md shrink-0 ${quadrantBadgeClass(
                      task.quadrant
                    )}`}
                  >
                    {task.quadrant}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Auto-created Schedules */}
      {data.createdEvents.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-xs font-bold uppercase tracking-wider text-gray-700 dark:text-slate-200 flex items-center gap-1.5">
              <CalendarDays className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
              {tr("meeting.createdEvents", "Jadwal Otomatis", "Auto-Created Schedules")} (
              {data.createdEvents.length})
            </h4>
            <Link
              href="/dashboard/jadwal"
              className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
            >
              {tr("ai.viewSchedule", "Lihat Jadwal", "View Schedule")}
              <ArrowUpRight className="w-3.5 h-3.5" />
            </Link>
          </div>
          <div className="space-y-1.5">
            {data.createdEvents.map((ev) => {
              const whenLabel = formatMeetingDueDate(ev.dueDate, lang, true);
              return (
                <div
                  key={ev.id}
                  className="flex items-center justify-between gap-3 bg-indigo-50/60 dark:bg-indigo-950/30 border border-indigo-100 dark:border-indigo-900/60 px-3 py-2.5 rounded-xl"
                >
                  <p className="text-sm font-semibold text-indigo-950 dark:text-indigo-100">
                    📅 {ev.title}
                  </p>
                  {whenLabel && (
                    <span className="text-[11px] font-semibold text-indigo-700 dark:text-indigo-300 shrink-0">
                      {whenLabel}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Collapsible Raw Transcript */}
      {data.transcript && (
        <div className="pt-1 border-t border-gray-100 dark:border-slate-800">
          <button
            type="button"
            onClick={() => setShowTranscript((v) => !v)}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-gray-500 dark:text-slate-400 hover:text-gray-800 dark:hover:text-slate-200 transition-colors"
          >
            {showTranscript ? (
              <ChevronUp className="w-4 h-4" />
            ) : (
              <ChevronDown className="w-4 h-4" />
            )}
            {showTranscript
              ? tr("ai.hideTranscript", "Sembunyikan Transkrip", "Hide Transcript")
              : tr("meeting.rawTranscript", "Lihat Transkrip Lengkap", "View Full Transcript")}
            <span className="text-[11px] opacity-70">
              ({data.transcript.length} {tr("ai.chars", "karakter", "chars")})
            </span>
          </button>
          {showTranscript && (
            <div className="mt-2 p-3 rounded-xl bg-gray-50 dark:bg-slate-950 border border-gray-200 dark:border-slate-800 text-xs text-gray-600 dark:text-slate-300 max-h-56 overflow-y-auto whitespace-pre-wrap leading-relaxed custom-scrollbar">
              {data.transcript}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function AIAgentWorkspace() {
  const { lang, t } = useAppPrefs();
  const tr: TranslateFn = useCallback(
    (key, idText, enText) => t(key, lang === "en" ? enText : idText),
    [lang, t]
  );

  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [sessionChats, setSessionChats] = useState<ChatEntry[]>([]);
  const [searchQuery, setSearchQuery] = useState("");

  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const [editTitleValue, setEditTitleValue] = useState("");

  const [inputText, setInputText] = useState("");
  const [isRecording, setIsRecording] = useState(false);
  const [recordMode, setRecordMode] = useState<RecordingMode | null>(null);
  // Fitur yang butuh Electron (loopback audio sistem / pemilih jendela) tidak
  // ditampilkan di web biasa — jangan biarkan tombolnya gagal tanpa penjelasan.
  const [isDesktopApp, setIsDesktopApp] = useState(false);
  useEffect(() => {
    setIsDesktopApp(typeof window !== "undefined" && Boolean(window.lockinApp));
  }, []);
  const [lastRecordedMode, setLastRecordedMode] = useState<RecordingMode | null>(null);
  const [liveTranscript, setLiveTranscript] = useState("");
  const [isFinalizingTranscript, setIsFinalizingTranscript] = useState(false);
  const [isSavingMeeting, setIsSavingMeeting] = useState(false);
  const [isLoadingDeepLink, setIsLoadingDeepLink] = useState(false);
  const [hasPendingAudio, setHasPendingAudio] = useState(false);

  const [isSourcePickerOpen, setIsSourcePickerOpen] = useState(false);
  const [pendingPickerMode, setPendingPickerMode] = useState<"online" | "screen">("online");
  const [activeMeetingSourceName, setActiveMeetingSourceName] = useState("");

  const [attachments, setAttachments] = useState<ChatAttachmentItem[]>([]);
  const [isUploadingFile, setIsUploadingFile] = useState(false);
  const [isDraggingOver, setIsDraggingOver] = useState(false);

  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [isProcessing, setIsProcessing] = useState(false);

  // M-04 & M-08: Pre-recording & upload meeting options
  const [selectedMeetingProjectId, setSelectedMeetingProjectId] = useState("");
  const [selectedMomStyle, setSelectedMomStyle] = useState<MomStyle>("formal");

  // M-05: Drag-and-drop Audio/Video Upload state
  const [isUploadModalOpen, setIsUploadModalOpen] = useState(false);
  const [isAudioDropActive, setIsAudioDropActive] = useState(false);
  const [uploadAudioStatus, setUploadAudioStatus] = useState<{
    fileName: string;
    stage: "uploading" | "processing";
    progress: number;
  } | null>(null);
  const [uploadAudioError, setUploadAudioError] = useState<string | null>(null);
  const [lastUploadedMeeting, setLastUploadedMeeting] = useState<{
    meetingId: string;
    title: string;
  } | null>(null);

  // M-02: Faster Live STT transport indicator
  const [liveSttBadge, setLiveSttBadge] = useState<string>("");

  // M-06: Live Bookmarks during recording
  const [liveBookmarks, setLiveBookmarks] = useState<MeetingHighlight[]>([]);
  const [bookmarkNoteInput, setBookmarkNoteInput] = useState("");

  // M-07: Live Q&A ("Tanya AI Tengah Rapat" / Cheat Mode)
  const [isLiveQaOpen, setIsLiveQaOpen] = useState(false);
  const [liveQaQuestion, setLiveQaQuestion] = useState("");
  const [liveQaLoading, setLiveQaLoading] = useState(false);
  const [liveQaHistory, setLiveQaHistory] = useState<LiveQaItem[]>([]);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const fullRecorderRef = useRef<MediaRecorder | null>(null);
  const fullRecStoppedRef = useRef<Promise<void> | null>(null);
  const fullAudioChunksRef = useRef<Blob[]>([]);
  const fullAudioMimeRef = useRef<string>("audio/webm");
  const lastFullAudioBlobRef = useRef<Blob | null>(null);
  const meetingStartMsRef = useRef<number>(0);
  const lastRecordedDurationRef = useRef<number>(0);
  const micStreamRef = useRef<MediaStream | null>(null);
  const displayStreamRef = useRef<MediaStream | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const segmentTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const segStopRef = useRef(false);
  const recordModeRef = useRef<RecordingMode | null>(null);
  const activeMeetingSourceNameRef = useRef("");
  const currentRecStoppedRef = useRef<Promise<void> | null>(null);
  const pendingSttRef = useRef<Set<Promise<void>>>(new Set());
  const segmentSeqRef = useRef(0);
  const segmentsMapRef = useRef<Map<number, string>>(new Map());
  const meetingTranscriptRef = useRef("");
  const handleStopRecordingRef = useRef<(() => Promise<void>) | null>(null);
  const rekamSegmenRef = useRef<(stream: MediaStream) => void>(() => {});
  const chunkIntervalMsRef = useRef<number>(2000);
  const liveSttWsRef = useRef<WebSocket | null>(null);
  const wsMediaRecorderRef = useRef<MediaRecorder | null>(null);
  const wsFinalPartsRef = useRef<string[]>([]);
  const liveBookmarksRef = useRef<MeetingHighlight[]>([]);

  const berkasRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const audioUploadInputRef = useRef<HTMLInputElement | null>(null);
  const objectUrlsRef = useRef<Set<string>>(new Set());
  const dragDepthRef = useRef(0);
  const menuAksesRef = useRef<HTMLDivElement | null>(null);
  const [toast, setToast] = useState<{ ok: boolean; msg: string } | null>(null);
  const [menuAkses, setMenuAkses] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const cleanupRecordingMedia = useCallback(() => {
    if (segmentTimerRef.current) {
      clearTimeout(segmentTimerRef.current);
      segmentTimerRef.current = null;
    }
    if (wsMediaRecorderRef.current) {
      try {
        if (wsMediaRecorderRef.current.state !== "inactive") {
          wsMediaRecorderRef.current.stop();
        }
      } catch {}
      wsMediaRecorderRef.current = null;
    }
    if (liveSttWsRef.current) {
      try {
        liveSttWsRef.current.close();
      } catch {}
      liveSttWsRef.current = null;
    }
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {}
      });
      micStreamRef.current = null;
    }
    if (displayStreamRef.current) {
      displayStreamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {}
      });
      displayStreamRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {}
      });
      streamRef.current = null;
    }
    if (audioCtxRef.current) {
      const ctx = audioCtxRef.current;
      audioCtxRef.current = null;
      void ctx.close().catch(() => {});
    }
  }, []);

  const revokeAttachmentUrl = useCallback((url?: string) => {
    if (!url) return;
    objectUrlsRef.current.delete(url);
    try {
      URL.revokeObjectURL(url);
    } catch {}
  }, []);

  const removeAttachment = useCallback(
    (id: string) => {
      setAttachments((prev) => {
        const target = prev.find((item) => item.id === id);
        if (target?.previewUrl) revokeAttachmentUrl(target.previewUrl);
        return prev.filter((item) => item.id !== id);
      });
    },
    [revokeAttachmentUrl]
  );

  useEffect(() => {
    const urls = objectUrlsRef.current;
    return () => {
      segStopRef.current = true;
      try {
        if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
          mediaRecorderRef.current.stop();
        }
      } catch {}
      try {
        if (fullRecorderRef.current && fullRecorderRef.current.state !== "inactive") {
          fullRecorderRef.current.stop();
        }
      } catch {}
      cleanupRecordingMedia();
      for (const url of Array.from(urls)) {
        try {
          URL.revokeObjectURL(url);
        } catch {}
      }
      urls.clear();
    };
  }, [cleanupRecordingMedia]);

  useEffect(() => {
    if (!menuAkses) return;
    const handleOutside = (e: MouseEvent) => {
      if (menuAksesRef.current && !menuAksesRef.current.contains(e.target as Node)) {
        setMenuAkses(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [menuAkses]);

  useEffect(() => {
    if (!isUploadModalOpen && !isLiveQaOpen && !menuAkses) return;
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (isUploadModalOpen && !uploadAudioStatus) {
        setIsUploadModalOpen(false);
      } else if (isLiveQaOpen) {
        setIsLiveQaOpen(false);
      } else if (menuAkses) {
        setMenuAkses(false);
      }
    };
    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [isUploadModalOpen, isLiveQaOpen, menuAkses, uploadAudioStatus]);

  const fetchSidebar = async () => {
    const history = await getSidebarSessions();
    setSessions(history);
  };

  useEffect(() => {
    let active = true;
    getSidebarSessions()
      .then((history) => {
        if (active) setSessions(history);
      })
      .catch(() => {});
    getProjects()
      .then((p) => {
        if (active && p) setProjects(p);
      })
      .catch(() => {});

    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const mid = params.get("meetingId")?.trim();
      if (mid) {
        (async () => {
          await Promise.resolve();
          if (!active) return;
          setIsLoadingDeepLink(true);
          try {
            const res = await fetch(`/api/meeting/${encodeURIComponent(mid)}`);
            const data = await res.json().catch(() => ({}));
            if (!res.ok) {
              throw new Error(
                data?.error ||
                  tr(
                    "notulen.loadError",
                    "Gagal memuat rekaman notulen.",
                    "Failed to load meeting recording."
                  )
              );
            }
            if (!active) return;
            const meetingId = data.id || mid;
            const record: MeetingResult = {
              id: meetingId,
              meetingId,
              noteId: typeof data.noteId === "string" ? data.noteId : "",
              title:
                data.title ||
                tr("ai.meetingNoteDefault", "Catatan Rapat", "Meeting Notes"),
              sourceTitle: typeof data.sourceTitle === "string" ? data.sourceTitle : "",
              mode: data.mode === "online" ? "online" : "offline",
              createdAt: data.createdAt || new Date().toISOString(),
              duration: typeof data.duration === "number" ? data.duration : 0,
              audioUrl: typeof data.audioUrl === "string" ? data.audioUrl : "",
              summary: typeof data.summary === "string" ? data.summary : "",
              transcript: typeof data.transcript === "string" ? data.transcript : "",
              segments: Array.isArray(data.segments) ? data.segments : [],
              createdTasks: Array.isArray(data.createdTasks) ? data.createdTasks : [],
              createdEvents: Array.isArray(data.createdEvents) ? data.createdEvents : [],
              speakerLabels:
                data.speakerLabels && typeof data.speakerLabels === "object"
                  ? data.speakerLabels
                  : undefined,
              highlights: Array.isArray(data.highlights) ? data.highlights : undefined,
              occupancy: Array.isArray(data.occupancy) ? data.occupancy : undefined,
              momStyle: typeof data.momStyle === "string" ? data.momStyle : undefined,
              projectId: typeof data.projectId === "string" ? data.projectId : null,
              language: typeof data.language === "string" ? data.language : undefined,
              shareToken: typeof data.shareToken === "string" ? data.shareToken : null,
              shareEnabled: typeof data.shareEnabled === "boolean" ? data.shareEnabled : false,
              highlighted: true,
            };
            setSessionChats((prev) => {
              if (prev.some((c) => c.meetingData?.meetingId === record.meetingId)) {
                return prev;
              }
              return [
                ...prev,
                {
                  id: makeClientId("meeting-link"),
                  prompt: null,
                  triageData: null,
                  meetingData: record,
                },
              ];
            });
            setTimeout(() => {
              const card = document.getElementById(`meeting-card-${record.meetingId}`);
              if (card) card.scrollIntoView({ behavior: "smooth", block: "center" });
              else messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
            }, 150);
          } catch (err: unknown) {
            if (!active) return;
            const msg = err instanceof Error ? err.message : String(err);
            setToast({ ok: false, msg });
          } finally {
            if (active) setIsLoadingDeepLink(false);
          }
        })();
      }
    }

    return () => {
      active = false;
    };
    // Mount effect for sidebar, projects, and optional ?meetingId deep-link
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!activeSessionId || activeSessionId === "loading") return;
    let active = true;
    getSessionChats(activeSessionId)
      .then((chats) => {
        if (!active) return;
        setSessionChats(chats);
        setTimeout(() => messagesEndRef.current?.scrollIntoView({ behavior: "smooth" }), 100);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [activeSessionId]);

  const handleRename = async (id: string) => {
    if (editTitleValue.trim() === "") {
      setEditingSessionId(null);
      return;
    }
    setSessions((prev) => prev.map((s) => (s.id === id ? { ...s, title: editTitleValue } : s)));
    setEditingSessionId(null);
    await renameSession(id, editTitleValue);
  };

  const handleDelete = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (confirm(tr("ai.confirmDelete", "Hapus obrolan ini?", "Delete this conversation?"))) {
      setSessions((prev) => prev.filter((s) => s.id !== id));
      if (activeSessionId === id) {
        setActiveSessionId(null);
        setSessionChats([]);
      }
      await deleteSession(id);
    }
  };

  const filteredSessions = sessions.filter((s) =>
    s.title.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const saveMeetingToNotes = useCallback(
    async (
      transcriptText: string,
      sourceTitle?: string,
      meetingMode?: RecordingMode | null,
      audioBlob?: Blob | null,
      durationSec?: number
    ) => {
      const cleanTranscript = transcriptText.trim();
      const hasUsableAudio = Boolean(audioBlob && audioBlob.size >= 4000);
      const apiMode: "online" | "offline" =
        meetingMode === "online" || meetingMode === "screen" ? "online" : "offline";
      const safeDuration =
        typeof durationSec === "number" && Number.isFinite(durationSec) && durationSec > 0
          ? Number(durationSec.toFixed(2))
          : 0;

      if (!hasUsableAudio && !cleanTranscript) {
        setToast({
          ok: false,
          msg: tr(
            "ai.emptyTranscript",
            "Belum ada transkrip untuk disimpan.",
            "No transcript available to save."
          ),
        });
        return;
      }
      if (!hasUsableAudio && cleanTranscript.length < 15) {
        setToast({
          ok: false,
          msg: tr(
            "ai.shortTranscript",
            "Transkrip terlalu pendek (minimal 15 karakter).",
            "Transcript is too short (minimum 15 characters)."
          ),
        });
        return;
      }

      setIsSavingMeeting(true);
      setTimeout(() => messagesEndRef.current?.scrollIntoView({ behavior: "smooth" }), 80);

      try {
        let r: Response;
        if (hasUsableAudio && audioBlob) {
          const formData = new FormData();
          const ext = extFromAudioMime(audioBlob.type || "audio/webm");
          formData.append("audio", audioBlob, `meeting.${ext}`);
          if (sourceTitle) formData.append("sourceTitle", sourceTitle);
          formData.append("mode", apiMode);
          formData.append("lang", lang);
          formData.append("autoCreate", "true");
          formData.append("momStyle", selectedMomStyle);
          if (selectedMeetingProjectId) formData.append("projectId", selectedMeetingProjectId);
          if (safeDuration > 0) formData.append("duration", String(safeDuration));
          if (cleanTranscript) formData.append("transcript", cleanTranscript);
          r = await fetch("/api/meeting", {
            method: "POST",
            body: formData,
          });
        } else {
          r = await fetch("/api/meeting", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              transcript: cleanTranscript,
              sourceTitle: sourceTitle || undefined,
              mode: apiMode,
              lang,
              autoCreate: true,
              momStyle: selectedMomStyle,
              ...(selectedMeetingProjectId ? { projectId: selectedMeetingProjectId } : {}),
              ...(safeDuration > 0 ? { duration: safeDuration } : {}),
            }),
          });
        }

        const j = await r.json().catch(() => ({}));

        if (!r.ok) {
          if (r.status >= 500 && cleanTranscript) {
            const fallbackTitle =
              tr("ai.fallbackNotePrefix", "Transkrip rapat ", "Meeting transcript ") +
              new Date().toLocaleDateString(lang === "en" ? "en-US" : "id-ID", {
                day: "numeric",
                month: "long",
              });
            await createNote(fallbackTitle, cleanTranscript, "");
            const fallbackResult: MeetingResult = {
              id: "",
              meetingId: "",
              noteId: "",
              title: fallbackTitle,
              summary: tr(
                "ai.fallbackSummary",
                "Ringkasan AI gagal dibuat, tetapi transkrip rapat tetap disimpan ke Notes.",
                "AI summary could not be generated, but the full transcript was saved to Notes."
              ),
              transcript: cleanTranscript,
              sourceTitle: sourceTitle || "",
              mode: apiMode,
              createdAt: new Date().toISOString(),
              duration: 0,
              audioUrl: "",
              segments: [],
              createdTasks: [],
              createdEvents: [],
              isFallback: true,
            };
            setSessionChats((prev) => [
              ...prev,
              {
                id: makeClientId("meeting-fallback"),
                prompt: null,
                triageData: null,
                meetingData: fallbackResult,
              },
            ]);
            setToast({
              ok: true,
              msg: tr(
                "ai.fallbackSavedToast",
                "Ringkasan AI gagal, transkrip tetap disimpan ke Notes.",
                "AI summary failed; raw transcript still saved to Notes."
              ),
            });
            return;
          }
          throw new Error(
            j?.error ||
              tr(
                "ai.meetingSaveError",
                "Gagal menyimpan ringkasan rapat.",
                "Failed to save meeting summary."
              )
          );
        }

        const meetingId = j.meetingId || j.id || "";
        let syncedHighlights: MeetingHighlight[] | undefined = Array.isArray(j.highlights)
          ? j.highlights
          : undefined;

        // M-06: Sync any live bookmarks marked during recording right after POST /api/meeting completes
        const pendingBookmarks = liveBookmarksRef.current;
        if (meetingId && pendingBookmarks.length > 0) {
          try {
            const hlRes = await fetch(`/api/meeting/${encodeURIComponent(meetingId)}`, {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ highlights: pendingBookmarks }),
            });
            if (hlRes.ok) {
              const hlJson = await hlRes.json().catch(() => ({}));
              if (Array.isArray(hlJson.highlights)) {
                syncedHighlights = hlJson.highlights;
              }
            }
          } catch {
            // Non-fatal: meeting itself is already saved.
          } finally {
            liveBookmarksRef.current = [];
            setLiveBookmarks([]);
            setBookmarkNoteInput("");
          }
        }

        const meetingResult: MeetingResult = {
          id: meetingId,
          meetingId,
          noteId: j.noteId || "",
          title:
            j.title ||
            sourceTitle ||
            tr("ai.meetingNoteDefault", "Catatan Rapat", "Meeting Notes"),
          summary: j.summary || "",
          transcript: j.transcript || cleanTranscript,
          sourceTitle: j.sourceTitle || sourceTitle || "",
          mode: j.mode === "online" ? "online" : apiMode,
          createdAt: j.createdAt || new Date().toISOString(),
          duration: typeof j.duration === "number" ? j.duration : 0,
          audioUrl: typeof j.audioUrl === "string" ? j.audioUrl : "",
          segments: Array.isArray(j.segments) ? j.segments : [],
          createdTasks: Array.isArray(j.createdTasks) ? j.createdTasks : [],
          createdEvents: Array.isArray(j.createdEvents) ? j.createdEvents : [],
          speakerLabels:
            j.speakerLabels && typeof j.speakerLabels === "object" ? j.speakerLabels : undefined,
          highlights: syncedHighlights,
          occupancy: Array.isArray(j.occupancy) ? j.occupancy : undefined,
          momStyle: typeof j.momStyle === "string" ? j.momStyle : selectedMomStyle,
          projectId: typeof j.projectId === "string" ? j.projectId : selectedMeetingProjectId || null,
          language: typeof j.language === "string" ? j.language : undefined,
          shareToken: typeof j.shareToken === "string" ? j.shareToken : null,
          shareEnabled: typeof j.shareEnabled === "boolean" ? j.shareEnabled : false,
        };

        lastFullAudioBlobRef.current = null;
        setHasPendingAudio(false);

        setSessionChats((prev) => [
          ...prev,
          {
            id: makeClientId("meeting"),
            prompt: null,
            triageData: null,
            meetingData: meetingResult,
          },
        ]);

        setToast({
          ok: true,
          msg: tr(
            "ai.meetingSavedToast",
            `Tersimpan ke Notes (${meetingResult.createdTasks.length} tugas, ${meetingResult.createdEvents.length} jadwal otomatis).`,
            `Saved to Notes (${meetingResult.createdTasks.length} tasks, ${meetingResult.createdEvents.length} schedules created).`
          ),
        });
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        setToast({ ok: false, msg });
      } finally {
        setIsSavingMeeting(false);
        setTimeout(() => messagesEndRef.current?.scrollIntoView({ behavior: "smooth" }), 100);
      }
    },
    [lang, selectedMeetingProjectId, selectedMomStyle, tr]
  );

  // M-05: Direct Audio/Video Upload -> POST /api/meeting
  const handleUploadAudioFile = useCallback(
    async (file?: File | null) => {
      if (!file) return;
      if (!isAudioVideoFile(file)) {
        const msg = tr(
          "ai.audioUnsupported",
          "Format tidak didukung. Gunakan .mp3, .wav, .m4a, .mp4, .webm, atau .ogg.",
          "Unsupported format. Use .mp3, .wav, .m4a, .mp4, .webm, or .ogg."
        );
        setUploadAudioError(msg);
        setToast({ ok: false, msg });
        return;
      }
      if (file.size > MAX_MEETING_UPLOAD_BYTES) {
        const msg = tr(
          "ai.audioTooLarge",
          "Ukuran berkas audio/video melebihi batas 100 MB.",
          "Audio/video file exceeds the 100 MB limit."
        );
        setUploadAudioError(msg);
        setToast({ ok: false, msg });
        return;
      }

      setUploadAudioError(null);
      setLastUploadedMeeting(null);
      setUploadAudioStatus({ fileName: file.name, stage: "uploading", progress: 25 });

      const progressTimer = window.setInterval(() => {
        setUploadAudioStatus((prev) => {
          if (!prev) return null;
          if (prev.progress < 55) {
            return { ...prev, progress: prev.progress + 10 };
          }
          return {
            ...prev,
            stage: "processing",
            progress: Math.min(92, prev.progress + 4),
          };
        });
      }, 900);

      try {
        const formData = new FormData();
        const cleanedTitle = file.name.replace(/\.[^.]+$/, "").slice(0, 120);
        formData.append("audio", file, file.name);
        if (cleanedTitle) formData.append("sourceTitle", cleanedTitle);
        formData.append("mode", "offline");
        formData.append("lang", lang);
        formData.append("autoCreate", "true");
        formData.append("momStyle", selectedMomStyle);
        if (selectedMeetingProjectId) formData.append("projectId", selectedMeetingProjectId);

        const res = await fetch("/api/meeting", {
          method: "POST",
          body: formData,
        });
        const j = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(
            j?.error ||
              tr(
                "ai.audioUploadError",
                "Gagal memproses rekaman audio/video.",
                "Failed to process uploaded audio/video."
              )
          );
        }

        const meetingId = j.meetingId || j.id || "";
        const meetingResult: MeetingResult = {
          id: meetingId,
          meetingId,
          noteId: j.noteId || "",
          title:
            j.title ||
            cleanedTitle ||
            tr("ai.meetingNoteDefault", "Catatan Rapat", "Meeting Notes"),
          summary: j.summary || "",
          transcript: j.transcript || "",
          sourceTitle: j.sourceTitle || cleanedTitle,
          mode: j.mode === "online" ? "online" : "offline",
          createdAt: j.createdAt || new Date().toISOString(),
          duration: typeof j.duration === "number" ? j.duration : 0,
          audioUrl: typeof j.audioUrl === "string" ? j.audioUrl : "",
          segments: Array.isArray(j.segments) ? j.segments : [],
          createdTasks: Array.isArray(j.createdTasks) ? j.createdTasks : [],
          createdEvents: Array.isArray(j.createdEvents) ? j.createdEvents : [],
          speakerLabels:
            j.speakerLabels && typeof j.speakerLabels === "object" ? j.speakerLabels : undefined,
          highlights: Array.isArray(j.highlights) ? j.highlights : undefined,
          occupancy: Array.isArray(j.occupancy) ? j.occupancy : undefined,
          momStyle: typeof j.momStyle === "string" ? j.momStyle : selectedMomStyle,
          projectId: typeof j.projectId === "string" ? j.projectId : selectedMeetingProjectId || null,
          language: typeof j.language === "string" ? j.language : undefined,
          shareToken: typeof j.shareToken === "string" ? j.shareToken : null,
          shareEnabled: typeof j.shareEnabled === "boolean" ? j.shareEnabled : false,
        };

        setSessionChats((prev) => [
          ...prev,
          {
            id: makeClientId("meeting-upload"),
            prompt: null,
            triageData: null,
            meetingData: meetingResult,
          },
        ]);
        setLastUploadedMeeting({ meetingId, title: meetingResult.title });
        setToast({
          ok: true,
          msg: tr(
            "ai.audioUploadSuccess",
            `Rekaman diproses (${meetingResult.createdTasks.length} tugas, ${meetingResult.createdEvents.length} jadwal).`,
            `Recording processed (${meetingResult.createdTasks.length} tasks, ${meetingResult.createdEvents.length} schedules).`
          ),
        });
        setTimeout(() => messagesEndRef.current?.scrollIntoView({ behavior: "smooth" }), 120);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        setUploadAudioError(msg);
        setToast({ ok: false, msg });
      } finally {
        window.clearInterval(progressTimer);
        setUploadAudioStatus(null);
      }
    },
    [lang, selectedMeetingProjectId, selectedMomStyle, tr]
  );

  // M-06: Live bookmark helpers during recording
  const handleAddLiveBookmark = useCallback(
    (tag: "Decision" | "Action" | "Important") => {
      const sec =
        meetingStartMsRef.current > 0
          ? Number(Math.max(0, (Date.now() - meetingStartMsRef.current) / 1000).toFixed(2))
          : 0;
      const item: MeetingHighlight = {
        id: makeClientId("hl"),
        sec,
        tag,
        note: bookmarkNoteInput.trim().slice(0, 300),
      };
      liveBookmarksRef.current = [...liveBookmarksRef.current, item];
      setLiveBookmarks(liveBookmarksRef.current);
      setBookmarkNoteInput("");
      setToast({
        ok: true,
        msg: `${tag} [${formatElapsedClock(sec)}] ${tr("ai.bookmarkSaved", "ditandai.", "marked.")}`,
      });
    },
    [bookmarkNoteInput, tr]
  );

  const handleRemoveLiveBookmark = useCallback((id: string) => {
    liveBookmarksRef.current = liveBookmarksRef.current.filter((b) => b.id !== id);
    setLiveBookmarks(liveBookmarksRef.current);
  }, []);

  // M-07: Live Q&A ("Tanya AI Tengah Rapat" / Cheat Mode)
  const handleAskLiveQa = useCallback(
    async (customQuestion?: string) => {
      const q = (customQuestion ?? liveQaQuestion).trim();
      if (q.length < 2 || liveQaLoading) return;
      setLiveQaLoading(true);
      if (!customQuestion) setLiveQaQuestion("");

      try {
        const res = await fetch("/api/meeting/live-qa", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            question: q,
            liveTranscript: meetingTranscriptRef.current || liveTranscript,
            projectId: selectedMeetingProjectId || undefined,
            lang,
          }),
        });
        const j = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(
            j?.error ||
              tr("ai.liveQaError", "Live Q&A gagal diproses.", "Live Q&A request failed.")
          );
        }
        setLiveQaHistory((prev) => [
          ...prev,
          {
            id: makeClientId("qa"),
            question: q,
            answer: typeof j.answer === "string" ? j.answer : "",
            sources: Array.isArray(j.sources) ? j.sources : [],
          },
        ]);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        setLiveQaHistory((prev) => [
          ...prev,
          {
            id: makeClientId("qa-err"),
            question: q,
            answer: msg,
            sources: [],
            isError: true,
          },
        ]);
      } finally {
        setLiveQaLoading(false);
      }
    },
    [lang, liveQaLoading, liveQaQuestion, liveTranscript, selectedMeetingProjectId, tr]
  );

  const transcribeSegmentBlob = useCallback((blob: Blob, segIdx: number, mimeType: string) => {
    const task = (async () => {
      try {
        const r = await fetch("/api/stt?lang=multi&interim=true", {
          method: "POST",
          headers: { "Content-Type": mimeType || "audio/webm" },
          body: blob,
        });
        const j = await r.json().catch(() => ({}));
        if (r.ok && typeof j?.transcript === "string" && j.transcript.trim()) {
          segmentsMapRef.current.set(segIdx, j.transcript.trim());
          const accumulated = Array.from(segmentsMapRef.current.entries())
            .sort((a, b) => a[0] - b[0])
            .map(([, txt]) => txt)
            .join(" ")
            .trim();
          meetingTranscriptRef.current = accumulated;
          setLiveTranscript(accumulated);
        }
      } catch {
        // Keep recording subsequent segments if one upload fails
      }
    })().finally(() => {
      pendingSttRef.current.delete(task);
    });
    pendingSttRef.current.add(task);
  }, []);

  const rekamSegmen = useCallback(
    (stream: MediaStream) => {
      const mime = MediaRecorder.isTypeSupported("audio/webm") ? "audio/webm" : "";
      const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      const bagian: Blob[] = [];
      const segIdx = segmentSeqRef.current++;

      let resolveStopped!: () => void;
      currentRecStoppedRef.current = new Promise<void>((res) => {
        resolveStopped = res;
      });

      rec.addEventListener("dataavailable", (e) => {
        if (e.data && e.data.size > 0) bagian.push(e.data);
      });

      rec.addEventListener("stop", () => {
        if (segmentTimerRef.current) {
          clearTimeout(segmentTimerRef.current);
          segmentTimerRef.current = null;
        }
        const blob = new Blob(bagian, { type: mime || "audio/webm" });
        if (blob.size > 1200) {
          transcribeSegmentBlob(blob, segIdx, mime || "audio/webm");
        }
        resolveStopped();
        if (!segStopRef.current && stream.getAudioTracks().some((t) => t.readyState === "live")) {
          rekamSegmenRef.current(stream);
        }
      });

      rec.start();
      mediaRecorderRef.current = rec;
      const chunkMs = Math.max(1500, Math.min(6000, chunkIntervalMsRef.current || 2000));
      segmentTimerRef.current = setTimeout(() => {
        try {
          if (rec.state === "recording") rec.stop();
        } catch {}
      }, chunkMs);
    },
    [transcribeSegmentBlob]
  );

  useEffect(() => {
    rekamSegmenRef.current = rekamSegmen;
  }, [rekamSegmen]);

  const handleStopRecording = useCallback(async () => {
    if (segStopRef.current && !isRecording) return;
    const stoppedMode = recordModeRef.current;
    const sourceTitle = activeMeetingSourceNameRef.current || undefined;

    segStopRef.current = true;
    recordModeRef.current = null;
    if (segmentTimerRef.current) {
      clearTimeout(segmentTimerRef.current);
      segmentTimerRef.current = null;
    }

    setIsRecording(false);
    setRecordMode(null);
    setLiveSttBadge("");
    setIsFinalizingTranscript(true);

    if (wsMediaRecorderRef.current && wsMediaRecorderRef.current.state !== "inactive") {
      try {
        wsMediaRecorderRef.current.stop();
      } catch {}
    }
    wsMediaRecorderRef.current = null;
    if (liveSttWsRef.current) {
      try {
        liveSttWsRef.current.close();
      } catch {}
      liveSttWsRef.current = null;
    }

    const rec = mediaRecorderRef.current;
    const waitStopped = currentRecStoppedRef.current;
    const fullRec = fullRecorderRef.current;
    const waitFullStopped = fullRecStoppedRef.current;
    const actualFullMime = fullRec?.mimeType || fullAudioMimeRef.current || "audio/webm";

    const stopPromises: Promise<void>[] = [];

    if (rec && rec.state !== "inactive") {
      try {
        rec.stop();
      } catch {}
      if (waitStopped) {
        stopPromises.push(
          Promise.race([
            waitStopped,
            new Promise<void>((resolve) => setTimeout(resolve, 3500)),
          ])
        );
      }
    }

    if (fullRec && fullRec.state !== "inactive") {
      try {
        fullRec.stop();
      } catch {}
      if (waitFullStopped) {
        stopPromises.push(
          Promise.race([
            waitFullStopped,
            new Promise<void>((resolve) => setTimeout(resolve, 3500)),
          ])
        );
      }
    }

    if (stopPromises.length > 0) {
      await Promise.all(stopPromises);
    }

    mediaRecorderRef.current = null;
    currentRecStoppedRef.current = null;
    fullRecorderRef.current = null;
    fullRecStoppedRef.current = null;

    cleanupRecordingMedia();

    if (pendingSttRef.current.size > 0) {
      await Promise.all(Array.from(pendingSttRef.current));
    }

    setIsFinalizingTranscript(false);

    const fullTranscript = meetingTranscriptRef.current.trim();

    if (stoppedMode === "mic") {
      fullAudioChunksRef.current = [];
      lastFullAudioBlobRef.current = null;
      setHasPendingAudio(false);
      if (!fullTranscript) {
        setToast({
          ok: false,
          msg: tr(
            "ai.noSpeechDetected",
            "Rekaman selesai. Tidak ada ucapan yang tertangkap.",
            "Recording finished. No speech was detected."
          ),
        });
        return;
      }
      setInputText((prev) => (prev.trim() ? `${prev.trim()} ${fullTranscript}` : fullTranscript));
      setLastRecordedMode("mic");
      setToast({
        ok: true,
        msg: tr(
          "ai.micTranscriptReady",
          "Rekaman selesai. Transkrip ditambahkan ke kotak pesan.",
          "Recording finished. Transcript added to message box."
        ),
      });
      return;
    }

    const fullAudioBlob =
      fullAudioChunksRef.current.length > 0
        ? new Blob(fullAudioChunksRef.current, { type: actualFullMime })
        : null;
    fullAudioChunksRef.current = [];
    const elapsedSec =
      meetingStartMsRef.current > 0
        ? Math.max(0, (Date.now() - meetingStartMsRef.current) / 1000)
        : 0;
    meetingStartMsRef.current = 0;
    lastRecordedDurationRef.current = elapsedSec;
    const hasUsableAudio = Boolean(fullAudioBlob && fullAudioBlob.size >= 4000);
    lastFullAudioBlobRef.current = hasUsableAudio ? fullAudioBlob : null;
    setHasPendingAudio(hasUsableAudio);

    if (!hasUsableAudio && !fullTranscript) {
      setToast({
        ok: false,
        msg: tr(
          "ai.noSpeechDetected",
          "Rekaman selesai. Tidak ada ucapan yang tertangkap.",
          "Recording finished. No speech was detected."
        ),
      });
      return;
    }

    setLastRecordedMode(stoppedMode);
    if (hasUsableAudio || fullTranscript.length >= 15) {
      await saveMeetingToNotes(
        fullTranscript,
        sourceTitle,
        stoppedMode,
        hasUsableAudio ? fullAudioBlob : null,
        elapsedSec
      );
    } else {
      setToast({
        ok: true,
        msg: tr(
          "ai.transcriptTooShort",
          "Rekaman selesai. Transkrip terlalu pendek untuk diringkas otomatis (<15 karakter).",
          "Recording finished. Transcript is too short for auto-summary (<15 characters)."
        ),
      });
    }
  }, [cleanupRecordingMedia, isRecording, saveMeetingToNotes, tr]);

  useEffect(() => {
    handleStopRecordingRef.current = handleStopRecording;
  }, [handleStopRecording]);

  const handleStartRecording = async (
    mode: RecordingMode,
    selectedSourceName?: string
  ) => {
    if (isRecording || isFinalizingTranscript || isSavingMeeting) return;

    try {
      segmentSeqRef.current = 0;
      segmentsMapRef.current.clear();
      wsFinalPartsRef.current = [];
      meetingTranscriptRef.current = "";
      fullAudioChunksRef.current = [];
      lastFullAudioBlobRef.current = null;
      liveBookmarksRef.current = [];
      setLiveBookmarks([]);
      setBookmarkNoteInput("");
      setHasPendingAudio(false);
      setLiveTranscript("");
      setLastRecordedMode(null);
      setLiveSttBadge("");

      let stream: MediaStream;

      if (mode === "mic" || mode === "offline_meeting") {
        const mic = await navigator.mediaDevices.getUserMedia({ audio: true });
        micStreamRef.current = mic;
        activeMeetingSourceNameRef.current = "";
        setActiveMeetingSourceName("");
        stream = mic;
      } else if (mode === "screen") {
        const layar = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
        layar.getVideoTracks().forEach((v) => v.stop());
        if (!layar.getAudioTracks().length) {
          layar.getTracks().forEach((track) => track.stop());
          setToast({
            ok: false,
            msg: tr(
              "ai.noScreenAudio",
              "Tidak ada suara layar yang tertangkap. Centang 'Bagikan audio' / 'Share audio'.",
              "No screen audio captured. Please enable 'Share audio'."
            ),
          });
          return;
        }
        displayStreamRef.current = layar;
        const sourceLabel =
          selectedSourceName || tr("ai.recordScreen", "Audio Layar", "Screen Audio");
        activeMeetingSourceNameRef.current = sourceLabel;
        setActiveMeetingSourceName(sourceLabel);
        layar.getAudioTracks().forEach((track) => {
          track.addEventListener("ended", () => {
            if (!segStopRef.current) {
              void handleStopRecordingRef.current?.();
            }
          });
        });
        stream = layar;
      } else {
        // online: suara kita (mic) + suara peserta (sistem/tab terpilih) digabung via AudioContext
        const layar = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
        layar.getVideoTracks().forEach((v) => v.stop());
        displayStreamRef.current = layar;

        let mic: MediaStream | null = null;
        try {
          mic = await navigator.mediaDevices.getUserMedia({ audio: true });
          micStreamRef.current = mic;
        } catch {
          mic = null;
        }

        const hasMicAudio = (mic?.getAudioTracks().length ?? 0) > 0;
        const hasDisplayAudio = layar.getAudioTracks().length > 0;

        if (!hasMicAudio && !hasDisplayAudio) {
          cleanupRecordingMedia();
          setToast({
            ok: false,
            msg: tr(
              "ai.noMeetingAudio",
              "Tidak ada suara yang tertangkap. Izinkan mikrofon dan centang Share audio.",
              "No audio captured. Allow microphone access and check Share audio."
            ),
          });
          return;
        }

        if (hasMicAudio && !hasDisplayAudio) {
          setToast({
            ok: true,
            msg: tr(
              "ai.onlyMicWarning",
              "Suara peserta tidak tertangkap (pastikan Share audio aktif). Merekam mikrofon.",
              "Participant audio not captured (ensure Share audio is checked). Recording mic."
            ),
          });
        } else if (!hasMicAudio && hasDisplayAudio) {
          setToast({
            ok: true,
            msg: tr(
              "ai.onlyDisplayWarning",
              "Mikrofon tidak tersedia. Merekam audio peserta rapat saja.",
              "Microphone unavailable. Recording participant audio only."
            ),
          });
        }

        const ctx = new AudioContext();
        if (ctx.state === "suspended") {
          await ctx.resume().catch(() => {});
        }
        audioCtxRef.current = ctx;
        const gabung = ctx.createMediaStreamDestination();
        if (hasMicAudio && mic) {
          ctx.createMediaStreamSource(mic).connect(gabung);
        }
        if (hasDisplayAudio) {
          ctx.createMediaStreamSource(layar).connect(gabung);
        }

        const sourceLabel =
          selectedSourceName || tr("ai.onlineDefaultSource", "Rapat Online", "Online Meeting");
        activeMeetingSourceNameRef.current = sourceLabel;
        setActiveMeetingSourceName(sourceLabel);

        layar.getAudioTracks().forEach((track) => {
          track.addEventListener("ended", () => {
            if (!segStopRef.current) {
              void handleStopRecordingRef.current?.();
            }
          });
        });

        stream = gabung.stream;
      }

      streamRef.current = stream;
      recordModeRef.current = mode;
      meetingStartMsRef.current = Date.now();
      lastRecordedDurationRef.current = 0;
      setRecordMode(mode);
      setIsRecording(true);
      segStopRef.current = false;

      if (mode === "online" || mode === "screen" || mode === "offline_meeting") {
        const mime = pickSupportedAudioMime();
        fullAudioMimeRef.current = mime || "audio/webm";
        try {
          const fullRec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
          let resolveFullStop!: () => void;
          fullRecStoppedRef.current = new Promise<void>((res) => {
            resolveFullStop = res;
          });
          fullRec.addEventListener("dataavailable", (e) => {
            if (e.data && e.data.size > 0) {
              fullAudioChunksRef.current.push(e.data);
            }
          });
          fullRec.addEventListener("stop", () => {
            resolveFullStop();
          });
          fullRec.addEventListener("error", () => {
            resolveFullStop();
          });
          fullRec.start(1000);
          fullRecorderRef.current = fullRec;
        } catch {
          fullRecorderRef.current = null;
          fullRecStoppedRef.current = null;
        }
      }

      // M-02: Query /api/stt?mode=ws-config for WebSocket streaming or fast chunked interim STT
      chunkIntervalMsRef.current = 2000;
      let startedViaWs = false;
      try {
        const ctrl = new AbortController();
        const cfgTimer = window.setTimeout(() => ctrl.abort(), 2500);
        const cfgRes = await fetch(
          `/api/stt?mode=ws-config&lang=${lang === "en" ? "en" : "multi"}`,
          { signal: ctrl.signal }
        );
        window.clearTimeout(cfgTimer);
        if (cfgRes.ok) {
          const cfg = await cfgRes.json().catch(() => null);
          const fallbackMs = Number(cfg?.fallbackChunkMs);
          if (Number.isFinite(fallbackMs) && fallbackMs >= 1500 && fallbackMs <= 6000) {
            chunkIntervalMsRef.current = fallbackMs;
          }
          if (
            cfg?.wsSupported === true &&
            typeof cfg.wsUrl === "string" &&
            Array.isArray(cfg.subprotocol) &&
            cfg.subprotocol.length > 0 &&
            typeof WebSocket !== "undefined"
          ) {
            try {
              const ws = new WebSocket(cfg.wsUrl, cfg.subprotocol as string[]);
              liveSttWsRef.current = ws;
              let fellBack = false;
              const triggerFallback = () => {
                if (fellBack || segStopRef.current) return;
                fellBack = true;
                if (wsMediaRecorderRef.current && wsMediaRecorderRef.current.state !== "inactive") {
                  try {
                    wsMediaRecorderRef.current.stop();
                  } catch {}
                }
                wsMediaRecorderRef.current = null;
                liveSttWsRef.current = null;
                setLiveSttBadge(`${Math.round(chunkIntervalMsRef.current / 1000)}s STT`);
                rekamSegmen(stream);
              };

              ws.addEventListener("open", () => {
                if (segStopRef.current) {
                  try {
                    ws.close();
                  } catch {}
                  return;
                }
                const wsMime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
                  ? "audio/webm;codecs=opus"
                  : MediaRecorder.isTypeSupported("audio/webm")
                  ? "audio/webm"
                  : "";
                try {
                  const wsRec = new MediaRecorder(stream, wsMime ? { mimeType: wsMime } : undefined);
                  wsRec.addEventListener("dataavailable", (ev) => {
                    if (ev.data && ev.data.size > 0 && ws.readyState === WebSocket.OPEN) {
                      ws.send(ev.data);
                    }
                  });
                  wsRec.start(250);
                  wsMediaRecorderRef.current = wsRec;
                  setLiveSttBadge("Live WS");
                } catch {
                  triggerFallback();
                }
              });

              ws.addEventListener("message", (ev) => {
                try {
                  const payload = JSON.parse(String(ev.data || "{}"));
                  const altText = String(
                    payload?.channel?.alternatives?.[0]?.transcript || ""
                  ).trim();
                  if (!altText) return;
                  if (payload?.is_final) {
                    wsFinalPartsRef.current.push(altText);
                    const combined = wsFinalPartsRef.current.join(" ").trim();
                    meetingTranscriptRef.current = combined;
                    setLiveTranscript(combined);
                  } else {
                    const combined = [...wsFinalPartsRef.current, altText].join(" ").trim();
                    setLiveTranscript(combined);
                  }
                } catch {
                  // Ignore non-JSON control messages
                }
              });

              ws.addEventListener("error", () => triggerFallback());
              ws.addEventListener("close", () => {
                if (!segStopRef.current) triggerFallback();
              });
              startedViaWs = true;
            } catch {
              startedViaWs = false;
            }
          }
        }
      } catch {
        // Fallback to fast chunked interim STT below
      }

      if (!startedViaWs) {
        setLiveSttBadge(`${Math.round(chunkIntervalMsRef.current / 1000)}s STT`);
        rekamSegmen(stream);
      }
    } catch (error: unknown) {
      cleanupRecordingMedia();
      const errName =
        error && typeof error === "object" && "name" in error
          ? String((error as { name?: string }).name)
          : String(error);
      setToast({
        ok: false,
        msg:
          tr("ai.recordCancelled", "Akses rekaman dibatalkan: ", "Recording access cancelled: ") +
          errName,
      });
    }
  };

  const handleSourceSelected = (source: MeetingSourceSelection) => {
    const mode = pendingPickerMode;
    setIsSourcePickerOpen(false);
    setActiveMeetingSourceName(source.name);
    activeMeetingSourceNameRef.current = source.name;
    void handleStartRecording(mode, source.name);
  };

  const simpanTranskrip = async () => {
    if (isSavingMeeting || isFinalizingTranscript) return;
    if (isRecording) {
      await handleStopRecording();
      return;
    }
    const isi = (meetingTranscriptRef.current || liveTranscript || inputText).trim();
    await saveMeetingToNotes(
      isi,
      activeMeetingSourceNameRef.current || undefined,
      lastRecordedMode || "offline_meeting",
      lastFullAudioBlobRef.current,
      lastRecordedDurationRef.current
    );
  };

  const processMessage = async (textToSend: string, isRawPrompt = false) => {
    const currentAttachments = isRawPrompt ? [] : attachments;
    const trimmedText = textToSend.trim();
    if ((!trimmedText && currentAttachments.length === 0) || isProcessing) return;

    if (isRecording) {
      await handleStopRecording();
    }

    const visiblePromptText = isRawPrompt
      ? textToSend
      : trimmedText ||
        tr("ai.analyzeAttachments", "Analisis berkas yang dilampirkan", "Analyze the attached file(s)");

    const transcriptPayload = isRawPrompt
      ? textToSend
      : serializeAttachmentsTranscript(visiblePromptText, currentAttachments);

    setIsProcessing(true);
    if (!isRawPrompt) {
      setInputText("");
      setAttachments([]);
    }

    const tempUserChat: ChatEntry = {
      id: makeClientId("user"),
      prompt: transcriptPayload,
      triageData: null,
    };
    setSessionChats((prev) => [...prev, tempUserChat]);
    setTimeout(() => messagesEndRef.current?.scrollIntoView({ behavior: "smooth" }), 100);

    try {
      const res = await fetch("/api/triage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ transcript: transcriptPayload, sessionId: activeSessionId }),
      });

      if (!res.ok) {
        throw new Error(tr("ai.fetchError", "Gagal mengambil respon", "Failed to fetch response"));
      }

      const data = await res.json();

      if (!isRawPrompt) {
        for (const att of currentAttachments) {
          if (att.previewUrl) revokeAttachmentUrl(att.previewUrl);
        }
      }

      if (data.sessionId && data.sessionId !== activeSessionId) {
        setActiveSessionId(data.sessionId);
        await fetchSidebar();
      } else {
        setSessionChats((prev) => [
          ...prev,
          { id: makeClientId("ai"), prompt: null, triageData: data },
        ]);
      }
    } catch {
      setToast({
        ok: false,
        msg: tr(
          "ai.connectionLost",
          "Koneksi terputus. Silakan coba lagi.",
          "Connection lost. Please try again."
        ),
      });
      setSessionChats((prev) => prev.filter((c) => c.id !== tempUserChat.id));
      if (!isRawPrompt) {
        setInputText(textToSend);
        setAttachments(currentAttachments);
      }
    } finally {
      setIsProcessing(false);
      setTimeout(() => messagesEndRef.current?.scrollIntoView({ behavior: "smooth" }), 100);
    }
  };

  // Berkas dilampirkan sebagai konteks: teks dibaca langsung, gambar/PDF/Office diekstrak server.
  const unggahBerkas = async (file?: File | null) => {
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) {
      setToast({
        ok: false,
        msg: tr("ai.fileTooLarge", "Berkas lebih dari 8 MB.", "File exceeds 8 MB."),
      });
      return;
    }
    setIsUploadingFile(true);
    setToast({
      ok: true,
      msg: tr("ai.readingFile", "Membaca ", "Reading ") + file.name + "…",
    });
    try {
      const r = await fetch("/api/ai/berkas", {
        method: "POST",
        headers: {
          "Content-Type": file.type || "application/octet-stream",
          "x-nama-berkas": encodeURIComponent(file.name),
        },
        body: file,
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) {
        setToast({
          ok: false,
          msg: j.error || tr("ai.fileReadError", "Berkas gagal dibaca.", "Failed to read file."),
        });
        return;
      }
      const kind = inferAttachmentKind(file.name, file.type);
      const previewUrl =
        file.type.startsWith("image/") || kind === "image"
          ? URL.createObjectURL(file)
          : undefined;
      if (previewUrl) {
        objectUrlsRef.current.add(previewUrl);
      }
      const extractedText = String(j.teks || "").slice(0, 9000);
      setAttachments((prev) => [
        ...prev,
        {
          id: makeClientId("att"),
          name: file.name,
          kind,
          previewUrl,
          extractedText,
        },
      ]);
      setToast({
        ok: true,
        msg:
          tr("ai.fileAttachedPrefix", "Berkas ", "Attached ") +
          file.name +
          tr(
            "ai.fileAttachedSuffix",
            " dilampirkan. Tulis pertanyaan lalu kirim.",
            ". Write your prompt and send."
          ),
      });
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      setToast({
        ok: false,
        msg: tr("ai.fileFailed", "Gagal membaca berkas: ", "Failed to read file: ") + msg,
      });
    } finally {
      setIsUploadingFile(false);
    }
  };

  const handleAttachFiles = async (fileList: FileList | File[] | null | undefined) => {
    const list = fileList ? Array.from(fileList) : [];
    for (const file of list) {
      await unggahBerkas(file);
    }
  };

  const showTranscriptBar =
    isRecording ||
    isFinalizingTranscript ||
    isSavingMeeting ||
    hasPendingAudio ||
    Boolean(liveTranscript);

  const showAttachmentStrip = attachments.length > 0 || isUploadingFile;
  const workspaceBottomPad =
    showTranscriptBar && showAttachmentStrip
      ? "pb-60"
      : showTranscriptBar || showAttachmentStrip
      ? "pb-44"
      : "pb-28";

  const recordingModeLabel =
    recordMode === "online" || lastRecordedMode === "online"
      ? tr("ai.onlineDefaultSource", "Rapat Online", "Online Meeting")
      : recordMode === "offline_meeting" || lastRecordedMode === "offline_meeting"
      ? tr("ai.recordOfflineMeeting", "Rapat Offline (Mic)", "Offline Meeting (Mic)")
      : recordMode === "screen" || lastRecordedMode === "screen"
      ? tr("ai.recordScreen", "Audio Layar", "Screen Audio")
      : tr("ai.modeMic", "Mikrofon", "Microphone");

  return (
    <div className="flex h-[calc(100vh-2rem)] bg-white dark:bg-slate-900 text-gray-800 dark:text-slate-100 rounded-2xl overflow-hidden shadow-sm border border-gray-200 dark:border-slate-800">
      {/* SIDEBAR AREA */}
      <div
        className={`bg-gray-50 dark:bg-slate-950/70 border-r border-gray-200 dark:border-slate-800 flex flex-col transition-all duration-300 ease-in-out ${
          isSidebarOpen ? "w-72" : "w-0 border-r-0 overflow-hidden"
        }`}
      >
        <div className="p-4 border-b border-gray-200 dark:border-slate-800 flex justify-between items-center w-72 shrink-0">
          <h2 className="font-bold text-gray-700 dark:text-slate-200">LockIn AI</h2>
          <button
            type="button"
            onClick={() => {
              setActiveSessionId(null);
              setSessionChats([]);
            }}
            className="p-2 bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 rounded-lg hover:bg-blue-100 dark:hover:bg-blue-900/60 transition-colors"
            title={tr("ai.newChat", "Obrolan Baru", "New Chat")}
            aria-label={tr("ai.newChat", "Obrolan Baru", "New Chat")}
          >
            <Plus className="w-4 h-4" />
          </button>
        </div>

        <div className="p-3 w-72 shrink-0">
          <div className="relative">
            <Search className="w-4 h-4 absolute left-3 top-2.5 text-gray-400 dark:text-slate-500" />
            <input
              type="text"
              placeholder={tr("ai.searchChats", "Cari obrolan...", "Search chats...")}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 rounded-lg pl-9 pr-3 py-2 text-xs text-gray-800 dark:text-slate-100 placeholder-gray-400 dark:placeholder-slate-500 focus:outline-none focus:border-blue-400 dark:focus:border-blue-500"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-3 pb-3 space-y-1 w-72 shrink-0 custom-scrollbar">
          {filteredSessions.map((item) => (
            <div
              key={item.id}
              onClick={() => {
                if (editingSessionId !== item.id) setActiveSessionId(item.id);
              }}
              className={`group relative w-full text-left p-3 rounded-xl transition-all flex items-center justify-between cursor-pointer ${
                activeSessionId === item.id
                  ? "bg-blue-50 dark:bg-blue-950/50 border-blue-200 dark:border-blue-800 border text-blue-700 dark:text-blue-300"
                  : "hover:bg-gray-100 dark:hover:bg-slate-800/70 border border-transparent text-gray-600 dark:text-slate-300"
              }`}
            >
              <div className="flex items-center gap-3 overflow-hidden flex-1">
                <MessageSquare
                  className={`w-4 h-4 shrink-0 ${
                    activeSessionId === item.id
                      ? "text-blue-500 dark:text-blue-400"
                      : "text-gray-400 dark:text-slate-500"
                  }`}
                />
                {editingSessionId === item.id ? (
                  <input
                    autoFocus
                    type="text"
                    value={editTitleValue}
                    onChange={(e) => setEditTitleValue(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void handleRename(item.id);
                    }}
                    className="w-full bg-white dark:bg-slate-900 border border-blue-300 dark:border-blue-600 rounded px-2 py-0.5 text-sm text-gray-800 dark:text-slate-100 outline-none"
                  />
                ) : (
                  <p className="text-sm font-semibold truncate pr-2">{item.title}</p>
                )}
              </div>
              {editingSessionId === item.id ? (
                <div className="flex gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleRename(item.id);
                    }}
                    className="text-green-600 dark:text-emerald-400 hover:bg-green-100 dark:hover:bg-emerald-950 p-1 rounded"
                  >
                    <Check className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setEditingSessionId(null);
                    }}
                    className="text-gray-400 dark:text-slate-400 hover:bg-gray-200 dark:hover:bg-slate-700 p-1 rounded"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                <div className="hidden group-hover:flex items-center gap-1 shrink-0 bg-gradient-to-l from-gray-100 dark:from-slate-800 via-gray-100 dark:via-slate-800 pl-2 rounded-r-lg">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setEditingSessionId(item.id);
                      setEditTitleValue(item.title);
                    }}
                    className="text-gray-400 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 p-1"
                    title={tr("ai.renameSession", "Ganti Nama", "Rename")}
                    aria-label={tr("ai.renameSession", "Ganti Nama", "Rename")}
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => void handleDelete(item.id, e)}
                    className="text-gray-400 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 p-1"
                    title={tr("ai.deleteSession", "Hapus Obrolan", "Delete Chat")}
                    aria-label={tr("ai.deleteSession", "Hapus Obrolan", "Delete Chat")}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* MAIN WORKSPACE */}
      <div
        className={`flex-1 flex flex-col relative bg-white dark:bg-slate-900 min-w-0 ${workspaceBottomPad}`}
        onDragEnter={(e) => {
          if (!e.dataTransfer?.types?.includes("Files")) return;
          e.preventDefault();
          e.stopPropagation();
          dragDepthRef.current += 1;
          setIsDraggingOver(true);
        }}
        onDragOver={(e) => {
          if (!e.dataTransfer?.types?.includes("Files")) return;
          e.preventDefault();
          e.stopPropagation();
        }}
        onDragLeave={(e) => {
          if (!e.dataTransfer?.types?.includes("Files")) return;
          e.preventDefault();
          e.stopPropagation();
          dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
          if (dragDepthRef.current === 0) setIsDraggingOver(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          dragDepthRef.current = 0;
          setIsDraggingOver(false);
          if (e.dataTransfer?.files?.length) {
            const dropped = Array.from(e.dataTransfer.files);
            const audioFiles = dropped.filter(isAudioVideoFile);
            const docFiles = dropped.filter((f) => !isAudioVideoFile(f));
            if (audioFiles.length > 0) {
              void handleUploadAudioFile(audioFiles[0]);
            }
            if (docFiles.length > 0) {
              void handleAttachFiles(docFiles);
            }
          }
        }}
      >
        {isDraggingOver && (
          <div className="pointer-events-none absolute inset-3 z-40 rounded-2xl border-2 border-dashed border-blue-500 bg-blue-50/85 dark:bg-slate-900/90 backdrop-blur-xs flex flex-col items-center justify-center gap-2 text-center p-6">
            <Paperclip className="w-8 h-8 text-blue-600 dark:text-blue-400" />
            <p className="text-sm font-bold text-blue-800 dark:text-blue-200">
              {tr(
                "ai.dropFilesPrompt",
                "Lepas dokumen/gambar untuk dilampirkan, atau audio/video untuk langsung jadi Notulen",
                "Drop docs/images to attach, or audio/video to generate Meeting Notes"
              )}
            </p>
            <p className="text-xs text-blue-600/80 dark:text-slate-400">
              MP3, WAV, M4A, MP4, WEBM, OGG • PDF, DOCX, XLSX, PPTX, TXT, PNG, JPG
            </p>
          </div>
        )}
        <div className="absolute top-4 left-4 z-10">
          <button
            type="button"
            onClick={() => setIsSidebarOpen(!isSidebarOpen)}
            className="p-2 bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 text-gray-500 dark:text-slate-300 rounded-lg hover:bg-gray-50 dark:hover:bg-slate-700 shadow-sm transition-colors"
            title={tr("ai.toggleSidebar", "Tutup/Buka Sidebar", "Toggle Sidebar")}
            aria-label={tr("ai.toggleSidebar", "Tutup/Buka Sidebar", "Toggle Sidebar")}
          >
            {isSidebarOpen ? (
              <PanelLeftClose className="w-5 h-5" />
            ) : (
              <PanelLeftOpen className="w-5 h-5" />
            )}
          </button>
        </div>

        {/* MAIN CHAT AREA */}
        <div className="flex-1 overflow-y-auto p-6 md:p-10 flex flex-col gap-8 custom-scrollbar">
          {sessionChats.length === 0 &&
          !activeSessionId &&
          !isSavingMeeting &&
          !isLoadingDeepLink ? (
            <div className="h-full flex flex-col items-center justify-center text-center transform -translate-y-10">
              <Image
                src="/logo_Lockin.png"
                alt="LockIn"
                width={64}
                height={64}
                className="mb-6 opacity-80"
              />
              <h1 className="text-3xl md:text-4xl font-semibold bg-clip-text text-transparent bg-gradient-to-r from-gray-700 to-gray-900 dark:from-slate-100 dark:to-blue-300">
                {tr("ai.welcomeTitle", "Asisten Rapat & Triage AI", "AI Meeting & Triage Assistant")}
              </h1>
              <p className="text-gray-400 dark:text-slate-400 mt-4 max-w-md text-sm leading-relaxed">
                {tr(
                  "ai.welcomeSub",
                  "Rekam rapat online, suara layar, atau ketik perintah untuk langsung jadi catatan, tugas, dan jadwal.",
                  "Record online meetings, system audio, or type commands to turn them into notes, tasks, and schedules."
                )}
              </p>
              <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
                {isDesktopApp && (
                  <button
                    type="button"
                    disabled={isRecording || isFinalizingTranscript || isSavingMeeting}
                    onClick={() => {
                      setPendingPickerMode("online");
                      setIsSourcePickerOpen(true);
                    }}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white shadow-sm transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <Headphones className="w-4 h-4" />
                    {tr(
                      "ai.recordOnline",
                      "Rapat Online (Mic + Peserta)",
                      "Online Meeting (Mic + Participants)"
                    )}
                  </button>
                )}
                <button
                  type="button"
                  disabled={isRecording || isFinalizingTranscript || isSavingMeeting}
                  onClick={() => void handleStartRecording("offline_meeting")}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/70 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 transition-colors cursor-pointer disabled:opacity-50"
                >
                  <Users className="w-4 h-4" />
                  {tr(
                    "ai.recordOfflineMeeting",
                    "Rapat Offline (Mic)",
                    "Offline Meeting (Mic)"
                  )}
                </button>
              </div>

              {!isDesktopApp && (
                <p className="mt-3 max-w-md text-[11px] leading-relaxed text-gray-500 dark:text-slate-400">
                  {tr(
                    "ai.desktopOnlyNote",
                    "Perekaman rapat online (mic + suara peserta) dan Dynamic Island hanya ada di aplikasi Windows. Di web, rekaman mikrofon dan unggah berkas tetap bisa dipakai.",
                    "Online-meeting capture (mic + system audio) and the Dynamic Island are available in the Windows app only. On the web you can still record from the microphone and upload files."
                  )}
                </p>
              )}

              {/* M-04 & M-08: Pre-Recording Project & MoM Style Selectors */}
              <div className="mt-5 w-full max-w-lg rounded-2xl border border-gray-200 dark:border-slate-700/80 bg-gray-50/80 dark:bg-slate-800/60 p-3.5 text-left space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label
                      htmlFor="welcome-meeting-project"
                      className="flex items-center gap-1 text-[11px] font-bold text-gray-600 dark:text-slate-300 mb-1"
                    >
                      <FolderKanban className="w-3.5 h-3.5 text-blue-500 dark:text-blue-400" />
                      {tr("ai.targetProject", "Target Proyek (Opsional)", "Target Project (Optional)")}
                    </label>
                    <select
                      id="welcome-meeting-project"
                      value={selectedMeetingProjectId}
                      onChange={(e) => setSelectedMeetingProjectId(e.target.value)}
                      className="w-full rounded-xl bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 px-2.5 py-2 text-xs text-gray-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    >
                      <option value="">
                        {tr("ai.personalProjectOpt", "— Pribadi (Tanpa Proyek) —", "— Personal (No Project) —")}
                      </option>
                      {projects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="welcome-mom-style"
                      className="flex items-center gap-1 text-[11px] font-bold text-gray-600 dark:text-slate-300 mb-1"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-violet-500 dark:text-violet-400" />
                      {tr("ai.momStyleLabel", "Gaya Ringkasan (MoM)", "Summary Style (MoM)")}
                    </label>
                    <select
                      id="welcome-mom-style"
                      value={selectedMomStyle}
                      onChange={(e) => setSelectedMomStyle(e.target.value as MomStyle)}
                      className="w-full rounded-xl bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 px-2.5 py-2 text-xs text-gray-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    >
                      {MOM_STYLE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {lang === "en" ? opt.labelEn : opt.labelId}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* M-05: Drag-and-Drop Audio/Video Upload Dropzone */}
                <div
                  role="button"
                  tabIndex={0}
                  aria-label={tr(
                    "ai.uploadAudioAria",
                    "Unggah atau seret berkas audio atau video rapat",
                    "Upload or drag and drop meeting audio or video file"
                  )}
                  onClick={() => {
                    if (!uploadAudioStatus) audioUploadInputRef.current?.click();
                  }}
                  onKeyDown={(e) => {
                    if ((e.key === "Enter" || e.key === " ") && !uploadAudioStatus) {
                      e.preventDefault();
                      audioUploadInputRef.current?.click();
                    }
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setIsAudioDropActive(true);
                  }}
                  onDragLeave={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setIsAudioDropActive(false);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setIsAudioDropActive(false);
                    const file = e.dataTransfer?.files?.[0];
                    if (file) void handleUploadAudioFile(file);
                  }}
                  className={`rounded-xl border-2 border-dashed p-3.5 text-center transition-colors cursor-pointer ${
                    isAudioDropActive
                      ? "border-blue-500 bg-blue-50/80 dark:bg-blue-950/40"
                      : "border-gray-300 dark:border-slate-700 bg-white/70 dark:bg-slate-900/60 hover:border-blue-400 dark:hover:border-blue-500"
                  }`}
                >
                  <div className="flex flex-col items-center gap-1.5">
                    {uploadAudioStatus ? (
                      <>
                        <Loader2 className="w-5 h-5 animate-spin text-blue-600 dark:text-blue-400" />
                        <p className="text-xs font-bold text-gray-800 dark:text-slate-100 truncate max-w-full">
                          {uploadAudioStatus.stage === "uploading"
                            ? tr("ai.uploadingAudio", "Mengunggah", "Uploading")
                            : tr("ai.transcribingAudio", "Mentranskrip & meringkas", "Transcribing & summarizing")}{" "}
                          {uploadAudioStatus.fileName}…
                        </p>
                        <div className="w-full max-w-xs h-1.5 rounded-full bg-gray-200 dark:bg-slate-700 overflow-hidden">
                          <div
                            className="h-full bg-blue-600 dark:bg-blue-400 transition-all duration-300"
                            style={{ width: `${uploadAudioStatus.progress}%` }}
                          />
                        </div>
                      </>
                    ) : (
                      <>
                        <UploadCloud className="w-5 h-5 text-blue-600 dark:text-blue-400" />
                        <p className="text-xs font-bold text-gray-700 dark:text-slate-200">
                          {tr(
                            "ai.dropAudioPrompt",
                            "Seret & lepas rekaman rapat atau klik untuk unggah",
                            "Drag & drop a meeting recording or click to upload"
                          )}
                        </p>
                        <p className="text-[11px] text-gray-500 dark:text-slate-400">
                          .mp3, .wav, .m4a, .mp4, .webm, .ogg (maks 100 MB)
                        </p>
                      </>
                    )}
                  </div>
                </div>

                {uploadAudioError && (
                  <div className="flex items-center gap-2 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/70 px-3 py-2 text-xs text-red-700 dark:text-red-300">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span className="flex-1">{uploadAudioError}</span>
                    <button
                      type="button"
                      onClick={() => setUploadAudioError(null)}
                      aria-label={tr("common.close", "Tutup", "Close")}
                      className="p-0.5 rounded hover:bg-red-100 dark:hover:bg-red-900/50"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                {lastUploadedMeeting && lastUploadedMeeting.meetingId && (
                  <div className="flex items-center justify-between gap-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/70 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-200">
                    <span className="truncate font-semibold">{lastUploadedMeeting.title}</span>
                    <Link
                      href={`/dashboard/notes?meetingId=${encodeURIComponent(lastUploadedMeeting.meetingId)}`}
                      className="inline-flex items-center gap-1 font-bold text-emerald-700 dark:text-emerald-300 hover:underline shrink-0"
                    >
                      {tr("ai.openSavedNotulen", "Buka Notulen", "Open Notulen")}
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    </Link>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="max-w-4xl mx-auto w-full space-y-8 mt-10">
              {sessionChats.map((chat, idx) => (
                <div key={chat.id || idx} className="space-y-6">
                  {/* BUBBLE USER DENGAN TOMBOL EDIT */}
                  {chat.prompt && (() => {
                    const parsed = parsePromptAttachments(chat.prompt);
                    return (
                      <div className="flex gap-4 group">
                        <div className="shrink-0 w-8 h-8 rounded-full bg-blue-100 dark:bg-blue-950/70 flex items-center justify-center">
                          <User className="w-4 h-4 text-blue-700 dark:text-blue-300" />
                        </div>
                        <div className="flex-1 flex items-end gap-2">
                          <div className="min-w-0 max-w-full">
                            <p className="text-sm font-bold text-gray-800 dark:text-slate-100 mb-1">
                              {tr("ai.youLabel", "Anda", "You")}
                            </p>
                            <div className="text-gray-700 dark:text-slate-100 bg-gray-50 dark:bg-slate-800 border border-gray-200 dark:border-slate-700 p-4 rounded-2xl rounded-tl-none w-fit max-w-full space-y-2.5">
                              {parsed.attachments.length > 0 && (
                                <div className="flex flex-wrap gap-2">
                                  {parsed.attachments.map((att, attIdx) => (
                                    <span
                                      key={`${att.name}-${attIdx}`}
                                      className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 text-xs font-semibold text-gray-700 dark:text-slate-200 shadow-2xs max-w-[240px]"
                                    >
                                      <AttachmentBadge kind={att.kind} name={att.name} />
                                      <span className="truncate">{att.name}</span>
                                    </span>
                                  ))}
                                </div>
                              )}
                              {parsed.text && (
                                <p className="whitespace-pre-wrap text-sm leading-relaxed">
                                  {parsed.text}
                                </p>
                              )}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => setInputText(parsed.text)}
                            className="opacity-0 group-hover:opacity-100 p-2 text-gray-400 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 rounded-full shadow-sm transition-all duration-200 shrink-0"
                            title={tr("ai.editPrompt", "Edit Pesan", "Edit Message")}
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })()}

                  {/* BUBBLE AI DENGAN TOMBOL REGENERATE */}
                  {chat.triageData && (
                    <div className="flex gap-4 group">
                      <div className="shrink-0 w-8 h-8 rounded-full bg-gray-900 dark:bg-slate-800 border border-transparent dark:border-slate-700 flex items-center justify-center">
                        <Image
                          src="/logo_Lockin.png"
                          alt="AI"
                          width={16}
                          height={16}
                          className="invert"
                        />
                      </div>
                      <div className="flex-1 flex items-start gap-2">
                        <div className="w-full">
                          <p className="text-sm font-bold text-gray-800 dark:text-slate-100 mb-1">
                            LockIn AI
                          </p>
                          <TriageCard
                            data={chat.triageData}
                            projects={projects}
                            tr={tr}
                            onToast={setToast}
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            const prevPrompt =
                              chat.prompt || (idx > 0 ? sessionChats[idx - 1]?.prompt : "");
                            if (prevPrompt) void processMessage(prevPrompt, true);
                          }}
                          className="opacity-0 group-hover:opacity-100 mt-6 p-2 text-gray-400 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 rounded-full shadow-sm transition-all duration-200 shrink-0"
                          title={tr("ai.regenerate", "Generate Ulang", "Regenerate")}
                        >
                          <RotateCw className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  )}

                  {/* MEETING AUTO-SUMMARY CARD */}
                  {chat.meetingData && (
                    <div className="flex gap-4">
                      <div className="shrink-0 w-8 h-8 rounded-full bg-blue-600 dark:bg-blue-700 flex items-center justify-center text-white">
                        <Headphones className="w-4 h-4" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-bold text-gray-800 dark:text-slate-100 mb-1">
                          {tr("ai.meetingBotLabel", "LockIn Meeting AI", "LockIn Meeting AI")}
                        </p>
                        <MeetingSummaryCard
                          data={chat.meetingData}
                          lang={lang}
                          tr={tr}
                          onRecordUpdated={(updated) => {
                            setSessionChats((prev) =>
                              prev.map((entry) =>
                                entry.id === chat.id && entry.meetingData
                                  ? {
                                      ...entry,
                                      meetingData: {
                                        ...entry.meetingData,
                                        ...updated,
                                        noteId: updated.noteId ?? entry.meetingData.noteId,
                                        meetingId: updated.id || entry.meetingData.meetingId,
                                      },
                                    }
                                  : entry
                              )
                            );
                          }}
                        />
                      </div>
                    </div>
                  )}
                </div>
              ))}

              {isProcessing && (
                <div className="flex gap-4">
                  <div className="shrink-0 w-8 h-8 rounded-full bg-gray-900 dark:bg-slate-800 flex items-center justify-center">
                    <Image
                      src="/logo_Lockin.png"
                      alt="AI"
                      width={16}
                      height={16}
                      className="invert"
                    />
                  </div>
                  <div className="flex items-center gap-2 text-gray-500 dark:text-slate-300 bg-gray-50 dark:bg-slate-800 p-4 rounded-2xl rounded-tl-none border border-gray-100 dark:border-slate-700 w-fit text-sm">
                    <Loader2 className="w-4 h-4 animate-spin text-blue-500" />
                    {tr("ai.processing", "Memproses...", "Processing...")}
                  </div>
                </div>
              )}

              {isSavingMeeting && (
                <div className="flex gap-4">
                  <div className="shrink-0 w-8 h-8 rounded-full bg-blue-600 flex items-center justify-center text-white">
                    <Headphones className="w-4 h-4" />
                  </div>
                  <div className="flex items-center gap-2.5 text-gray-600 dark:text-slate-200 bg-blue-50/60 dark:bg-blue-950/40 p-4 rounded-2xl rounded-tl-none border border-blue-200 dark:border-blue-800/70 w-fit text-sm font-medium">
                    <Loader2 className="w-4 h-4 animate-spin text-blue-600 dark:text-blue-400" />
                    {tr(
                      "ai.processingMeeting",
                      "Menyimpan ke Notes & mendeteksi tugas/jadwal…",
                      "Saving to Notes & detecting tasks/schedules…"
                    )}
                  </div>
                </div>
              )}

              {uploadAudioStatus && (
                <div className="flex gap-4">
                  <div className="shrink-0 w-8 h-8 rounded-full bg-indigo-600 flex items-center justify-center text-white">
                    <UploadCloud className="w-4 h-4" />
                  </div>
                  <div className="flex flex-col gap-2 text-gray-700 dark:text-slate-200 bg-indigo-50/60 dark:bg-indigo-950/40 p-4 rounded-2xl rounded-tl-none border border-indigo-200 dark:border-indigo-800/70 w-full max-w-md text-sm font-medium">
                    <div className="flex items-center gap-2">
                      <Loader2 className="w-4 h-4 animate-spin text-indigo-600 dark:text-indigo-400 shrink-0" />
                      <span className="truncate">
                        {uploadAudioStatus.stage === "uploading"
                          ? tr("ai.uploadingAudio", "Mengunggah", "Uploading")
                          : tr("ai.transcribingAudio", "Mentranskrip & meringkas", "Transcribing & summarizing")}{" "}
                        {uploadAudioStatus.fileName}…
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-indigo-100 dark:bg-slate-800 overflow-hidden">
                      <div
                        className="h-full bg-indigo-600 dark:bg-indigo-400 transition-all duration-300"
                        style={{ width: `${uploadAudioStatus.progress}%` }}
                      />
                    </div>
                  </div>
                </div>
              )}

              {isLoadingDeepLink && (
                <div className="flex gap-4">
                  <div className="shrink-0 w-8 h-8 rounded-full bg-blue-600 flex items-center justify-center text-white">
                    <Headphones className="w-4 h-4" />
                  </div>
                  <div className="flex items-center gap-2.5 text-gray-600 dark:text-slate-200 bg-blue-50/60 dark:bg-blue-950/40 p-4 rounded-2xl rounded-tl-none border border-blue-200 dark:border-blue-800/70 w-fit text-sm font-medium">
                    <Loader2 className="w-4 h-4 animate-spin text-blue-600 dark:text-blue-400" />
                    {tr(
                      "notulen.loading",
                      "Memuat rekaman notulen...",
                      "Loading meeting recording..."
                    )}
                  </div>
                </div>
              )}

              <div ref={messagesEndRef} />
            </div>
          )}
        </div>

        {/* INPUT AREA + LIVE TRANSCRIPT PILL/DRAWER */}
        <div className="px-6 pb-5 pt-6 bg-gradient-to-t from-white via-white to-transparent dark:from-slate-900 dark:via-slate-900 dark:to-transparent absolute bottom-0 left-0 w-full">
          <div className="max-w-3xl mx-auto space-y-2.5">
            {/* M-07: Collapsible Live Q&A ("Tanya AI Tengah Rapat" / Cheat Mode) Drawer */}
            {isLiveQaOpen && showTranscriptBar && (
              <div
                role="region"
                aria-label={tr("ai.liveQaTitle", "Tanya AI Tengah Rapat", "Ask AI Live During Meeting")}
                className="rounded-2xl border border-indigo-200 dark:border-indigo-800/80 bg-white/95 dark:bg-slate-900/95 backdrop-blur p-3.5 shadow-lg space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="inline-flex items-center justify-center w-6 h-6 rounded-lg bg-indigo-100 dark:bg-indigo-950/70 text-indigo-600 dark:text-indigo-300 shrink-0">
                      <HelpCircle className="w-3.5 h-3.5" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-gray-800 dark:text-slate-100 truncate">
                        {tr("ai.liveQaTitle", "Tanya AI Tengah Rapat", "Live Meeting Q&A Copilot")}
                      </p>
                      <p className="text-[10px] text-gray-500 dark:text-slate-400 truncate">
                        {tr(
                          "ai.liveQaSub",
                          "Jawab instan dari transkrip aktif & catatan proyek tanpa menghentikan rekaman",
                          "Instant answers from live transcript & project notes without stopping recording"
                        )}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsLiveQaOpen(false)}
                    aria-label={tr("ai.closeLiveQa", "Tutup panel Tanya AI", "Close Live Q&A panel")}
                    className="p-1 rounded-lg text-gray-400 dark:text-slate-400 hover:bg-gray-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* Quick suggestion chips */}
                <div className="flex flex-wrap gap-1.5">
                  {[
                    tr("ai.qaChip1", "Apa poin utama sejauh ini?", "What are the key points so far?"),
                    tr("ai.qaChip2", "Ada keputusan atau tugas?", "Any decisions or action items?"),
                    tr("ai.qaChip3", "Rangkum dalam 3 poin singkat", "Summarize in 3 short bullets"),
                  ].map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      disabled={liveQaLoading}
                      onClick={() => void handleAskLiveQa(chip)}
                      className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800/70 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      {chip}
                    </button>
                  ))}
                </div>

                {/* Q&A Answer History */}
                {liveQaHistory.length > 0 && (
                  <div className="max-h-48 overflow-y-auto space-y-2 pr-1 custom-scrollbar">
                    {liveQaHistory.map((item) => (
                      <div
                        key={item.id}
                        className={`rounded-xl border p-2.5 space-y-1.5 text-xs ${
                          item.isError
                            ? "bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800/70 text-red-700 dark:text-red-300"
                            : "bg-gray-50 dark:bg-slate-800/80 border-gray-200 dark:border-slate-700 text-gray-800 dark:text-slate-100"
                        }`}
                      >
                        <p className="font-bold text-indigo-700 dark:text-indigo-300">
                          Q: {item.question}
                        </p>
                        <p className="whitespace-pre-wrap leading-relaxed">{item.answer}</p>
                        {item.sources.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1 pt-1">
                            <span className="text-[10px] font-bold text-gray-400 dark:text-slate-500 uppercase">
                              {tr("ai.sourcesLabel", "Sumber:", "Sources:")}
                            </span>
                            {item.sources.map((src, sIdx) => (
                              <span
                                key={`${src.kind}-${src.id || sIdx}`}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 text-gray-600 dark:text-slate-300"
                              >
                                <span className="uppercase text-[9px] font-bold text-indigo-500 dark:text-indigo-400">
                                  {src.kind}
                                </span>
                                <span className="truncate max-w-[150px]">{src.title}</span>
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {/* Question Input */}
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={liveQaQuestion}
                    onChange={(e) => setLiveQaQuestion(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        void handleAskLiveQa();
                      }
                    }}
                    disabled={liveQaLoading}
                    placeholder={tr(
                      "ai.liveQaPlaceholder",
                      "Tanya sesuatu tentang rapat atau proyek ini...",
                      "Ask anything about this meeting or project..."
                    )}
                    className="flex-1 rounded-xl bg-gray-50 dark:bg-slate-800 border border-gray-200 dark:border-slate-700 px-3 py-2 text-xs text-gray-800 dark:text-slate-100 placeholder:text-gray-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                  <button
                    type="button"
                    disabled={liveQaLoading || liveQaQuestion.trim().length < 2}
                    onClick={() => void handleAskLiveQa()}
                    aria-label={tr("ai.sendLiveQa", "Kirim pertanyaan Live Q&A", "Send Live Q&A question")}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white disabled:opacity-50 transition-colors cursor-pointer"
                  >
                    {liveQaLoading ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Send className="w-3.5 h-3.5" />
                    )}
                    {tr("ai.askBtn", "Tanya", "Ask")}
                  </button>
                </div>
              </div>
            )}

            {showTranscriptBar && (
              <div className="rounded-2xl border border-gray-200 dark:border-slate-700 bg-gray-50/95 dark:bg-slate-800/95 backdrop-blur px-4 py-2.5 shadow-sm space-y-2.5">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0 flex-1">
                    {isFinalizingTranscript || isSavingMeeting ? (
                      <Loader2 className="w-4 h-4 animate-spin text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                    ) : isRecording ? (
                      <span className="w-2.5 h-2.5 rounded-full bg-red-500 animate-pulse shrink-0 mt-1" />
                    ) : (
                      <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 shrink-0 mt-1" />
                    )}

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold text-gray-600 dark:text-slate-300">
                        <span>{recordingModeLabel}</span>
                        {isRecording && liveSttBadge && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/70">
                            <Zap className="w-2.5 h-2.5" />
                            {liveSttBadge}
                          </span>
                        )}
                        {activeMeetingSourceName &&
                          (recordMode === "online" ||
                            lastRecordedMode === "online" ||
                            recordMode === "screen" ||
                            lastRecordedMode === "screen") && (
                            <span className="px-2 py-0.5 rounded-full bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 font-medium text-gray-500 dark:text-slate-400 max-w-[200px] truncate">
                              {activeMeetingSourceName}
                            </span>
                          )}
                        {isFinalizingTranscript && (
                          <span className="text-blue-600 dark:text-blue-400">
                            •{" "}
                            {tr(
                              "ai.finalizingAudio",
                              "Menyelesaikan segmen akhir…",
                              "Finalizing final audio…"
                            )}
                          </span>
                        )}
                        {isSavingMeeting && (
                          <span className="text-blue-600 dark:text-blue-400">
                            •{" "}
                            {tr(
                              "ai.processingMeeting",
                              "Menyimpan ke Notes & mendeteksi tugas/jadwal…",
                              "Saving to Notes & detecting tasks/schedules…"
                            )}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-gray-700 dark:text-slate-200 line-clamp-2 mt-0.5 leading-relaxed">
                        {liveTranscript ||
                          tr(
                            "ai.listeningPlaceholder",
                            "Mendengarkan suara rapat (transkrip muncul per segmen)…",
                            "Listening to speech (live transcript appears per segment)…"
                          )}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    {/* M-07: Live Q&A Toggle */}
                    <button
                      type="button"
                      onClick={() => setIsLiveQaOpen((v) => !v)}
                      aria-expanded={isLiveQaOpen}
                      className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                        isLiveQaOpen
                          ? "bg-indigo-600 text-white border-indigo-600"
                          : "bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800/70 hover:bg-indigo-100 dark:hover:bg-indigo-900/60"
                      }`}
                    >
                      <HelpCircle className="w-3.5 h-3.5" />
                      {tr("ai.liveQaBtn", "Tanya AI", "Ask AI")}
                    </button>

                    <button
                      type="button"
                      onClick={() => void simpanTranskrip()}
                      disabled={
                        isSavingMeeting ||
                        isFinalizingTranscript ||
                        (!isRecording && !hasPendingAudio && !(liveTranscript || inputText).trim())
                      }
                      title={tr("ai.saveTranscript", "Simpan ke Notes", "Save to Notes")}
                      className="px-3 py-1.5 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-700 disabled:bg-gray-300 dark:disabled:bg-slate-700 text-white disabled:text-gray-500 dark:disabled:text-slate-400 transition-colors cursor-pointer"
                    >
                      {tr("common.save", "Simpan", "Save")}
                    </button>

                    {isRecording ? (
                      <button
                        type="button"
                        onClick={() => void handleStopRecording()}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-bold bg-red-600 hover:bg-red-700 text-white transition-colors cursor-pointer"
                      >
                        <StopCircle className="w-3.5 h-3.5" />
                        {tr("ai.stopBtn", "Stop", "Stop")}
                      </button>
                    ) : (
                      !isFinalizingTranscript &&
                      !isSavingMeeting && (
                        <button
                          type="button"
                          onClick={() => {
                            meetingTranscriptRef.current = "";
                            segmentsMapRef.current.clear();
                            lastFullAudioBlobRef.current = null;
                            liveBookmarksRef.current = [];
                            setLiveBookmarks([]);
                            setHasPendingAudio(false);
                            setLiveTranscript("");
                            setLastRecordedMode(null);
                            setIsLiveQaOpen(false);
                          }}
                          aria-label={tr(
                            "ai.dismissTranscript",
                            "Tutup pratinjau transkrip",
                            "Dismiss transcript preview"
                          )}
                          className="p-1.5 rounded-lg text-gray-400 dark:text-slate-400 hover:text-gray-700 dark:hover:text-slate-200 hover:bg-gray-200/70 dark:hover:bg-slate-700 transition-colors cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      )
                    )}
                  </div>
                </div>

                {/* M-04 & M-08: Compact Project & MoM Style bar during recording/before save */}
                <div className="flex flex-wrap items-center gap-2 pt-1.5 border-t border-gray-200/70 dark:border-slate-700/70">
                  <select
                    aria-label={tr("ai.targetProject", "Target Proyek", "Target Project")}
                    value={selectedMeetingProjectId}
                    onChange={(e) => setSelectedMeetingProjectId(e.target.value)}
                    className="rounded-lg bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 px-2 py-1 text-[11px] font-medium text-gray-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="">
                      {tr("ai.personalProjectShort", "Proyek: Pribadi", "Project: Personal")}
                    </option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>

                  <select
                    aria-label={tr("ai.momStyleLabel", "Gaya Ringkasan (MoM)", "Summary Style (MoM)")}
                    value={selectedMomStyle}
                    onChange={(e) => setSelectedMomStyle(e.target.value as MomStyle)}
                    className="rounded-lg bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 px-2 py-1 text-[11px] font-medium text-gray-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    {MOM_STYLE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        MoM: {lang === "en" ? opt.labelEn : opt.labelId}
                      </option>
                    ))}
                  </select>

                  {/* M-06: Live Bookmark Tag Buttons while recording */}
                  {isRecording && (
                    <div className="flex flex-wrap items-center gap-1.5 flex-1 min-w-[220px]">
                      <input
                        type="text"
                        value={bookmarkNoteInput}
                        onChange={(e) => setBookmarkNoteInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            handleAddLiveBookmark("Important");
                          }
                        }}
                        placeholder={tr("ai.bookmarkNotePh", "Catatan momen (opsional)...", "Bookmark note (optional)...")}
                        className="flex-1 min-w-[120px] rounded-lg bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 px-2 py-1 text-[11px] text-gray-800 dark:text-slate-100 placeholder:text-gray-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                      />
                      {LIVE_BOOKMARK_TAGS.map((b) => (
                        <button
                          key={b.tag}
                          type="button"
                          onClick={() => handleAddLiveBookmark(b.tag)}
                          className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                            b.tag === "Decision"
                              ? "bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/70 hover:bg-emerald-100 dark:hover:bg-emerald-900/60"
                              : b.tag === "Action"
                              ? "bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800/70 hover:bg-blue-100 dark:hover:bg-blue-900/60"
                              : "bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800/70 hover:bg-amber-100 dark:hover:bg-amber-900/60"
                          }`}
                        >
                          <Bookmark className="w-3 h-3" />
                          {lang === "en" ? b.labelEn : b.labelId}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Live Bookmarks Preview Chips */}
                {liveBookmarks.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    {liveBookmarks.map((bm) => (
                      <span
                        key={bm.id}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 text-gray-700 dark:text-slate-200"
                      >
                        <span className="font-mono text-blue-600 dark:text-blue-400">
                          [{formatElapsedClock(bm.sec)}]
                        </span>
                        <span className="font-bold">{bm.tag}</span>
                        {bm.note && <span className="truncate max-w-[120px]">— {bm.note}</span>}
                        <button
                          type="button"
                          onClick={() => handleRemoveLiveBookmark(bm.id)}
                          aria-label={tr("ai.removeBookmark", "Hapus penanda", "Remove bookmark")}
                          className="ml-0.5 text-gray-400 hover:text-red-500 cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}

            {showAttachmentStrip && (
              <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-gray-200 dark:border-slate-700 bg-gray-50/95 dark:bg-slate-800/95 backdrop-blur px-3 py-2 shadow-sm">
                {attachments.map((att) => (
                  <div
                    key={att.id}
                    className="relative flex items-center gap-2 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-1.5 pr-7 shadow-2xs max-w-[230px]"
                  >
                    {att.kind === "image" && att.previewUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={att.previewUrl}
                        alt={att.name}
                        className="w-9 h-9 rounded-lg object-cover border border-gray-200 dark:border-slate-700 shrink-0"
                      />
                    ) : (
                      <AttachmentBadge kind={att.kind} name={att.name} />
                    )}
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-gray-800 dark:text-slate-100 truncate">
                        {att.name}
                      </p>
                      <p className="text-[10px] uppercase tracking-wider font-bold text-gray-400 dark:text-slate-400">
                        {att.kind}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => removeAttachment(att.id)}
                      aria-label={tr("ai.removeAttachment", "Hapus lampiran", "Remove attachment")}
                      className="absolute top-1.5 right-1.5 p-0.5 rounded-full text-gray-400 dark:text-slate-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/50 transition-colors cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
                {isUploadingFile && (
                  <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/50 text-xs font-semibold text-blue-700 dark:text-blue-300">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>{tr("ai.readingFileLabel", "Membaca berkas…", "Reading file…")}</span>
                  </div>
                )}
              </div>
            )}

            <div className="bg-gray-50 dark:bg-slate-800 border border-gray-300 dark:border-slate-700 rounded-3xl flex items-center px-4 py-3 shadow-sm focus-within:ring-2 focus-within:ring-blue-500 transition-all gap-2">
              <input
                ref={berkasRef}
                type="file"
                multiple
                accept=".pdf,.docx,.xlsx,.pptx,.txt,.md,.csv,.json,.log,image/*"
                className="hidden"
                onChange={(e) => {
                  void handleAttachFiles(e.target.files);
                  e.target.value = "";
                }}
              />
              <input
                ref={imageInputRef}
                type="file"
                multiple
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  void handleAttachFiles(e.target.files);
                  e.target.value = "";
                }}
              />
              <input
                ref={audioUploadInputRef}
                type="file"
                accept={AUDIO_VIDEO_ACCEPT}
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleUploadAudioFile(file);
                  e.target.value = "";
                }}
              />

              {/* Satu tombol menu: rekam layar, rapat online, unggah rekaman, lampirkan berkas */}
              <div className="relative" ref={menuAksesRef}>
                <button
                  type="button"
                  onClick={() => setMenuAkses((v) => !v)}
                  disabled={isProcessing}
                  title={tr("ai.quickAccess", "Akses cepat", "Quick actions")}
                  aria-label={tr("ai.quickAccess", "Akses cepat", "Quick actions")}
                  aria-expanded={menuAkses}
                  className="p-2.5 rounded-full bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 text-gray-500 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400 transition-colors"
                >
                  <Plus className="w-5 h-5" />
                </button>
                {menuAkses && (
                  <div className="absolute bottom-13 left-0 z-30 w-64 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl p-1.5 space-y-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        setMenuAkses(false);
                        berkasRef.current?.click();
                      }}
                      className="w-full text-left px-3 py-2.5 rounded-lg text-xs font-medium text-gray-700 dark:text-slate-200 hover:bg-gray-50 dark:hover:bg-slate-800 flex items-center gap-2.5 transition-colors"
                    >
                      <Paperclip className="w-4 h-4 text-gray-500 dark:text-slate-400" />
                      {tr("ai.attachFile", "Lampirkan berkas / gambar", "Attach file / image")}
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(uploadAudioStatus)}
                      onClick={() => {
                        setMenuAkses(false);
                        setUploadAudioError(null);
                        setIsUploadModalOpen(true);
                      }}
                      className="w-full text-left px-3 py-2.5 rounded-lg text-xs font-medium text-gray-700 dark:text-slate-200 hover:bg-gray-50 dark:hover:bg-slate-800 flex items-center gap-2.5 transition-colors disabled:opacity-50"
                    >
                      <UploadCloud className="w-4 h-4 text-violet-600 dark:text-violet-400" />
                      {tr(
                        "ai.uploadAudioMenu",
                        "Unggah Rekaman Audio/Video",
                        "Upload Audio/Video Recording"
                      )}
                    </button>
                    <button
                      type="button"
                      disabled={isRecording || isFinalizingTranscript || isSavingMeeting}
                      onClick={() => {
                        setMenuAkses(false);
                        setPendingPickerMode("screen");
                        setIsSourcePickerOpen(true);
                      }}
                      className="w-full text-left px-3 py-2.5 rounded-lg text-xs font-medium text-gray-700 dark:text-slate-200 hover:bg-gray-50 dark:hover:bg-slate-800 flex items-center gap-2.5 transition-colors disabled:opacity-50"
                    >
                      <MonitorUp className="w-4 h-4 text-indigo-500 dark:text-indigo-400" />
                      {tr("ai.recordScreen", "Audio Layar", "Screen Audio")}
                    </button>
                    <button
                      type="button"
                      disabled={isRecording || isFinalizingTranscript || isSavingMeeting}
                      onClick={() => {
                        setMenuAkses(false);
                        setPendingPickerMode("online");
                        setIsSourcePickerOpen(true);
                      }}
                      className="w-full text-left px-3 py-2.5 rounded-lg text-xs font-medium text-gray-700 dark:text-slate-200 hover:bg-gray-50 dark:hover:bg-slate-800 flex items-center gap-2.5 transition-colors disabled:opacity-50"
                    >
                      <Headphones className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                      {tr(
                        "ai.recordOnline",
                        "Rapat Online (Mic + Peserta)",
                        "Online Meeting (Mic + Participants)"
                      )}
                    </button>
                    <button
                      type="button"
                      disabled={isRecording || isFinalizingTranscript || isSavingMeeting}
                      onClick={() => {
                        setMenuAkses(false);
                        void handleStartRecording("offline_meeting");
                      }}
                      className="w-full text-left px-3 py-2.5 rounded-lg text-xs font-medium text-gray-700 dark:text-slate-200 hover:bg-gray-50 dark:hover:bg-slate-800 flex items-center gap-2.5 transition-colors disabled:opacity-50"
                    >
                      <Users className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                      {tr(
                        "ai.recordOfflineMeeting",
                        "Rapat Offline (Mic)",
                        "Offline Meeting (Mic)"
                      )}
                    </button>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => imageInputRef.current?.click()}
                disabled={isProcessing || isUploadingFile}
                title={tr("ai.uploadImage", "Unggah Gambar", "Upload Image")}
                aria-label={tr("ai.uploadImage", "Unggah Gambar", "Upload Image")}
                className="p-2.5 rounded-full bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 text-gray-500 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400 transition-colors disabled:opacity-50"
              >
                <ImagePlus className="w-5 h-5" />
              </button>

              <button
                type="button"
                onClick={() =>
                  isRecording ? void handleStopRecording() : void handleStartRecording("mic")
                }
                disabled={isProcessing || isFinalizingTranscript || isSavingMeeting}
                title={
                  isRecording
                    ? tr("ai.stopRecord", "Hentikan Rekaman", "Stop Recording")
                    : tr("ai.recordMic", "Rekam Mic", "Record Mic")
                }
                aria-label={
                  isRecording
                    ? tr("ai.stopRecord", "Hentikan Rekaman", "Stop Recording")
                    : tr("ai.recordMic", "Rekam Mic", "Record Mic")
                }
                className={`p-2.5 rounded-full transition-colors ${
                  isRecording
                    ? "bg-red-100 dark:bg-red-950/70 text-red-600 dark:text-red-400 ring-2 ring-red-400 dark:ring-red-600"
                    : "bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 text-gray-500 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400"
                }`}
              >
                {isRecording ? <StopCircle className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
              </button>

              <input
                type="text"
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void processMessage(inputText);
                  }
                }}
                placeholder={tr(
                  "ai.inputPlaceholder",
                  "Ketik pesan, catatan rapat, atau perintah jadwal...",
                  "Type a message, meeting note, or schedule command..."
                )}
                className="flex-1 bg-transparent outline-none text-gray-800 dark:text-slate-100 placeholder-gray-400 dark:placeholder-slate-500 px-2"
                disabled={isProcessing}
              />
              <button
                type="button"
                onClick={() => void processMessage(inputText)}
                disabled={
                  isProcessing ||
                  isUploadingFile ||
                  (!inputText.trim() && attachments.length === 0)
                }
                aria-label={tr("ai.send", "Kirim", "Send")}
                className={`p-2.5 rounded-full transition-colors ${
                  isProcessing ||
                  isUploadingFile ||
                  (!inputText.trim() && attachments.length === 0)
                    ? "bg-gray-300 dark:bg-slate-700 text-gray-500 dark:text-slate-400"
                    : "bg-gray-900 dark:bg-blue-600 text-white hover:bg-blue-600 dark:hover:bg-blue-500"
                }`}
              >
                <Send className="w-5 h-5 ml-0.5" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* M-05: Audio/Video Meeting Upload Modal */}
      {isUploadModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={tr(
            "ai.uploadAudioModalTitle",
            "Unggah Rekaman Audio atau Video Rapat",
            "Upload Meeting Audio or Video Recording"
          )}
          onClick={() => {
            if (!uploadAudioStatus) setIsUploadModalOpen(false);
          }}
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 shadow-2xl p-5 space-y-4"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="p-2 rounded-xl bg-violet-100 dark:bg-violet-950/60 text-violet-600 dark:text-violet-300">
                  <UploadCloud className="w-4 h-4" />
                </span>
                <div>
                  <h3 className="text-sm font-bold text-gray-900 dark:text-slate-100">
                    {tr("ai.uploadAudioModalTitle", "Unggah Rekaman Rapat", "Upload Meeting Recording")}
                  </h3>
                  <p className="text-[11px] text-gray-500 dark:text-slate-400">
                    {tr(
                      "ai.uploadAudioModalSub",
                      "Otomatis ditranskrip, diringkas, dan dideteksi tugas serta jadwalnya.",
                      "Automatically transcribed, summarized, with tasks & schedules extracted."
                    )}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={Boolean(uploadAudioStatus)}
                onClick={() => setIsUploadModalOpen(false)}
                aria-label={tr("common.close", "Tutup", "Close")}
                className="p-1.5 rounded-lg text-gray-400 dark:text-slate-400 hover:bg-gray-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label
                  htmlFor="modal-meeting-project"
                  className="block text-[11px] font-bold text-gray-600 dark:text-slate-300 mb-1"
                >
                  {tr("ai.targetProject", "Target Proyek (Opsional)", "Target Project (Optional)")}
                </label>
                <select
                  id="modal-meeting-project"
                  value={selectedMeetingProjectId}
                  onChange={(e) => setSelectedMeetingProjectId(e.target.value)}
                  disabled={Boolean(uploadAudioStatus)}
                  className="w-full rounded-xl bg-gray-50 dark:bg-slate-800 border border-gray-200 dark:border-slate-700 px-2.5 py-2 text-xs text-gray-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-violet-500"
                >
                  <option value="">
                    {tr("ai.personalProjectOpt", "— Pribadi (Tanpa Proyek) —", "— Personal (No Project) —")}
                  </option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label
                  htmlFor="modal-mom-style"
                  className="block text-[11px] font-bold text-gray-600 dark:text-slate-300 mb-1"
                >
                  {tr("ai.momStyleLabel", "Gaya Ringkasan (MoM)", "Summary Style (MoM)")}
                </label>
                <select
                  id="modal-mom-style"
                  value={selectedMomStyle}
                  onChange={(e) => setSelectedMomStyle(e.target.value as MomStyle)}
                  disabled={Boolean(uploadAudioStatus)}
                  className="w-full rounded-xl bg-gray-50 dark:bg-slate-800 border border-gray-200 dark:border-slate-700 px-2.5 py-2 text-xs text-gray-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-violet-500"
                >
                  {MOM_STYLE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {lang === "en" ? opt.labelEn : opt.labelId}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div
              role="button"
              tabIndex={0}
              aria-label={tr("ai.pickAudioFile", "Pilih berkas audio atau video", "Choose audio or video file")}
              onClick={() => {
                if (!uploadAudioStatus) audioUploadInputRef.current?.click();
              }}
              onKeyDown={(e) => {
                if ((e.key === "Enter" || e.key === " ") && !uploadAudioStatus) {
                  e.preventDefault();
                  audioUploadInputRef.current?.click();
                }
              }}
              onDragOver={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setIsAudioDropActive(true);
              }}
              onDragLeave={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setIsAudioDropActive(false);
              }}
              onDrop={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setIsAudioDropActive(false);
                const file = e.dataTransfer?.files?.[0];
                if (file) void handleUploadAudioFile(file);
              }}
              className={`rounded-2xl border-2 border-dashed p-6 text-center transition-colors cursor-pointer ${
                isAudioDropActive
                  ? "border-violet-500 bg-violet-50/80 dark:bg-violet-950/40"
                  : "border-gray-300 dark:border-slate-700 bg-gray-50/80 dark:bg-slate-800/60 hover:border-violet-400 dark:hover:border-violet-500"
              }`}
            >
              {uploadAudioStatus ? (
                <div className="space-y-2">
                  <Loader2 className="w-7 h-7 animate-spin text-violet-600 dark:text-violet-400 mx-auto" />
                  <p className="text-xs font-bold text-gray-800 dark:text-slate-100">
                    {uploadAudioStatus.stage === "uploading"
                      ? tr("ai.uploadingAudio", "Mengunggah", "Uploading")
                      : tr("ai.transcribingAudio", "Mentranskrip & meringkas", "Transcribing & summarizing")}{" "}
                    {uploadAudioStatus.fileName}…
                  </p>
                  <div className="w-full max-w-xs mx-auto h-2 rounded-full bg-gray-200 dark:bg-slate-700 overflow-hidden">
                    <div
                      className="h-full bg-violet-600 dark:bg-violet-400 transition-all duration-300"
                      style={{ width: `${uploadAudioStatus.progress}%` }}
                    />
                  </div>
                </div>
              ) : (
                <div className="space-y-1.5">
                  <UploadCloud className="w-7 h-7 text-violet-600 dark:text-violet-400 mx-auto" />
                  <p className="text-xs font-bold text-gray-800 dark:text-slate-100">
                    {tr(
                      "ai.dropAudioPrompt",
                      "Seret & lepas rekaman rapat atau klik untuk unggah",
                      "Drag & drop a meeting recording or click to upload"
                    )}
                  </p>
                  <p className="text-[11px] text-gray-500 dark:text-slate-400">
                    .mp3, .wav, .m4a, .mp4, .webm, .ogg (maks 100 MB)
                  </p>
                </div>
              )}
            </div>

            {uploadAudioError && (
              <div className="flex items-center gap-2 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/70 px-3 py-2 text-xs text-red-700 dark:text-red-300">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{uploadAudioError}</span>
              </div>
            )}

            {lastUploadedMeeting && lastUploadedMeeting.meetingId && (
              <div className="flex items-center justify-between gap-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/70 px-3 py-2.5 text-xs text-emerald-800 dark:text-emerald-200">
                <span className="truncate font-semibold">{lastUploadedMeeting.title}</span>
                <Link
                  href={`/dashboard/notes?meetingId=${encodeURIComponent(lastUploadedMeeting.meetingId)}`}
                  onClick={() => setIsUploadModalOpen(false)}
                  className="inline-flex items-center gap-1 font-bold text-emerald-700 dark:text-emerald-300 hover:underline shrink-0"
                >
                  {tr("ai.openSavedNotulen", "Buka Notulen", "Open Notulen")}
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </Link>
              </div>
            )}
          </div>
        </div>
      )}

      <MeetingSourcePicker
        open={isSourcePickerOpen}
        onClose={() => setIsSourcePickerOpen(false)}
        onSelect={handleSourceSelected}
      />

      <Toast state={toast} onClose={() => setToast(null)} />
    </div>
  );
}
