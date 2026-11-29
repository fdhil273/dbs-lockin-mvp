import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Script from "next/script";
import type { ReactNode } from "react";
import {
  Calendar,
  Clock,
  FileText,
  Folder,
  Globe,
  Headphones,
  MessageSquareText,
  Printer,
  Sparkles,
  Users,
} from "lucide-react";
import {
  computeSpeakerOccupancy,
  parseHighlights,
  parseSpeakerLabels,
  type MeetingHighlight,
  type NotulenSegment,
  type SpeakerOccupancy,
} from "@/lib/meeting-store";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

const SPEAKER_PALETTE = [
  {
    badge:
      "bg-blue-100 text-blue-800 border-blue-200 dark:bg-blue-950/70 dark:text-blue-200 dark:border-blue-800/70",
    bar: "bg-blue-600 dark:bg-blue-500",
  },
  {
    badge:
      "bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/70 dark:text-emerald-200 dark:border-emerald-800/70",
    bar: "bg-emerald-600 dark:bg-emerald-500",
  },
  {
    badge:
      "bg-violet-100 text-violet-800 border-violet-200 dark:bg-violet-950/70 dark:text-violet-200 dark:border-violet-800/70",
    bar: "bg-violet-600 dark:bg-violet-500",
  },
  {
    badge:
      "bg-amber-100 text-amber-900 border-amber-200 dark:bg-amber-950/70 dark:text-amber-200 dark:border-amber-800/70",
    bar: "bg-amber-500 dark:bg-amber-400",
  },
  {
    badge:
      "bg-rose-100 text-rose-800 border-rose-200 dark:bg-rose-950/70 dark:text-rose-200 dark:border-rose-800/70",
    bar: "bg-rose-600 dark:bg-rose-500",
  },
] as const;

const MOM_STYLE_LABELS: Record<string, string> = {
  formal: "Formal MoM",
  executive: "Executive Brief",
  standup: "Daily Standup",
  lecture: "Lecture Notes",
  brief: "Quick Brief",
};

function isValidShareToken(token: string): boolean {
  return token.length >= 8 && token.length <= 128 && /^[a-zA-Z0-9_-]+$/.test(token);
}

function safeJsonParse(raw: string | null | undefined): unknown {
  if (!raw || typeof raw !== "string") return null;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

function parseSegmentsSafely(rawJson: string | null | undefined): NotulenSegment[] {
  const parsed = safeJsonParse(rawJson);
  if (!Array.isArray(parsed)) return [];
  const out: NotulenSegment[] = [];
  for (let i = 0; i < parsed.length; i++) {
    const item = parsed[i];
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const text = typeof obj.text === "string" ? obj.text.trim() : "";
    if (!text) continue;
    const start =
      typeof obj.start === "number" && Number.isFinite(obj.start) && obj.start >= 0
        ? obj.start
        : 0;
    const end =
      typeof obj.end === "number" && Number.isFinite(obj.end) && obj.end >= start
        ? obj.end
        : start;
    const speaker =
      typeof obj.speaker === "number" && Number.isFinite(obj.speaker) ? obj.speaker : null;

    out.push({
      id: typeof obj.id === "number" && Number.isFinite(obj.id) ? obj.id : i,
      speaker,
      start,
      end,
      text,
      words: [],
    });
  }
  return out;
}

function parseOccupancySafely(
  rawJson: string | null | undefined,
  segments: NotulenSegment[],
  speakerLabels?: Record<string, string>,
): SpeakerOccupancy[] {
  const parsed = safeJsonParse(rawJson);
  if (Array.isArray(parsed) && parsed.length > 0) {
    const items: SpeakerOccupancy[] = [];
    for (const entry of parsed) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
      const obj = entry as Record<string, unknown>;
      if (
        typeof obj.speaker !== "string" ||
        typeof obj.seconds !== "number" ||
        !Number.isFinite(obj.seconds) ||
        typeof obj.words !== "number" ||
        !Number.isFinite(obj.words) ||
        typeof obj.percent !== "number" ||
        !Number.isFinite(obj.percent)
      ) {
        continue;
      }
      const fallbackLabel =
        typeof obj.label === "string" && obj.label.trim()
          ? obj.label.trim()
          : resolveSpeakerName(obj.speaker, speakerLabels);
      const customLabel = speakerLabels?.[obj.speaker];
      items.push({
        speaker: obj.speaker,
        label: customLabel || fallbackLabel,
        seconds: Math.max(0, obj.seconds),
        words: Math.max(0, Math.round(obj.words)),
        percent: Math.min(100, Math.max(0, obj.percent)),
      });
    }
    if (items.length > 0) return items;
  }
  return computeSpeakerOccupancy(segments, speakerLabels);
}

function resolveSpeakerName(
  speakerKey: number | string | null | undefined,
  speakerLabels?: Record<string, string>,
): string {
  if (speakerKey === null || speakerKey === undefined || speakerKey === "unknown") {
    return speakerLabels?.unknown || "Speaker";
  }
  const key = String(speakerKey);
  if (speakerLabels && speakerLabels[key]) {
    return speakerLabels[key];
  }
  const num = Number(key);
  if (Number.isInteger(num) && num >= 0) {
    return `Speaker ${num + 1}`;
  }
  return key;
}

function speakerStyleIndex(speakerKey: number | string | null | undefined): number {
  if (speakerKey === null || speakerKey === undefined) return 0;
  const num = Number(speakerKey);
  if (Number.isInteger(num) && num >= 0) {
    return num % SPEAKER_PALETTE.length;
  }
  let hash = 0;
  const str = String(speakerKey);
  for (let i = 0; i < str.length; i++) {
    hash = (hash * 31 + str.charCodeAt(i)) >>> 0;
  }
  return hash % SPEAKER_PALETTE.length;
}

function formatDuration(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}h ${String(mins).padStart(2, "0")}m`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function formatClock(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function formatJakartaDate(date: Date): string {
  return date.toLocaleString("en-US", {
    timeZone: "Asia/Jakarta",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function renderInlineMarkdown(text: string, keyPrefix: string): ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    const key = `${keyPrefix}-${idx}`;
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={key} className="font-bold text-galaxy dark:text-white">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
      return (
        <em key={key} className="italic">
          {part.slice(1, -1)}
        </em>
      );
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code
          key={key}
          className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[0.85em] text-planetary dark:bg-slate-800 dark:text-blue-300"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <span key={key}>{part}</span>;
  });
}

function renderSafeMarkdown(rawMarkdown: string): ReactNode[] {
  const cleaned = rawMarkdown
    .replace(/<!--\s*lockin-meeting:[a-zA-Z0-9_-]+\s*-->/g, "")
    .trim();
  if (!cleaned) return [];

  const lines = cleaned.split(/\r?\n/);
  const nodes: ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const rawLine = lines[i];
    const line = rawLine.trim();

    if (!line) {
      i += 1;
      continue;
    }

    // Fenced code blocks
    if (line.startsWith("```")) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i += 1;
      }
      i += 1;
      nodes.push(
        <pre
          key={`code-${i}`}
          className="my-3 overflow-x-auto rounded-xl border border-slate-200 bg-slate-50 p-3 font-mono text-xs leading-relaxed text-slate-800 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200"
        >
          <code>{codeLines.join("\n")}</code>
        </pre>,
      );
      continue;
    }

    if (/^---+$/.test(line) || /^\*\*\*+$/.test(line)) {
      nodes.push(
        <hr key={`hr-${i}`} className="my-4 border-slate-200 dark:border-slate-800" />,
      );
      i += 1;
      continue;
    }

    if (line.startsWith("#### ")) {
      nodes.push(
        <h4
          key={`h4-${i}`}
          className="mt-4 mb-1.5 text-sm font-bold text-galaxy dark:text-slate-100"
        >
          {renderInlineMarkdown(line.slice(5), `h4-${i}`)}
        </h4>,
      );
      i += 1;
      continue;
    }

    if (line.startsWith("### ")) {
      nodes.push(
        <h3
          key={`h3-${i}`}
          className="mt-5 mb-2 text-base font-extrabold text-galaxy dark:text-slate-100"
        >
          {renderInlineMarkdown(line.slice(4), `h3-${i}`)}
        </h3>,
      );
      i += 1;
      continue;
    }

    if (line.startsWith("## ")) {
      nodes.push(
        <h2
          key={`h2-${i}`}
          className="mt-6 mb-2 border-b border-slate-100 pb-1.5 text-lg font-extrabold text-galaxy dark:border-slate-800 dark:text-white"
        >
          {renderInlineMarkdown(line.slice(3), `h2-${i}`)}
        </h2>,
      );
      i += 1;
      continue;
    }

    if (line.startsWith("# ")) {
      nodes.push(
        <h1
          key={`h1-${i}`}
          className="mt-6 mb-2.5 text-xl font-extrabold text-galaxy dark:text-white"
        >
          {renderInlineMarkdown(line.slice(2), `h1-${i}`)}
        </h1>,
      );
      i += 1;
      continue;
    }

    if (line.startsWith("> ")) {
      nodes.push(
        <blockquote
          key={`bq-${i}`}
          className="my-2.5 border-l-4 border-planetary/60 bg-slate-50/70 py-2 pl-4 pr-3 text-sm italic text-slate-700 dark:border-blue-500/60 dark:bg-slate-800/40 dark:text-slate-300"
        >
          {renderInlineMarkdown(line.slice(2), `bq-${i}`)}
        </blockquote>,
      );
      i += 1;
      continue;
    }

    // Group consecutive unordered list items
    if (/^[-*+]\s+/.test(line)) {
      const items: string[] = [];
      const startIdx = i;
      while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*+]\s+/, ""));
        i += 1;
      }
      nodes.push(
        <ul key={`ul-${startIdx}`} className="my-2 space-y-1.5 pl-1">
          {items.map((item, idx) => (
            <li
              key={`li-${startIdx}-${idx}`}
              className="flex items-start gap-2.5 text-sm leading-relaxed text-slate-700 dark:text-slate-300"
            >
              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-planetary dark:bg-blue-400" />
              <span>{renderInlineMarkdown(item, `li-${startIdx}-${idx}`)}</span>
            </li>
          ))}
        </ul>,
      );
      continue;
    }

    // Group consecutive ordered list items
    if (/^\d+\.\s+/.test(line)) {
      const items: string[] = [];
      const startIdx = i;
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ""));
        i += 1;
      }
      nodes.push(
        <ol key={`ol-${startIdx}`} className="my-2 space-y-1.5 pl-1">
          {items.map((item, idx) => (
            <li
              key={`oli-${startIdx}-${idx}`}
              className="flex items-start gap-2.5 text-sm leading-relaxed text-slate-700 dark:text-slate-300"
            >
              <span className="min-w-5 font-bold text-planetary dark:text-blue-400">
                {idx + 1}.
              </span>
              <span>{renderInlineMarkdown(item, `oli-${startIdx}-${idx}`)}</span>
            </li>
          ))}
        </ol>,
      );
      continue;
    }

    // Regular paragraph
    const paraLines: string[] = [];
    const startIdx = i;
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !/^(?:#{1,4}\s+|[-*+]\s+|\d+\.\s+|>\s+|```|---+$|\*\*\*+$)/.test(lines[i].trim())
    ) {
      paraLines.push(lines[i].trim());
      i += 1;
    }
    nodes.push(
      <p
        key={`p-${startIdx}`}
        className="my-2 text-sm leading-relaxed text-slate-700 dark:text-slate-300"
      >
        {renderInlineMarkdown(paraLines.join(" "), `p-${startIdx}`)}
      </p>,
    );
  }

  return nodes;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ token: string }>;
}): Promise<Metadata> {
  const { token } = await params;
  const cleanToken = String(token || "").trim();
  if (!isValidShareToken(cleanToken)) {
    return { title: "Not Found — LockIn", robots: { index: false, follow: false } };
  }

  const meeting = await prisma.meeting.findFirst({
    where: { shareToken: cleanToken, shareEnabled: true },
    select: { title: true },
  });

  if (!meeting) {
    return { title: "Not Found — LockIn", robots: { index: false, follow: false } };
  }

  return {
    title: `${meeting.title} — LockIn Shared Meeting`,
    description: "Read-only meeting summary, speaker breakdown, highlights, and transcript.",
    robots: { index: false, follow: false },
  };
}

export default async function SharedMeetingPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const cleanToken = String(token || "").trim();
  if (!isValidShareToken(cleanToken)) {
    notFound();
  }

  const meeting = await prisma.meeting.findFirst({
    where: { shareToken: cleanToken, shareEnabled: true },
    select: {
      id: true,
      title: true,
      summaryMarkdown: true,
      momStyle: true,
      transcriptText: true,
      segmentsJson: true,
      speakerLabelsJson: true,
      highlightsJson: true,
      occupancyJson: true,
      durationSec: true,
      language: true,
      sourceTitle: true,
      createdAt: true,
      project: { select: { name: true } },
    },
  });

  if (!meeting) {
    notFound();
  }

  const speakerLabels = parseSpeakerLabels(safeJsonParse(meeting.speakerLabelsJson));
  const segments = parseSegmentsSafely(meeting.segmentsJson);
  const occupancy = parseOccupancySafely(meeting.occupancyJson, segments, speakerLabels);
  const highlights: MeetingHighlight[] =
    parseHighlights(safeJsonParse(meeting.highlightsJson)) ?? [];

  const momLabel = MOM_STYLE_LABELS[meeting.momStyle] || meeting.momStyle || "Formal MoM";
  const summaryNodes = renderSafeMarkdown(meeting.summaryMarkdown || "");
  const transcriptParagraphs = (meeting.transcriptText || "")
    .split(/\r?\n+/)
    .map((line) => line.trim())
    .filter(Boolean);

  return (
    <div className="min-h-screen bg-[#F8F9FB] text-galaxy dark:bg-[#0B101B] dark:text-slate-100 print:bg-white print:text-black">
      <Script id="lockin-share-print-handler" strategy="afterInteractive">
        {`(function(){if(window.__lockinSharePrintBound)return;window.__lockinSharePrintBound=true;document.addEventListener("click",function(e){var t=e.target;if(t&&typeof t.closest==="function"&&t.closest("[data-lockin-print]")){window.print();}});})();`}
      </Script>

      <div className="mx-auto max-w-4xl px-4 py-8 sm:px-6 lg:px-8 print:max-w-none print:px-0 print:py-2">
        {/* Header Card */}
        <header className="mb-6 rounded-3xl border border-venus/50 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-[#111827] print:rounded-none print:border-x-0 print:border-t-0 print:shadow-none">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0 space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-planetary/10 px-3 py-1 text-xs font-bold text-planetary dark:bg-blue-950/70 dark:text-blue-300">
                  <Headphones className="h-3.5 w-3.5" />
                  LockIn Shared Notulen
                </span>
                <span className="inline-flex items-center rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs font-bold text-indigo-700 dark:border-indigo-800/70 dark:bg-indigo-950/60 dark:text-indigo-300">
                  {momLabel}
                </span>
                {meeting.project?.name && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                    <Folder className="h-3 w-3" />
                    {meeting.project.name}
                  </span>
                )}
              </div>

              <h1 className="text-2xl font-extrabold tracking-tight text-galaxy sm:text-3xl dark:text-white">
                {meeting.title}
              </h1>

              <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs font-medium text-slate-500 dark:text-slate-400">
                <span className="inline-flex items-center gap-1.5">
                  <Calendar className="h-3.5 w-3.5 text-planetary dark:text-blue-400" />
                  {formatJakartaDate(meeting.createdAt)} WIB
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Clock className="h-3.5 w-3.5 text-planetary dark:text-blue-400" />
                  {formatDuration(meeting.durationSec)}
                </span>
                {meeting.language && meeting.language !== "multi" && (
                  <span className="inline-flex items-center gap-1.5 uppercase">
                    <Globe className="h-3.5 w-3.5 text-planetary dark:text-blue-400" />
                    {meeting.language}
                  </span>
                )}
                {meeting.sourceTitle && (
                  <span className="truncate max-w-xs text-slate-400 dark:text-slate-500">
                    Source: {meeting.sourceTitle}
                  </span>
                )}
              </div>
            </div>

            <button
              type="button"
              data-lockin-print="true"
              className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-planetary px-4 py-2.5 text-xs font-bold text-white shadow-sm transition-colors hover:bg-galaxy cursor-pointer print:hidden"
            >
              <Printer className="h-4 w-4" />
              Print / Save PDF
            </button>
          </div>
        </header>

        {/* Speaker Occupancy % */}
        {occupancy.length > 0 && (
          <section className="mb-6 rounded-3xl border border-venus/50 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-[#111827] print:break-inside-avoid print:shadow-none">
            <div className="mb-4 flex items-center gap-2">
              <Users className="h-4 w-4 text-planetary dark:text-blue-400" />
              <h2 className="text-sm font-extrabold uppercase tracking-wider text-galaxy dark:text-slate-200">
                Speaker Occupancy
              </h2>
            </div>

            <div className="space-y-3.5">
              {occupancy.map((occ) => {
                const palette = SPEAKER_PALETTE[speakerStyleIndex(occ.speaker)];
                const pct = Math.min(100, Math.max(0, occ.percent));
                return (
                  <div key={occ.speaker} className="space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2">
                        <span
                          className={`inline-flex items-center rounded-lg border px-2 py-0.5 font-bold ${palette.badge}`}
                        >
                          {occ.label}
                        </span>
                        <span className="text-slate-500 dark:text-slate-400">
                          {formatDuration(occ.seconds)} · {occ.words.toLocaleString("en-US")} words
                        </span>
                      </div>
                      <span className="font-extrabold text-galaxy dark:text-slate-100">
                        {pct.toFixed(1)}%
                      </span>
                    </div>
                    <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                      <div
                        className={`h-full rounded-full transition-all ${palette.bar}`}
                        style={{ width: `${Math.max(pct, pct > 0 ? 2 : 0)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Formatted Summary */}
        <section className="mb-6 rounded-3xl border border-venus/50 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-[#111827] print:shadow-none">
          <div className="mb-3 flex items-center gap-2">
            <FileText className="h-4 w-4 text-planetary dark:text-blue-400" />
            <h2 className="text-sm font-extrabold uppercase tracking-wider text-galaxy dark:text-slate-200">
              Meeting Summary
            </h2>
          </div>

          {summaryNodes.length > 0 ? (
            <div className="space-y-1">{summaryNodes}</div>
          ) : (
            <p className="text-sm italic text-slate-500 dark:text-slate-400">
              No summary available for this meeting.
            </p>
          )}
        </section>

        {/* Highlights / Key Moments */}
        {highlights.length > 0 && (
          <section className="mb-6 rounded-3xl border border-venus/50 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-[#111827] print:break-inside-avoid print:shadow-none">
            <div className="mb-4 flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-amber-500" />
              <h2 className="text-sm font-extrabold uppercase tracking-wider text-galaxy dark:text-slate-200">
                Highlights & Key Moments
              </h2>
            </div>

            <div className="space-y-3">
              {highlights.map((hl) => (
                <div
                  key={hl.id}
                  className="flex flex-col gap-1.5 rounded-2xl border border-amber-200/60 bg-amber-50/40 p-3.5 sm:flex-row sm:items-start sm:gap-3 dark:border-amber-800/40 dark:bg-amber-950/20"
                >
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="rounded-lg bg-amber-100 px-2 py-0.5 font-mono text-xs font-bold text-amber-900 dark:bg-amber-900/60 dark:text-amber-200">
                      {formatClock(hl.sec)}
                    </span>
                    <span className="rounded-lg border border-amber-200 bg-white px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide text-amber-800 dark:border-amber-800/50 dark:bg-slate-900 dark:text-amber-300">
                      {hl.tag}
                    </span>
                  </div>
                  <p className="text-sm leading-relaxed text-slate-700 dark:text-slate-200">
                    {hl.note || "Marked moment"}
                  </p>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Full Timestamped Transcript */}
        <section className="rounded-3xl border border-venus/50 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-[#111827] print:shadow-none">
          <div className="mb-4 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <MessageSquareText className="h-4 w-4 text-planetary dark:text-blue-400" />
              <h2 className="text-sm font-extrabold uppercase tracking-wider text-galaxy dark:text-slate-200">
                Transcript
              </h2>
            </div>
            {segments.length > 0 && (
              <span className="text-xs font-medium text-slate-400 dark:text-slate-500">
                {segments.length} segments
              </span>
            )}
          </div>

          {segments.length > 0 ? (
            <div className="space-y-3">
              {segments.map((seg, idx) => {
                const palette = SPEAKER_PALETTE[speakerStyleIndex(seg.speaker)];
                const speakerName = resolveSpeakerName(seg.speaker, speakerLabels);
                return (
                  <div
                    key={`${seg.id}-${idx}`}
                    className="rounded-2xl border border-slate-100 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-900/50"
                  >
                    <div className="mb-1.5 flex flex-wrap items-center gap-2">
                      <span className="rounded-md bg-slate-200/80 px-2 py-0.5 font-mono text-[11px] font-bold text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                        {formatClock(seg.start)}
                      </span>
                      <span
                        className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-bold ${palette.badge}`}
                      >
                        {speakerName}
                      </span>
                    </div>
                    <p className="text-sm leading-relaxed text-slate-800 dark:text-slate-200">
                      {seg.text}
                    </p>
                  </div>
                );
              })}
            </div>
          ) : transcriptParagraphs.length > 0 ? (
            <div className="space-y-2.5">
              {transcriptParagraphs.map((para, idx) => (
                <p
                  key={idx}
                  className="text-sm leading-relaxed text-slate-700 dark:text-slate-300"
                >
                  {para}
                </p>
              ))}
            </div>
          ) : (
            <p className="text-sm italic text-slate-500 dark:text-slate-400">
              No transcript recorded.
            </p>
          )}
        </section>

        <footer className="mt-8 text-center text-xs text-slate-400 dark:text-slate-500">
          Shared via LockIn · Read-only meeting transcript &amp; minutes
        </footer>
      </div>
    </div>
  );
}
