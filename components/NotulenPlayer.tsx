"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  BarChart3,
  Bookmark,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  ExternalLink,
  FileDown,
  FileText,
  Globe,
  Headphones,
  Image as ImageIcon,
  Info,
  Link2,
  Loader2,
  Mic,
  Pause,
  Pencil,
  Play,
  Plus,
  Printer,
  Save,
  Search,
  Share2,
  Sparkles,
  Trash2,
  User,
  Users,
  X,
} from "lucide-react";
import { type Lang, useAppPrefs } from "@/components/AppPreferencesProvider";
import type {
  MeetingHighlight,
  NotulenRecord,
  NotulenSegment,
  NotulenWord,
  SpeakerOccupancy,
} from "@/lib/meeting-store";
import styles from "@/components/NotulenPlayer.module.css";

export type { NotulenWord, NotulenSegment, NotulenRecord };

interface NotulenPlayerProps {
  record: NotulenRecord;
  lang?: Lang;
  className?: string;
  maxTranscriptHeightClass?: string;
  onRecordUpdated?: (updated: NotulenRecord) => void;
}

const SPEED_OPTIONS = [1, 1.25, 1.5, 2] as const;
const HIGHLIGHT_TAGS = ["Decision", "Action", "Important", "Highlight"] as const;
const MAX_HIGHLIGHT_IMAGE_BYTES = 3 * 1024 * 1024;

const SPEAKER_BADGE_CLASSES = [
  "bg-blue-100 dark:bg-blue-950/70 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800/70",
  "bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/70",
  "bg-violet-100 dark:bg-violet-950/70 text-violet-700 dark:text-violet-300 border-violet-200 dark:border-violet-800/70",
  "bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800/70",
];

const SPEAKER_BAR_CLASSES = [
  "bg-blue-500 dark:bg-blue-400",
  "bg-emerald-500 dark:bg-emerald-400",
  "bg-violet-500 dark:bg-violet-400",
  "bg-amber-500 dark:bg-amber-400",
];

function formatClockTime(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function normalizeTokenForSearch(token: string): string {
  return token
    .toLowerCase()
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
}

function buildWordsFromText(text: string, start: number, end: number): NotulenWord[] {
  const rawTokens = text.trim().split(/\s+/).filter(Boolean);
  if (rawTokens.length === 0) return [];
  const safeStart = Math.max(0, start);
  const span = Math.max(end - safeStart, rawTokens.length * 0.35);
  const step = span / rawTokens.length;
  return rawTokens.map((w, idx) => ({
    w,
    s: Number((safeStart + idx * step).toFixed(2)),
    e: Number((safeStart + (idx + 1) * step).toFixed(2)),
  }));
}

function normalizeSegments(record: NotulenRecord): NotulenSegment[] {
  if (Array.isArray(record.segments) && record.segments.length > 0) {
    return record.segments.map((seg, idx) => {
      const start = Number.isFinite(seg.start) ? Math.max(0, seg.start) : 0;
      const end = Number.isFinite(seg.end) ? Math.max(start, seg.end) : start;
      const words =
        Array.isArray(seg.words) && seg.words.length > 0
          ? seg.words.map((word) => ({
              w: String(word.w ?? ""),
              s: Number.isFinite(word.s) ? Math.max(0, word.s) : start,
              e: Number.isFinite(word.e)
                ? Math.max(Number.isFinite(word.s) ? word.s : start, word.e)
                : end,
            }))
          : buildWordsFromText(seg.text || "", start, end);
      const text = (seg.text || "").trim() || words.map((w) => w.w).join(" ");
      return {
        id: typeof seg.id === "number" ? seg.id : idx,
        speaker: typeof seg.speaker === "number" ? seg.speaker : null,
        start,
        end,
        text,
        words,
      };
    });
  }

  const transcript = (record.transcript || "").trim();
  if (!transcript) return [];

  const chunks = transcript
    .split(/(?<=[.!?])\s+|\r?\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const parts = chunks.length > 0 ? chunks : [transcript];
  const totalWords = parts.reduce((acc, p) => acc + p.split(/\s+/).filter(Boolean).length, 0);
  const totalDuration =
    Number.isFinite(record.duration) && record.duration > 0
      ? record.duration
      : Math.max(1, totalWords * 0.45);

  let cursor = 0;
  return parts.map((part, idx) => {
    const wordCount = Math.max(1, part.split(/\s+/).filter(Boolean).length);
    const segDuration = (wordCount / Math.max(1, totalWords)) * totalDuration;
    const start = Number(cursor.toFixed(2));
    const end = Number((cursor + segDuration).toFixed(2));
    cursor += segDuration;
    return {
      id: idx,
      speaker: null,
      start,
      end,
      text: part,
      words: buildWordsFromText(part, start, end),
    };
  });
}

function resolveClientSpeakerLabel(
  speaker: number | string | null | undefined,
  speakerLabels?: Record<string, string>,
  defaultWord = "Speaker"
): string {
  if (speaker === null || speaker === undefined || speaker === "") {
    const fallback = speakerLabels?.["0"]?.trim();
    return fallback || `${defaultWord} 1`;
  }
  const key = String(speaker).trim();
  const custom = speakerLabels?.[key]?.trim();
  if (custom) return custom;
  const num = Number(key);
  if (Number.isInteger(num) && num >= 0) {
    return `${defaultWord} ${num + 1}`;
  }
  return key === "unknown" ? defaultWord : key;
}

function computeClientSpeakerOccupancy(
  segments: NotulenSegment[],
  speakerLabels?: Record<string, string>,
  defaultWord = "Speaker"
): SpeakerOccupancy[] {
  if (!Array.isArray(segments) || segments.length === 0) return [];

  const hasExplicitSpeakers = segments.some(
    (s) => typeof s.speaker === "number" && Number.isFinite(s.speaker)
  );
  const buckets = new Map<string, { seconds: number; words: number }>();

  for (const seg of segments) {
    const key =
      typeof seg.speaker === "number" && Number.isFinite(seg.speaker)
        ? String(seg.speaker)
        : hasExplicitSpeakers
        ? "unknown"
        : "0";
    const dur =
      Number.isFinite(seg.start) && Number.isFinite(seg.end) && seg.end >= seg.start
        ? seg.end - seg.start
        : 0;
    const words =
      Array.isArray(seg.words) && seg.words.length > 0
        ? seg.words.length
        : String(seg.text || "").trim().split(/\s+/).filter(Boolean).length;
    const prev = buckets.get(key) ?? { seconds: 0, words: 0 };
    prev.seconds += dur;
    prev.words += words;
    buckets.set(key, prev);
  }

  let totalSec = 0;
  let totalWords = 0;
  for (const b of buckets.values()) {
    totalSec += b.seconds;
    totalWords += b.words;
  }

  const rows: SpeakerOccupancy[] = [];
  for (const [speaker, b] of buckets.entries()) {
    const pct =
      totalSec > 0
        ? (b.seconds / totalSec) * 100
        : totalWords > 0
        ? (b.words / totalWords) * 100
        : 0;
    rows.push({
      speaker,
      label: resolveClientSpeakerLabel(speaker, speakerLabels, defaultWord),
      seconds: Math.round(b.seconds * 100) / 100,
      words: b.words,
      percent: Math.round(pct * 10) / 10,
    });
  }

  rows.sort((a, b) => {
    if (b.seconds !== a.seconds) return b.seconds - a.seconds;
    if (b.words !== a.words) return b.words - a.words;
    return a.speaker.localeCompare(b.speaker);
  });

  return rows;
}

function speakerColorIndex(key: string | number | null | undefined): number {
  if (typeof key === "number" && Number.isFinite(key)) {
    return Math.abs(key) % SPEAKER_BADGE_CLASSES.length;
  }
  const num = Number(key);
  if (Number.isInteger(num) && num >= 0) {
    return Math.abs(num) % SPEAKER_BADGE_CLASSES.length;
  }
  return 0;
}

function highlightTagClass(tag: string): string {
  const lower = tag.toLowerCase();
  if (lower.includes("decision") || lower.includes("keputusan")) {
    return "bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/70";
  }
  if (lower.includes("action") || lower.includes("tindakan") || lower.includes("tugas")) {
    return "bg-blue-100 dark:bg-blue-950/70 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800/70";
  }
  if (lower.includes("important") || lower.includes("penting")) {
    return "bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800/70";
  }
  return "bg-violet-100 dark:bg-violet-950/70 text-violet-700 dark:text-violet-300 border-violet-200 dark:border-violet-800/70";
}

function NotulenPlayerInner({
  record: initialRecord,
  lang: langProp,
  className = "",
  maxTranscriptHeightClass = "max-h-72",
  onRecordUpdated,
}: NotulenPlayerProps) {
  const { lang: ctxLang, t } = useAppPrefs();
  const lang = langProp ?? ctxLang;

  const tr = useCallback(
    (key: string, idText: string, enText: string) =>
      t(key, lang === "en" ? enText : idText),
    [lang, t]
  );

  const [record, setRecord] = useState<NotulenRecord>(initialRecord);
  const meetingId = record.id?.trim() || "";
  const canPersist = Boolean(meetingId);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const pendingSeekRef = useRef<number | null>(null);
  const wordRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const exportMenuRef = useRef<HTMLDivElement | null>(null);
  const highlightImgInputRef = useRef<HTMLInputElement | null>(null);

  const hasAudio = Boolean(record.audioUrl && record.audioUrl.trim());
  const segments = useMemo(() => normalizeSegments(record), [record]);

  const fallbackDuration = useMemo(() => {
    const maxSegEnd = segments.reduce((m, s) => Math.max(m, s.end), 0);
    if (Number.isFinite(record.duration) && record.duration > 0) {
      return Math.max(record.duration, maxSegEnd);
    }
    return maxSegEnd;
  }, [record.duration, segments]);

  const [mediaDuration, setMediaDuration] = useState<number | null>(null);
  const effectiveDuration = useMemo(() => {
    if (mediaDuration !== null && Number.isFinite(mediaDuration) && mediaDuration > 0) {
      return Math.max(mediaDuration, fallbackDuration);
    }
    return fallbackDuration;
  }, [mediaDuration, fallbackDuration]);

  const [isPlaying, setIsPlaying] = useState(false);
  const [hasActivated, setHasActivated] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [speed, setSpeed] = useState<(typeof SPEED_OPTIONS)[number]>(1);
  const [audioLoadError, setAudioLoadError] = useState(false);

  const [searchQuery, setSearchQuery] = useState("");
  const [filterMatchesOnly, setFilterMatchesOnly] = useState(false);
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);

  // M-03: Speaker Rename state
  const [isRenameOpen, setIsRenameOpen] = useState(false);
  const [draftSpeakerLabels, setDraftSpeakerLabels] = useState<Record<string, string>>({});
  const [isSavingSpeakers, setIsSavingSpeakers] = useState(false);

  // M-03: Inline Transcript & Summary Edit state
  const [isEditMode, setIsEditMode] = useState(false);
  const [draftSummary, setDraftSummary] = useState(record.summary || "");
  const [draftSegmentTexts, setDraftSegmentTexts] = useState<Record<number, string>>({});
  const [isSavingEdits, setIsSavingEdits] = useState(false);

  // M-08: Occupancy section toggle
  const [showOccupancy, setShowOccupancy] = useState(true);

  // M-06: Highlights & Slide Screenshot modal state
  const [isAddHighlightOpen, setIsAddHighlightOpen] = useState(false);
  const [hlTag, setHlTag] = useState<string>("Important");
  const [hlNote, setHlNote] = useState("");
  const [hlImageDataUrl, setHlImageDataUrl] = useState<string | null>(null);
  const [hlImageName, setHlImageName] = useState("");
  const [isSavingHighlight, setIsSavingHighlight] = useState(false);
  const [deletingHighlightId, setDeletingHighlightId] = useState<string | null>(null);
  const [lightboxImage, setLightboxImage] = useState<{ src: string; caption: string } | null>(null);

  // M-05: Export Menu & Google Docs state
  const [isExportMenuOpen, setIsExportMenuOpen] = useState(false);
  const [isExportingGDocs, setIsExportingGDocs] = useState(false);
  const [gdocsLink, setGdocsLink] = useState<string | null>(null);
  const [gdocsError, setGdocsError] = useState<string | null>(null);

  // M-11: Public Share Toggle state
  const [isShareOpen, setIsShareOpen] = useState(false);
  const [isTogglingShare, setIsTogglingShare] = useState(false);
  const [shareCopied, setShareCopied] = useState(false);

  // Shared status feedback banner
  const [statusFeedback, setStatusFeedback] = useState<{
    kind: "success" | "error";
    text: string;
  } | null>(null);

  const showFeedback = useCallback((kind: "success" | "error", text: string) => {
    setStatusFeedback({ kind, text });
  }, []);

  // Auto-clear success feedback
  useEffect(() => {
    if (!statusFeedback || statusFeedback.kind !== "success") return;
    const timer = window.setTimeout(() => setStatusFeedback(null), 4000);
    return () => window.clearTimeout(timer);
  }, [statusFeedback]);

  // Close export menu on outside click
  useEffect(() => {
    if (!isExportMenuOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setIsExportMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onMouseDown);
    return () => document.removeEventListener("mousedown", onMouseDown);
  }, [isExportMenuOpen]);

  // Escape dismissal for modals/popovers
  useEffect(() => {
    if (!lightboxImage && !isExportMenuOpen && !isRenameOpen && !isShareOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (lightboxImage) {
        setLightboxImage(null);
      } else if (isExportMenuOpen) {
        setIsExportMenuOpen(false);
      } else if (isRenameOpen) {
        setIsRenameOpen(false);
      } else if (isShareOpen) {
        setIsShareOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [lightboxImage, isExportMenuOpen, isRenameOpen, isShareOpen]);

  // Smooth karaoke tracking while playing
  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;
    const tick = () => {
      const audio = audioRef.current;
      if (audio && !audio.paused) {
        setCurrentTime(audio.currentTime);
        rafId = window.requestAnimationFrame(tick);
      }
    };
    rafId = window.requestAnimationFrame(tick);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [isPlaying]);

  const applyServerRecordUpdate = useCallback(
    (dto: Partial<NotulenRecord>) => {
      setRecord((prev) => {
        const merged: NotulenRecord = {
          ...prev,
          ...dto,
          id: dto.id || prev.id,
          segments: Array.isArray(dto.segments) ? dto.segments : prev.segments,
          createdTasks: Array.isArray(dto.createdTasks) ? dto.createdTasks : prev.createdTasks,
          createdEvents: Array.isArray(dto.createdEvents) ? dto.createdEvents : prev.createdEvents,
        };
        onRecordUpdated?.(merged);
        return merged;
      });
    },
    [onRecordUpdated]
  );

  // Derived speaker occupancy (uses server occupancy when available, otherwise computed fallback)
  const speakerWord = tr("notulen.speaker", "Speaker", "Speaker");
  const occupancyList = useMemo<SpeakerOccupancy[]>(() => {
    if (Array.isArray(record.occupancy) && record.occupancy.length > 0) {
      return record.occupancy.map((item) => ({
        ...item,
        label: resolveClientSpeakerLabel(item.speaker, record.speakerLabels, speakerWord),
      }));
    }
    return computeClientSpeakerOccupancy(segments, record.speakerLabels, speakerWord);
  }, [record.occupancy, record.speakerLabels, segments, speakerWord]);

  // Unique speaker keys for Speaker Rename popover
  const speakerKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const seg of segments) {
      if (seg.speaker !== null && seg.speaker !== undefined) {
        keys.add(String(seg.speaker));
      }
    }
    for (const occ of occupancyList) {
      if (occ.speaker) keys.add(occ.speaker);
    }
    if (record.speakerLabels) {
      for (const k of Object.keys(record.speakerLabels)) {
        if (k.trim()) keys.add(k.trim());
      }
    }
    if (keys.size === 0 && segments.length > 0) {
      keys.add("0");
    }
    return Array.from(keys).sort((a, b) => {
      const na = Number(a);
      const nb = Number(b);
      if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
      return a.localeCompare(b);
    });
  }, [segments, occupancyList, record.speakerLabels]);

  const sortedHighlights = useMemo<MeetingHighlight[]>(() => {
    if (!Array.isArray(record.highlights)) return [];
    return [...record.highlights].sort((a, b) => a.sec - b.sec);
  }, [record.highlights]);

  // Compute matched words & segments for search
  const searchAnalysis = useMemo(() => {
    const rawQ = searchQuery.trim().toLowerCase();
    const matchedWordKeys = new Set<string>();
    const matchedSegmentIds = new Set<number>();
    const matchAnchors: Array<{ key: string; segId: number; start: number }> = [];

    if (!rawQ) {
      return { matchedWordKeys, matchedSegmentIds, matchAnchors };
    }

    const queryTokens = rawQ
      .split(/\s+/)
      .map(normalizeTokenForSearch)
      .filter(Boolean);

    for (const seg of segments) {
      const segWords = seg.words;
      let segMatched = false;

      if (queryTokens.length <= 1) {
        const needle = queryTokens[0] || rawQ;
        segWords.forEach((word, wIdx) => {
          const wLower = word.w.toLowerCase();
          const wClean = normalizeTokenForSearch(word.w);
          if (wLower.includes(rawQ) || (needle && wClean.includes(needle))) {
            const key = `${seg.id}:${wIdx}`;
            matchedWordKeys.add(key);
            matchedSegmentIds.add(seg.id);
            matchAnchors.push({ key, segId: seg.id, start: word.s });
            segMatched = true;
          }
        });
      } else {
        const cleanedWords = segWords.map((w) => normalizeTokenForSearch(w.w));
        for (let i = 0; i <= cleanedWords.length - queryTokens.length; i++) {
          let allMatch = true;
          for (let j = 0; j < queryTokens.length; j++) {
            const candidate = cleanedWords[i + j];
            const needle = queryTokens[j];
            if (
              j === 0 || j === queryTokens.length - 1
                ? !candidate.includes(needle)
                : candidate !== needle
            ) {
              allMatch = false;
              break;
            }
          }
          if (allMatch) {
            const anchorKey = `${seg.id}:${i}`;
            matchAnchors.push({
              key: anchorKey,
              segId: seg.id,
              start: segWords[i]?.s ?? seg.start,
            });
            for (let j = 0; j < queryTokens.length; j++) {
              matchedWordKeys.add(`${seg.id}:${i + j}`);
            }
            matchedSegmentIds.add(seg.id);
            segMatched = true;
          }
        }

        if (!segMatched && seg.text.toLowerCase().includes(rawQ)) {
          matchedSegmentIds.add(seg.id);
          if (segWords.length > 0) {
            matchAnchors.push({
              key: `${seg.id}:0`,
              segId: seg.id,
              start: seg.start,
            });
          }
        }
      }
    }

    return { matchedWordKeys, matchedSegmentIds, matchAnchors };
  }, [searchQuery, segments]);

  const hasSearch = searchQuery.trim().length > 0;
  const matchCount = searchAnalysis.matchAnchors.length;
  const safeActiveMatchIdx = matchCount > 0 ? activeMatchIdx % matchCount : 0;

  const visibleSegments = useMemo(() => {
    if (!hasSearch || !filterMatchesOnly) return segments;
    return segments.filter((seg) => searchAnalysis.matchedSegmentIds.has(seg.id));
  }, [segments, hasSearch, filterMatchesOnly, searchAnalysis.matchedSegmentIds]);

  const seekAndPlay = useCallback(
    (targetTime: number) => {
      const clamped = Math.max(0, Number.isFinite(targetTime) ? targetTime : 0);
      setHasActivated(true);
      setCurrentTime(clamped);

      const audio = audioRef.current;
      if (!audio || !hasAudio || audioLoadError) return;

      if (audio.readyState === 0) {
        pendingSeekRef.current = clamped;
      } else {
        try {
          audio.currentTime = clamped;
        } catch {
          pendingSeekRef.current = clamped;
        }
      }
      audio.playbackRate = speed;
      void audio.play().catch(() => {});
    },
    [hasAudio, audioLoadError, speed]
  );

  const togglePlayPause = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || !hasAudio || audioLoadError) return;
    if (audio.paused) {
      setHasActivated(true);
      audio.playbackRate = speed;
      void audio.play().catch(() => {});
    } else {
      audio.pause();
    }
  }, [hasAudio, audioLoadError, speed]);

  const handleSpeedSelect = useCallback((nextSpeed: (typeof SPEED_OPTIONS)[number]) => {
    setSpeed(nextSpeed);
    if (audioRef.current) {
      audioRef.current.playbackRate = nextSpeed;
    }
  }, []);

  const handleSeekInput = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const val = Number(e.target.value);
      if (!Number.isFinite(val)) return;
      setHasActivated(true);
      setCurrentTime(val);
      const audio = audioRef.current;
      if (audio && hasAudio && !audioLoadError) {
        try {
          audio.currentTime = val;
        } catch {
          pendingSeekRef.current = val;
        }
      }
    },
    [hasAudio, audioLoadError]
  );

  const jumpToMatch = useCallback(
    (idx: number) => {
      if (matchCount === 0) return;
      const wrapped = ((idx % matchCount) + matchCount) % matchCount;
      setActiveMatchIdx(wrapped);
      const anchor = searchAnalysis.matchAnchors[wrapped];
      if (!anchor) return;
      const el = wordRefs.current.get(anchor.key);
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
      }
      if (hasAudio && !audioLoadError) {
        seekAndPlay(Math.max(0, anchor.start - 0.08));
      } else {
        setHasActivated(true);
        setCurrentTime(anchor.start);
      }
    },
    [matchCount, searchAnalysis.matchAnchors, hasAudio, audioLoadError, seekAndPlay]
  );

  // M-03: Open Speaker Rename panel
  const openSpeakerRename = () => {
    const draft: Record<string, string> = {};
    for (const k of speakerKeys) {
      draft[k] = record.speakerLabels?.[k] || "";
    }
    setDraftSpeakerLabels(draft);
    setIsRenameOpen((v) => !v);
  };

  const handleSaveSpeakerLabels = async () => {
    if (!canPersist || isSavingSpeakers) return;
    setIsSavingSpeakers(true);
    setStatusFeedback(null);
    try {
      const cleaned: Record<string, string> = {};
      for (const [k, v] of Object.entries(draftSpeakerLabels)) {
        const val = v.trim();
        if (val) cleaned[k] = val;
      }
      const res = await fetch(`/api/meeting/${encodeURIComponent(meetingId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          speakerLabels: Object.keys(cleaned).length > 0 ? cleaned : null,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          json?.error ||
            tr("notulen.renameError", "Gagal menyimpan nama pembicara.", "Failed to save speaker names.")
        );
      }
      applyServerRecordUpdate(json as Partial<NotulenRecord>);
      setIsRenameOpen(false);
      showFeedback(
        "success",
        tr("notulen.renameSaved", "Nama pembicara diperbarui.", "Speaker names updated.")
      );
    } catch (err: unknown) {
      showFeedback(
        "error",
        err instanceof Error
          ? err.message
          : tr("notulen.renameError", "Gagal menyimpan nama pembicara.", "Failed to save speaker names.")
      );
    } finally {
      setIsSavingSpeakers(false);
    }
  };

  // M-03: Toggle Edit Mode for Transcript & Summary
  const toggleEditMode = () => {
    if (!isEditMode) {
      setDraftSummary(record.summary || "");
      const segMap: Record<number, string> = {};
      for (const s of segments) {
        segMap[s.id] = s.text;
      }
      setDraftSegmentTexts(segMap);
      setIsEditMode(true);
      setStatusFeedback(null);
    } else {
      setIsEditMode(false);
    }
  };

  const handleSaveEdits = async () => {
    if (!canPersist || isSavingEdits) return;
    setIsSavingEdits(true);
    setStatusFeedback(null);
    try {
      const updatedSegments: NotulenSegment[] = segments
        .map((seg) => {
          const nextText = (draftSegmentTexts[seg.id] ?? seg.text).trim();
          if (!nextText) return null;
          if (nextText === seg.text) return seg;
          return {
            ...seg,
            text: nextText,
            words: buildWordsFromText(nextText, seg.start, seg.end),
          };
        })
        .filter((s): s is NotulenSegment => s !== null);

      const nextTranscript = updatedSegments.map((s) => s.text).join(" ").trim();
      const res = await fetch(`/api/meeting/${encodeURIComponent(meetingId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          summaryMarkdown: draftSummary.trim(),
          ...(updatedSegments.length > 0
            ? { segments: updatedSegments, transcriptText: nextTranscript }
            : {}),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          json?.error ||
            tr("notulen.editError", "Gagal menyimpan perubahan notulen.", "Failed to save edits.")
        );
      }
      applyServerRecordUpdate(json as Partial<NotulenRecord>);
      setIsEditMode(false);
      showFeedback(
        "success",
        tr("notulen.editSaved", "Transkrip & ringkasan tersimpan.", "Transcript & summary saved.")
      );
    } catch (err: unknown) {
      showFeedback(
        "error",
        err instanceof Error
          ? err.message
          : tr("notulen.editError", "Gagal menyimpan perubahan notulen.", "Failed to save edits.")
      );
    } finally {
      setIsSavingEdits(false);
    }
  };

  // M-06: Handle optional slide image selection for highlight
  const handleSelectHighlightImage = (file?: File | null) => {
    if (!file) return;
    if (!/^image\/(png|jpeg|jpg)$/i.test(file.type)) {
      showFeedback(
        "error",
        tr(
          "notulen.hlImgTypeError",
          "Gambar slide harus berformat PNG atau JPEG.",
          "Slide image must be PNG or JPEG."
        )
      );
      return;
    }
    if (file.size > MAX_HIGHLIGHT_IMAGE_BYTES) {
      showFeedback(
        "error",
        tr("notulen.hlImgSizeError", "Ukuran gambar maksimal 3 MB.", "Image must be 3 MB or smaller.")
      );
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setHlImageDataUrl(reader.result);
        setHlImageName(file.name);
      }
    };
    reader.readAsDataURL(file);
  };

  // M-06: Add Highlight at current playback timestamp
  const handleAddHighlight = async () => {
    if (!canPersist || isSavingHighlight) return;
    setIsSavingHighlight(true);
    setStatusFeedback(null);
    try {
      const res = await fetch(`/api/meeting/${encodeURIComponent(meetingId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "add_highlight",
          sec: Number(Math.max(0, currentTime).toFixed(2)),
          tag: hlTag,
          note: hlNote.trim(),
          ...(hlImageDataUrl ? { imageDataUrl: hlImageDataUrl } : {}),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          json?.error ||
            tr("notulen.hlAddError", "Gagal menandai momen penting.", "Failed to add highlight.")
        );
      }
      applyServerRecordUpdate(json as Partial<NotulenRecord>);
      setHlNote("");
      setHlImageDataUrl(null);
      setHlImageName("");
      setIsAddHighlightOpen(false);
      showFeedback(
        "success",
        tr("notulen.hlAdded", "Momen penting ditandai.", "Moment bookmarked.")
      );
    } catch (err: unknown) {
      showFeedback(
        "error",
        err instanceof Error
          ? err.message
          : tr("notulen.hlAddError", "Gagal menandai momen penting.", "Failed to add highlight.")
      );
    } finally {
      setIsSavingHighlight(false);
    }
  };

  const handleRemoveHighlight = async (highlightId: string) => {
    if (!canPersist || deletingHighlightId) return;
    setDeletingHighlightId(highlightId);
    try {
      const res = await fetch(`/api/meeting/${encodeURIComponent(meetingId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "remove_highlight", highlightId }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          json?.error ||
            tr("notulen.hlDelError", "Gagal menghapus sorotan.", "Failed to remove highlight.")
        );
      }
      applyServerRecordUpdate(json as Partial<NotulenRecord>);
    } catch (err: unknown) {
      showFeedback(
        "error",
        err instanceof Error
          ? err.message
          : tr("notulen.hlDelError", "Gagal menghapus sorotan.", "Failed to remove highlight.")
      );
    } finally {
      setDeletingHighlightId(null);
    }
  };

  // M-05: 1-Click Export to Google Docs
  const handleExportGoogleDocs = async () => {
    if (!canPersist || isExportingGDocs) return;
    setIsExportMenuOpen(false);
    setIsExportingGDocs(true);
    setGdocsError(null);
    setGdocsLink(null);
    try {
      const res = await fetch(`/api/meeting/${encodeURIComponent(meetingId)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "export_gdocs" }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          json?.error ||
            tr(
              "notulen.gdocsError",
              "Gagal mengekspor ke Google Docs. Pastikan Google Workspace terhubung di Pengaturan.",
              "Failed to export to Google Docs. Ensure Google Workspace is connected in Settings."
            )
        );
      }
      const link = json?.webViewLink || json?.previewUrl || "";
      setGdocsLink(link || null);
      showFeedback(
        "success",
        tr("notulen.gdocsSuccess", "Notulen berhasil diekspor ke Google Docs!", "Exported to Google Docs!")
      );
    } catch (err: unknown) {
      setGdocsError(
        err instanceof Error
          ? err.message
          : tr(
              "notulen.gdocsError",
              "Gagal mengekspor ke Google Docs. Hubungkan Google Workspace terlebih dahulu.",
              "Failed to export to Google Docs. Connect Google Workspace first."
            )
      );
    } finally {
      setIsExportingGDocs(false);
    }
  };

  // M-11: Public Meeting Webpage Share Toggle
  const handleToggleShare = async () => {
    if (!canPersist || isTogglingShare) return;
    setIsTogglingShare(true);
    setStatusFeedback(null);
    try {
      const nextEnabled = !record.shareEnabled;
      const res = await fetch(`/api/meeting/${encodeURIComponent(meetingId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ shareEnabled: nextEnabled }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          json?.error ||
            tr("notulen.shareError", "Gagal mengubah status berbagi.", "Failed to update share setting.")
        );
      }
      applyServerRecordUpdate(json as Partial<NotulenRecord>);
      showFeedback(
        "success",
        nextEnabled
          ? tr("notulen.shareOn", "Tautan publik notulen diaktifkan.", "Public meeting link enabled.")
          : tr("notulen.shareOff", "Tautan publik dinonaktifkan.", "Public meeting link disabled.")
      );
    } catch (err: unknown) {
      showFeedback(
        "error",
        err instanceof Error
          ? err.message
          : tr("notulen.shareError", "Gagal mengubah status berbagi.", "Failed to update share setting.")
      );
    } finally {
      setIsTogglingShare(false);
    }
  };

  const shareFullUrl = useMemo(() => {
    if (!record.shareEnabled || !record.shareToken) return "";
    const path = `/share/meeting/${record.shareToken}`;
    if (typeof window !== "undefined" && window.location?.origin) {
      return `${window.location.origin}${path}`;
    }
    return path;
  }, [record.shareEnabled, record.shareToken]);

  const handleCopyShareUrl = async () => {
    if (!shareFullUrl) return;
    try {
      await navigator.clipboard.writeText(shareFullUrl);
      setShareCopied(true);
      window.setTimeout(() => setShareCopied(false), 2000);
    } catch {
      showFeedback(
        "error",
        tr("notulen.copyFailed", "Gagal menyalin tautan.", "Could not copy link.")
      );
    }
  };

  const seekMax = effectiveDuration > 0 ? effectiveDuration : 100;
  const seekVal = Math.min(currentTime, seekMax);

  return (
    <div
      className={`rounded-2xl border border-gray-200 dark:border-slate-700 bg-gray-50/80 dark:bg-slate-900/90 p-4 space-y-3.5 ${className}`}
    >
      {/* Hidden real HTML5 Audio element */}
      <audio
        ref={audioRef}
        src={record.audioUrl || undefined}
        preload="metadata"
        onLoadedMetadata={(e) => {
          const el = e.currentTarget;
          if (Number.isFinite(el.duration) && el.duration > 0) {
            setMediaDuration(el.duration);
          }
          el.playbackRate = speed;
          if (pendingSeekRef.current !== null) {
            const pending = pendingSeekRef.current;
            pendingSeekRef.current = null;
            try {
              el.currentTime = pending;
            } catch {}
          }
        }}
        onDurationChange={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) {
            setMediaDuration(d);
          }
        }}
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        onSeeked={(e) => setCurrentTime(e.currentTarget.currentTime)}
        onPlay={(e) => {
          setIsPlaying(true);
          setHasActivated(true);
          e.currentTarget.playbackRate = speed;
        }}
        onPause={() => setIsPlaying(false)}
        onEnded={() => {
          setIsPlaying(false);
          setCurrentTime(effectiveDuration);
        }}
        onError={() => {
          setIsPlaying(false);
          if (hasAudio) setAudioLoadError(true);
        }}
      />

      {/* Top Row: Badges + Action Toolbar (M-03, M-05, M-06, M-11) */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-blue-100 dark:bg-blue-950/70 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800/70">
            <Sparkles className="w-3 h-3" />
            {tr("notulen.badge", "Notulen Audio", "Audio Notulen")}
          </span>
          <span
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold border ${
              record.mode === "online"
                ? "bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800/70"
                : "bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/70"
            }`}
          >
            {record.mode === "online" ? (
              <Headphones className="w-3 h-3" />
            ) : (
              <Mic className="w-3 h-3" />
            )}
            {record.mode === "online"
              ? tr("notulen.onlineMode", "Online", "Online")
              : tr("notulen.offlineMode", "Offline Mic", "Offline Mic")}
          </span>
          {record.momStyle && (
            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
              {record.momStyle}
            </span>
          )}
          {record.sourceTitle && (
            <span className="text-[11px] font-medium text-gray-500 dark:text-slate-400 truncate max-w-[200px]">
              {record.sourceTitle}
            </span>
          )}
        </div>

        {/* Action Buttons */}
        {canPersist && (
          <div className="flex flex-wrap items-center gap-1.5 print:hidden">
            {/* M-03: Speaker Rename */}
            <button
              type="button"
              onClick={openSpeakerRename}
              aria-expanded={isRenameOpen}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                isRenameOpen
                  ? "bg-violet-600 text-white border-violet-600"
                  : "bg-white dark:bg-slate-800 text-gray-700 dark:text-slate-200 border-gray-200 dark:border-slate-700 hover:bg-gray-100 dark:hover:bg-slate-700"
              }`}
            >
              <Users className="w-3 h-3" />
              {tr("notulen.renameSpeakersBtn", "Pembicara", "Speakers")}
            </button>

            {/* M-03: Inline Edit Mode */}
            <button
              type="button"
              onClick={toggleEditMode}
              aria-pressed={isEditMode}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                isEditMode
                  ? "bg-amber-500 text-white border-amber-500"
                  : "bg-white dark:bg-slate-800 text-gray-700 dark:text-slate-200 border-gray-200 dark:border-slate-700 hover:bg-gray-100 dark:hover:bg-slate-700"
              }`}
            >
              <Pencil className="w-3 h-3" />
              {isEditMode
                ? tr("notulen.cancelEdit", "Batal Edit", "Cancel Edit")
                : tr("notulen.editNotulen", "Edit", "Edit")}
            </button>

            {/* M-06: Mark Moment */}
            <button
              type="button"
              onClick={() => setIsAddHighlightOpen((v) => !v)}
              aria-expanded={isAddHighlightOpen}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                isAddHighlightOpen
                  ? "bg-emerald-600 text-white border-emerald-600"
                  : "bg-white dark:bg-slate-800 text-gray-700 dark:text-slate-200 border-gray-200 dark:border-slate-700 hover:bg-gray-100 dark:hover:bg-slate-700"
              }`}
            >
              <Bookmark className="w-3 h-3" />
              {tr("notulen.markMoment", "Tandai", "Bookmark")}
            </button>

            {/* M-11: Share Toggle */}
            <button
              type="button"
              onClick={() => setIsShareOpen((v) => !v)}
              aria-expanded={isShareOpen}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                record.shareEnabled || isShareOpen
                  ? "bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border-blue-300 dark:border-blue-700"
                  : "bg-white dark:bg-slate-800 text-gray-700 dark:text-slate-200 border-gray-200 dark:border-slate-700 hover:bg-gray-100 dark:hover:bg-slate-700"
              }`}
            >
              <Share2 className="w-3 h-3" />
              {tr("notulen.shareBtn", "Bagikan", "Share")}
            </button>

            {/* M-05: Multi-Format Export Dropdown */}
            <div className="relative" ref={exportMenuRef}>
              <button
                type="button"
                onClick={() => setIsExportMenuOpen((v) => !v)}
                aria-haspopup="menu"
                aria-expanded={isExportMenuOpen}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-gray-900 dark:bg-blue-600 text-white hover:bg-blue-600 dark:hover:bg-blue-500 transition-colors cursor-pointer"
              >
                {isExportingGDocs ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Download className="w-3 h-3" />
                )}
                {tr("notulen.exportBtn", "Ekspor", "Export")}
                <ChevronDown className="w-3 h-3" />
              </button>

              {isExportMenuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 mt-1.5 z-30 w-56 rounded-xl border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl p-1.5 space-y-0.5"
                >
                  <a
                    role="menuitem"
                    href={`/api/meeting/${encodeURIComponent(meetingId)}?export=md`}
                    download
                    onClick={() => setIsExportMenuOpen(false)}
                    className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium text-gray-700 dark:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-800 transition-colors"
                  >
                    <FileText className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                    {tr("notulen.exportMd", "Unduh Markdown (.md)", "Download Markdown (.md)")}
                  </a>
                  <a
                    role="menuitem"
                    href={`/api/meeting/${encodeURIComponent(meetingId)}?export=srt`}
                    download
                    onClick={() => setIsExportMenuOpen(false)}
                    className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium text-gray-700 dark:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-800 transition-colors"
                  >
                    <FileDown className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    {tr("notulen.exportSrt", "Unduh Subtitle (.srt)", "Download Subtitles (.srt)")}
                  </a>
                  <a
                    role="menuitem"
                    href={`/api/meeting/${encodeURIComponent(meetingId)}?export=vtt`}
                    download
                    onClick={() => setIsExportMenuOpen(false)}
                    className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium text-gray-700 dark:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-800 transition-colors"
                  >
                    <FileDown className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
                    {tr("notulen.exportVtt", "Unduh WebVTT (.vtt)", "Download WebVTT (.vtt)")}
                  </a>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setIsExportMenuOpen(false);
                      window.print();
                    }}
                    className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium text-gray-700 dark:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-800 transition-colors text-left cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5 text-gray-600 dark:text-slate-400" />
                    {tr("notulen.printPdf", "Cetak / Simpan PDF", "Print / Save PDF")}
                  </button>
                  <div className="my-1 border-t border-gray-100 dark:border-slate-800" />
                  <button
                    type="button"
                    role="menuitem"
                    disabled={isExportingGDocs}
                    onClick={() => void handleExportGoogleDocs()}
                    className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-bold text-blue-700 dark:text-blue-300 bg-blue-50/70 dark:bg-blue-950/40 hover:bg-blue-100 dark:hover:bg-blue-900/60 transition-colors text-left cursor-pointer disabled:opacity-50"
                  >
                    {isExportingGDocs ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <ExternalLink className="w-3.5 h-3.5" />
                    )}
                    {tr(
                      "notulen.exportGdocs",
                      "1-Klik Ekspor ke Google Docs",
                      "1-Click Export to Google Docs"
                    )}
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Status Feedback Banner */}
      {statusFeedback && (
        <div
          role="status"
          className={`flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs border ${
            statusFeedback.kind === "success"
              ? "bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/70 text-emerald-800 dark:text-emerald-200"
              : "bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800/70 text-red-700 dark:text-red-300"
          }`}
        >
          <span className="flex items-center gap-1.5">
            {statusFeedback.kind === "success" ? (
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            )}
            {statusFeedback.text}
          </span>
          <button
            type="button"
            onClick={() => setStatusFeedback(null)}
            aria-label={tr("common.close", "Tutup", "Close")}
            className="p-0.5 rounded hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Google Docs Export Result / Error Banners */}
      {isExportingGDocs && (
        <div className="flex items-center gap-2 rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800/70 px-3 py-2 text-xs text-blue-700 dark:text-blue-300">
          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
          {tr("notulen.gdocsLoading", "Mengekspor notulen ke Google Docs…", "Exporting meeting notes to Google Docs…")}
        </div>
      )}
      {gdocsError && (
        <div className="flex items-center justify-between gap-2 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/70 px-3 py-2 text-xs text-red-700 dark:text-red-300">
          <span className="flex items-center gap-1.5">
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            {gdocsError}
          </span>
          <button
            type="button"
            onClick={() => setGdocsError(null)}
            aria-label={tr("common.close", "Tutup", "Close")}
            className="p-0.5 rounded hover:bg-red-100 dark:hover:bg-red-900/50 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
      {gdocsLink && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/70 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-200">
          <span className="flex items-center gap-1.5 font-semibold">
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            {tr("notulen.gdocsReady", "Google Doc siap dibuka:", "Google Doc created:")}
          </span>
          <div className="flex items-center gap-2">
            <a
              href={gdocsLink}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] transition-colors"
            >
              {tr("notulen.openGdoc", "Buka Google Doc", "Open Google Doc")}
              <ExternalLink className="w-3 h-3" />
            </a>
            <button
              type="button"
              onClick={() => setGdocsLink(null)}
              aria-label={tr("common.close", "Tutup", "Close")}
              className="p-0.5 rounded hover:bg-emerald-100 dark:hover:bg-emerald-900/50 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* M-11: Public Share Panel */}
      {isShareOpen && canPersist && (
        <div className="rounded-xl bg-white dark:bg-slate-800/95 border border-blue-200 dark:border-blue-800/70 p-3 space-y-2.5 shadow-xs print:hidden">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Globe className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <div>
                <p className="text-xs font-bold text-gray-800 dark:text-slate-100">
                  {tr("notulen.shareTitle", "Halaman Web Publik Notulen", "Public Meeting Webpage")}
                </p>
                <p className="text-[11px] text-gray-500 dark:text-slate-400">
                  {tr(
                    "notulen.shareDesc",
                    "Siapa saja dengan tautan dapat membaca ringkasan & transkrip (hanya baca).",
                    "Anyone with the link can view summary & transcript (read-only)."
                  )}
                </p>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={Boolean(record.shareEnabled)}
              aria-label={tr("notulen.toggleShare", "Aktifkan berbagi publik", "Toggle public share")}
              disabled={isTogglingShare}
              onClick={() => void handleToggleShare()}
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer disabled:opacity-50 ${
                record.shareEnabled
                  ? "bg-blue-600"
                  : "bg-gray-300 dark:bg-slate-600"
              }`}
            >
              <span
                className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                  record.shareEnabled ? "translate-x-6" : "translate-x-1"
                }`}
              />
            </button>
          </div>

          {record.shareEnabled && shareFullUrl && (
            <div className="flex items-center gap-2 pt-1">
              <div className="flex-1 flex items-center gap-1.5 rounded-lg bg-gray-50 dark:bg-slate-900 border border-gray-200 dark:border-slate-700 px-2.5 py-1.5 min-w-0">
                <Link2 className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                <input
                  type="text"
                  readOnly
                  value={shareFullUrl}
                  aria-label={tr("notulen.shareLinkAria", "Tautan berbagi publik", "Public share link")}
                  onFocus={(e) => e.currentTarget.select()}
                  className="w-full bg-transparent text-[11px] font-mono text-gray-700 dark:text-slate-200 outline-none truncate"
                />
              </div>
              <button
                type="button"
                onClick={() => void handleCopyShareUrl()}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-blue-600 hover:bg-blue-700 text-white transition-colors shrink-0 cursor-pointer"
              >
                {shareCopied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {shareCopied
                  ? tr("common.copied", "Disalin", "Copied")
                  : tr("common.copy", "Salin", "Copy")}
              </button>
              <a
                href={shareFullUrl}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={tr("notulen.openSharePage", "Buka halaman publik", "Open public page")}
                className="p-1.5 rounded-lg border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-gray-600 dark:text-slate-300 hover:bg-gray-100 dark:hover:bg-slate-700"
              >
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          )}
        </div>
      )}

      {/* M-03: Speaker Rename Popover / Inline Panel */}
      {isRenameOpen && canPersist && (
        <div className="rounded-xl bg-white dark:bg-slate-800/95 border border-violet-200 dark:border-violet-800/70 p-3 space-y-2.5 shadow-xs print:hidden">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-bold text-gray-800 dark:text-slate-100 flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
              {tr("notulen.renameSpeakersTitle", "Ganti Nama Pembicara", "Rename Speakers")}
            </p>
            <button
              type="button"
              onClick={() => setIsRenameOpen(false)}
              aria-label={tr("common.close", "Tutup", "Close")}
              className="p-1 rounded-lg text-gray-400 dark:text-slate-400 hover:bg-gray-100 dark:hover:bg-slate-700 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {speakerKeys.map((key) => {
              const badgeCls = SPEAKER_BADGE_CLASSES[speakerColorIndex(key)];
              const defaultLabel = resolveClientSpeakerLabel(key, undefined, speakerWord);
              return (
                <div key={key} className="flex items-center gap-2">
                  <span
                    className={`px-2 py-1 rounded-md text-[11px] font-bold border shrink-0 ${badgeCls}`}
                  >
                    {defaultLabel}
                  </span>
                  <input
                    type="text"
                    value={draftSpeakerLabels[key] ?? ""}
                    onChange={(e) =>
                      setDraftSpeakerLabels((prev) => ({ ...prev, [key]: e.target.value }))
                    }
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void handleSaveSpeakerLabels();
                      }
                    }}
                    placeholder={tr("notulen.speakerNamePh", "Nama asli (cth. Budi)", "Real name (e.g. Alex)")}
                    className="flex-1 min-w-0 px-2.5 py-1 text-xs rounded-lg bg-gray-50 dark:bg-slate-900 border border-gray-200 dark:border-slate-700 text-gray-800 dark:text-slate-100 placeholder:text-gray-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-violet-500"
                  />
                </div>
              );
            })}
          </div>
          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setIsRenameOpen(false)}
              className="px-3 py-1.5 rounded-lg text-xs font-semibold text-gray-600 dark:text-slate-300 hover:bg-gray-100 dark:hover:bg-slate-700 cursor-pointer"
            >
              {tr("common.cancel", "Batal", "Cancel")}
            </button>
            <button
              type="button"
              disabled={isSavingSpeakers}
              onClick={() => void handleSaveSpeakerLabels()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-violet-600 hover:bg-violet-700 text-white disabled:opacity-50 cursor-pointer"
            >
              {isSavingSpeakers ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              {tr("common.save", "Simpan", "Save")}
            </button>
          </div>
        </div>
      )}

      {/* M-06: Quick Add Highlight Form */}
      {isAddHighlightOpen && canPersist && (
        <div className="rounded-xl bg-white dark:bg-slate-800/95 border border-emerald-200 dark:border-emerald-800/70 p-3 space-y-2.5 shadow-xs print:hidden">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-bold text-gray-800 dark:text-slate-100 flex items-center gap-1.5">
              <Bookmark className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              {tr("notulen.addMomentAt", "Tandai Momen pada", "Mark Moment at")}{" "}
              <span className="font-mono text-emerald-700 dark:text-emerald-300">
                [{formatClockTime(currentTime)}]
              </span>
            </p>
            <button
              type="button"
              onClick={() => setIsAddHighlightOpen(false)}
              aria-label={tr("common.close", "Tutup", "Close")}
              className="p-1 rounded-lg text-gray-400 dark:text-slate-400 hover:bg-gray-100 dark:hover:bg-slate-700 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {HIGHLIGHT_TAGS.map((tagOpt) => (
              <button
                key={tagOpt}
                type="button"
                onClick={() => setHlTag(tagOpt)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                  hlTag === tagOpt
                    ? "bg-emerald-600 text-white border-emerald-600"
                    : "bg-gray-50 dark:bg-slate-900 text-gray-600 dark:text-slate-300 border-gray-200 dark:border-slate-700 hover:bg-gray-100 dark:hover:bg-slate-700"
                }`}
              >
                {tagOpt}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={hlNote}
              onChange={(e) => setHlNote(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void handleAddHighlight();
                }
              }}
              placeholder={tr(
                "notulen.hlNotePlaceholder",
                "Catatan momen (mis. Finalisasi anggaran Q3)...",
                "Moment note (e.g. Q3 budget approved)..."
              )}
              className="flex-1 min-w-[180px] px-3 py-1.5 text-xs rounded-lg bg-gray-50 dark:bg-slate-900 border border-gray-200 dark:border-slate-700 text-gray-800 dark:text-slate-100 placeholder:text-gray-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
            <input
              ref={highlightImgInputRef}
              type="file"
              accept="image/png,image/jpeg"
              className="hidden"
              onChange={(e) => {
                handleSelectHighlightImage(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
            <button
              type="button"
              onClick={() => highlightImgInputRef.current?.click()}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border border-gray-200 dark:border-slate-700 bg-gray-50 dark:bg-slate-900 text-gray-700 dark:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-700 cursor-pointer"
            >
              <ImageIcon className="w-3.5 h-3.5" />
              {hlImageName
                ? hlImageName.slice(0, 14)
                : tr("notulen.attachSlide", "Slide", "Slide")}
            </button>
            <button
              type="button"
              disabled={isSavingHighlight}
              onClick={() => void handleAddHighlight()}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-50 cursor-pointer"
            >
              {isSavingHighlight ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Plus className="w-3.5 h-3.5" />
              )}
              {tr("common.save", "Simpan", "Save")}
            </button>
          </div>
        </div>
      )}

      {/* Audio Availability / Error Notice */}
      {!hasAudio ? (
        <div className="flex items-center gap-2 rounded-xl bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800/60 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
          <Info className="w-4 h-4 shrink-0" />
          <span>
            {tr(
              "notulen.noAudio",
              "Audio tidak tersedia untuk rapat teks",
              "Audio is not available for text-only meetings"
            )}
          </span>
        </div>
      ) : (
        audioLoadError && (
          <div className="flex items-center gap-2 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/60 px-3 py-2 text-xs text-red-700 dark:text-red-300">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>
              {tr("notulen.audioError", "Gagal memuat berkas audio rapat.", "Could not load meeting audio file.")}
            </span>
          </div>
        )
      )}

      {/* Controls Bar */}
      <div className="rounded-xl bg-white dark:bg-slate-800/90 border border-gray-200 dark:border-slate-700 p-3 space-y-2.5 shadow-xs print:hidden">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={togglePlayPause}
              disabled={!hasAudio || audioLoadError}
              aria-label={
                isPlaying
                  ? tr("notulen.pause", "Jeda", "Pause")
                  : tr("notulen.play", "Putar", "Play")
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-700 disabled:bg-gray-200 dark:disabled:bg-slate-700 text-white disabled:text-gray-400 dark:disabled:text-slate-500 transition-colors cursor-pointer disabled:cursor-not-allowed shadow-xs"
            >
              {isPlaying ? (
                <>
                  <Pause className="w-3.5 h-3.5 fill-current" />
                  {tr("notulen.pause", "Jeda", "Pause")}
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5 fill-current" />
                  {tr("notulen.play", "Putar", "Play")}
                </>
              )}
            </button>

            <span className="text-xs font-mono font-semibold tabular-nums text-gray-700 dark:text-slate-200">
              {formatClockTime(currentTime)} / {formatClockTime(effectiveDuration)}
            </span>
          </div>

          {/* Speed Selector */}
          <div
            className="flex items-center gap-1 bg-gray-100 dark:bg-slate-900 p-1 rounded-xl border border-gray-200 dark:border-slate-700"
            role="group"
            aria-label={tr("notulen.speed", "Kecepatan", "Speed")}
          >
            {SPEED_OPTIONS.map((opt) => {
              const active = speed === opt;
              return (
                <button
                  key={opt}
                  type="button"
                  onClick={() => handleSpeedSelect(opt)}
                  className={`px-2 py-1 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                    active
                      ? "bg-blue-600 text-white shadow-xs"
                      : "text-gray-600 dark:text-slate-300 hover:bg-gray-200/70 dark:hover:bg-slate-800"
                  }`}
                >
                  {opt}x
                </button>
              );
            })}
          </div>
        </div>

        {/* Seek Range Bar */}
        <div className="flex items-center gap-2">
          <input
            type="range"
            min={0}
            max={seekMax}
            step={0.05}
            value={seekVal}
            onChange={handleSeekInput}
            disabled={!hasAudio || audioLoadError}
            aria-label={tr("notulen.seekAria", "Geser posisi audio rapat", "Seek meeting audio position")}
            className={styles.seekRange}
          />
        </div>
      </div>

      {/* M-08: Speaker Occupancy % Visualization */}
      {occupancyList.length > 0 && (
        <div className="rounded-xl bg-white dark:bg-slate-800/80 border border-gray-200 dark:border-slate-700 p-3 space-y-2">
          <button
            type="button"
            onClick={() => setShowOccupancy((v) => !v)}
            className="w-full flex items-center justify-between text-xs font-bold text-gray-700 dark:text-slate-200 cursor-pointer"
          >
            <span className="inline-flex items-center gap-1.5">
              <BarChart3 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              {tr("notulen.occupancyTitle", "Porsi Bicara Pembicara", "Speaker Occupancy")}
            </span>
            {showOccupancy ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>

          {showOccupancy && (
            <div className="space-y-2 pt-1">
              {occupancyList.map((occ) => {
                const idx = speakerColorIndex(occ.speaker);
                const pctWidth = Math.max(2, Math.min(100, occ.percent));
                return (
                  <div key={occ.speaker} className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-bold text-gray-800 dark:text-slate-100 truncate">
                        {occ.label}
                      </span>
                      <span className="text-gray-500 dark:text-slate-400 tabular-nums shrink-0">
                        <strong className="text-gray-800 dark:text-slate-100">
                          {occ.percent.toFixed(1)}%
                        </strong>{" "}
                        · {formatClockTime(occ.seconds)} · {occ.words}{" "}
                        {tr("notulen.wordsUnit", "kata", "words")}
                      </span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-gray-100 dark:bg-slate-900 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${SPEAKER_BAR_CLASSES[idx]}`}
                        style={{ width: `${pctWidth}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* M-06: Important Moments / Highlights & Slide Screenshots */}
      {sortedHighlights.length > 0 && (
        <div className="rounded-xl bg-white dark:bg-slate-800/80 border border-gray-200 dark:border-slate-700 p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-xs font-bold text-gray-700 dark:text-slate-200 flex items-center gap-1.5">
              <Bookmark className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              {tr("notulen.highlightsTitle", "Momen Penting & Sorotan", "Key Moments & Highlights")} (
              {sortedHighlights.length})
            </h4>
          </div>
          <div className="space-y-2">
            {sortedHighlights.map((hl) => (
              <div
                key={hl.id}
                className="flex items-start justify-between gap-2.5 rounded-lg bg-gray-50 dark:bg-slate-900/70 border border-gray-200 dark:border-slate-700/80 p-2"
              >
                <div className="flex items-start gap-2 min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => seekAndPlay(hl.sec)}
                    className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-mono font-bold tabular-nums bg-white dark:bg-slate-800 text-blue-700 dark:text-blue-300 border border-gray-200 dark:border-slate-700 hover:bg-blue-600 hover:text-white transition-colors shrink-0 cursor-pointer"
                  >
                    [{formatClockTime(hl.sec)}]
                  </button>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold border ${highlightTagClass(
                          hl.tag
                        )}`}
                      >
                        {hl.tag}
                      </span>
                      {hl.note && (
                        <span className="text-xs text-gray-800 dark:text-slate-100 leading-snug">
                          {hl.note}
                        </span>
                      )}
                    </div>
                    {hl.imagePath && (
                      <button
                        type="button"
                        onClick={() =>
                          setLightboxImage({
                            src: hl.imagePath || "",
                            caption: `[${formatClockTime(hl.sec)}] ${hl.tag}${hl.note ? ` — ${hl.note}` : ""}`,
                          })
                        }
                        aria-label={tr("notulen.enlargeSlide", "Perbesar tangkapan layar slide", "Enlarge slide screenshot")}
                        className="mt-1 inline-block rounded-lg overflow-hidden border border-gray-200 dark:border-slate-700 hover:ring-2 hover:ring-blue-500 transition-all cursor-pointer"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={hl.imagePath}
                          alt={hl.note || hl.tag}
                          className="h-16 w-28 object-cover"
                        />
                      </button>
                    )}
                  </div>
                </div>

                {canPersist && (
                  <button
                    type="button"
                    disabled={deletingHighlightId === hl.id}
                    onClick={() => void handleRemoveHighlight(hl.id)}
                    aria-label={tr("notulen.removeHighlight", "Hapus sorotan", "Remove highlight")}
                    className="p-1 rounded-md text-gray-400 dark:text-slate-500 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors shrink-0 cursor-pointer print:hidden"
                  >
                    {deletingHighlightId === hl.id ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Trash2 className="w-3.5 h-3.5" />
                    )}
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* M-03: Inline Summary Editor when in Edit Mode */}
      {isEditMode && canPersist && (
        <div className="rounded-xl bg-amber-50/60 dark:bg-amber-950/25 border border-amber-300 dark:border-amber-700/70 p-3 space-y-2.5 print:hidden">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label
              htmlFor={`notulen-summary-edit-${meetingId}`}
              className="text-xs font-bold text-amber-900 dark:text-amber-200 flex items-center gap-1.5"
            >
              <Pencil className="w-3.5 h-3.5" />
              {tr("notulen.editModeBanner", "Mode Edit Ringkasan & Transkrip", "Editing Summary & Transcript")}
            </label>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setIsEditMode(false)}
                className="px-2.5 py-1 rounded-lg text-xs font-semibold text-gray-600 dark:text-slate-300 hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
              >
                {tr("common.cancel", "Batal", "Cancel")}
              </button>
              <button
                type="button"
                disabled={isSavingEdits}
                onClick={() => void handleSaveEdits()}
                className="inline-flex items-center gap-1 px-3 py-1 rounded-lg text-xs font-bold bg-amber-600 hover:bg-amber-700 text-white disabled:opacity-50 cursor-pointer"
              >
                {isSavingEdits ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Save className="w-3.5 h-3.5" />
                )}
                {isSavingEdits
                  ? tr("common.saving", "Menyimpan…", "Saving…")
                  : tr("notulen.saveEdits", "Simpan Perubahan", "Save Changes")}
              </button>
            </div>
          </div>
          <textarea
            id={`notulen-summary-edit-${meetingId}`}
            value={draftSummary}
            onChange={(e) => setDraftSummary(e.target.value)}
            rows={4}
            placeholder={tr("notulen.summaryEditPh", "Ringkasan Markdown notulen...", "Meeting summary markdown...")}
            className="w-full rounded-lg bg-white dark:bg-slate-900 border border-amber-200 dark:border-slate-700 px-3 py-2 text-xs font-mono text-gray-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
          />
        </div>
      )}

      {/* Search Bar */}
      <div className="flex flex-wrap items-center gap-2 print:hidden">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 dark:text-slate-500" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setActiveMatchIdx(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && matchCount > 0) {
                e.preventDefault();
                jumpToMatch(safeActiveMatchIdx + (e.shiftKey ? -1 : 1));
              }
            }}
            placeholder={tr(
              "notulen.searchPlaceholder",
              "Cari perkataan di rekaman...",
              "Search spoken words..."
            )}
            className="w-full pl-9 pr-8 py-2 text-xs rounded-xl bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 text-gray-800 dark:text-slate-100 placeholder:text-gray-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
          {hasSearch && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery("");
                setFilterMatchesOnly(false);
                setActiveMatchIdx(0);
              }}
              aria-label={tr("notulen.clearSearch", "Bersihkan pencarian", "Clear search")}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 dark:text-slate-400 hover:text-gray-700 dark:hover:text-slate-200 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {hasSearch && (
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] font-semibold text-gray-600 dark:text-slate-300 tabular-nums px-1">
              {matchCount > 0
                ? `${safeActiveMatchIdx + 1}/${matchCount} ${tr("notulen.matchesFound", "cocok", "matches")}`
                : `0 ${tr("notulen.matchesFound", "cocok", "matches")}`}
            </span>
            <button
              type="button"
              onClick={() => jumpToMatch(safeActiveMatchIdx - 1)}
              disabled={matchCount === 0}
              title={tr("notulen.prevMatch", "Cocok sebelumnya", "Previous match")}
              aria-label={tr("notulen.prevMatch", "Cocok sebelumnya", "Previous match")}
              className="p-1.5 rounded-lg border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-gray-600 dark:text-slate-300 hover:bg-gray-100 dark:hover:bg-slate-700 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
            >
              <ChevronUp className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => jumpToMatch(safeActiveMatchIdx + 1)}
              disabled={matchCount === 0}
              title={tr("notulen.nextMatch", "Cocok berikutnya", "Next match")}
              aria-label={tr("notulen.nextMatch", "Cocok berikutnya", "Next match")}
              className="p-1.5 rounded-lg border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-gray-600 dark:text-slate-300 hover:bg-gray-100 dark:hover:bg-slate-700 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
            >
              <ChevronDown className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setFilterMatchesOnly((v) => !v)}
              className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                filterMatchesOnly
                  ? "bg-amber-500 text-white border-amber-500"
                  : "bg-white dark:bg-slate-800 text-gray-600 dark:text-slate-300 border-gray-200 dark:border-slate-700 hover:bg-gray-100 dark:hover:bg-slate-700"
              }`}
            >
              {tr("notulen.filterMatches", "Hanya yang cocok", "Matches only")}
            </button>
          </div>
        )}
      </div>

      {/* Interactive Karaoke Word-by-Word Transcript (or Inline Segment Editor) */}
      <div
        className={`${maxTranscriptHeightClass} overflow-y-auto space-y-2 pr-1 custom-scrollbar`}
      >
        {segments.length === 0 ? (
          <p className="text-xs text-gray-500 dark:text-slate-400 italic py-4 text-center">
            {tr("notulen.emptyTranscript", "Transkrip belum tersedia.", "Transcript is not available yet.")}
          </p>
        ) : visibleSegments.length === 0 ? (
          <p className="text-xs text-gray-500 dark:text-slate-400 italic py-4 text-center">
            {tr(
              "notulen.noMatches",
              "Kata tidak ditemukan di transkrip.",
              "No spoken words matched your search."
            )}
          </p>
        ) : (
          visibleSegments.map((seg) => {
            const isSegmentActive =
              (isPlaying || hasActivated || currentTime > 0) &&
              currentTime >= seg.start - 0.05 &&
              currentTime <= seg.end + 0.12;
            const isSegmentMatched = hasSearch && searchAnalysis.matchedSegmentIds.has(seg.id);

            const hasSpeaker = seg.speaker !== null && seg.speaker !== undefined;
            const speakerLabel = hasSpeaker
              ? resolveClientSpeakerLabel(seg.speaker, record.speakerLabels, speakerWord)
              : record.speakerLabels?.["0"]?.trim() || null;
            const speakerBadgeClass = hasSpeaker
              ? SPEAKER_BADGE_CLASSES[speakerColorIndex(seg.speaker)]
              : SPEAKER_BADGE_CLASSES[0];

            return (
              <div
                key={seg.id}
                className={`rounded-xl border p-3 transition-colors ${
                  isSegmentActive
                    ? "bg-blue-50/70 dark:bg-blue-950/35 border-blue-300 dark:border-blue-700"
                    : isSegmentMatched
                    ? "bg-amber-50/50 dark:bg-amber-950/20 border-amber-300 dark:border-amber-700/70"
                    : "bg-white dark:bg-slate-800/60 border-gray-200 dark:border-slate-700/80"
                }`}
              >
                <div className="flex flex-wrap items-center gap-2 mb-1.5">
                  <button
                    type="button"
                    onClick={() => seekAndPlay(seg.start)}
                    title={`${tr("notulen.jumpToTime", "Putar dari", "Play from")} ${formatClockTime(
                      seg.start
                    )}`}
                    className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-mono font-bold tabular-nums bg-gray-100 dark:bg-slate-900 text-blue-700 dark:text-blue-300 border border-gray-200 dark:border-slate-700 hover:bg-blue-600 hover:text-white dark:hover:bg-blue-600 dark:hover:text-white transition-colors cursor-pointer"
                  >
                    [{formatClockTime(seg.start)}]
                  </button>

                  {speakerLabel && (
                    <button
                      type="button"
                      onClick={() => {
                        if (canPersist) openSpeakerRename();
                      }}
                      title={
                        canPersist
                          ? tr("notulen.clickToRenameSpeaker", "Klik untuk ganti nama pembicara", "Click to rename speaker")
                          : undefined
                      }
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold border transition-opacity ${speakerBadgeClass} ${
                        canPersist ? "hover:opacity-80 cursor-pointer" : ""
                      }`}
                    >
                      <User className="w-3 h-3" />
                      {speakerLabel}
                    </button>
                  )}
                </div>

                {isEditMode ? (
                  <textarea
                    value={draftSegmentTexts[seg.id] ?? seg.text}
                    onChange={(e) =>
                      setDraftSegmentTexts((prev) => ({ ...prev, [seg.id]: e.target.value }))
                    }
                    rows={2}
                    aria-label={`${tr("notulen.editSegmentAria", "Edit segmen pada", "Edit segment at")} ${formatClockTime(
                      seg.start
                    )}`}
                    className="w-full rounded-lg bg-gray-50 dark:bg-slate-900 border border-gray-200 dark:border-slate-700 px-2.5 py-1.5 text-[13px] text-gray-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                ) : (
                  <div className="text-[13px] leading-relaxed text-gray-800 dark:text-slate-100 flex flex-wrap gap-x-1 gap-y-0.5">
                    {seg.words.map((word, wIdx) => {
                      const key = `${seg.id}:${wIdx}`;
                      const isActiveWord =
                        (isPlaying || hasActivated || currentTime > 0) &&
                        currentTime >= word.s - 0.04 &&
                        currentTime <= word.e + 0.08;
                      const isSearchMatch = hasSearch && searchAnalysis.matchedWordKeys.has(key);
                      const isFocusedMatch =
                        isSearchMatch &&
                        matchCount > 0 &&
                        searchAnalysis.matchAnchors[safeActiveMatchIdx]?.key === key;

                      return (
                        <button
                          key={key}
                          ref={(el) => {
                            if (el) wordRefs.current.set(key, el);
                            else wordRefs.current.delete(key);
                          }}
                          type="button"
                          onClick={() => seekAndPlay(Math.max(0, word.s - 0.08))}
                          title={`${formatClockTime(word.s)}`}
                          className={`inline rounded px-1 py-0.5 -mx-0.5 text-left transition-colors cursor-pointer ${
                            isActiveWord && isSearchMatch
                              ? "bg-blue-600 text-white font-semibold underline decoration-amber-300 decoration-2 underline-offset-2 shadow-xs"
                              : isActiveWord
                              ? "bg-blue-600 text-white font-semibold shadow-xs"
                              : isFocusedMatch
                              ? "bg-amber-300 dark:bg-amber-500/60 text-amber-950 dark:text-white font-semibold underline decoration-amber-600 dark:decoration-amber-200 decoration-2 underline-offset-2 ring-1 ring-amber-500"
                              : isSearchMatch
                              ? "bg-amber-200/80 dark:bg-amber-500/35 text-amber-950 dark:text-amber-100 underline decoration-amber-500 decoration-2 underline-offset-2"
                              : "hover:bg-blue-100/80 dark:hover:bg-blue-900/50 hover:text-blue-800 dark:hover:text-blue-200"
                          }`}
                        >
                          {word.w}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* M-06: Lightbox Modal for Highlight Slide Screenshots */}
      {lightboxImage && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={lightboxImage.caption}
          onClick={() => setLightboxImage(null)}
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-w-4xl w-full rounded-2xl bg-white dark:bg-slate-900 border border-gray-200 dark:border-slate-700 overflow-hidden shadow-2xl"
          >
            <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-b border-gray-200 dark:border-slate-800">
              <p className="text-xs font-bold text-gray-800 dark:text-slate-100 truncate">
                {lightboxImage.caption}
              </p>
              <button
                type="button"
                onClick={() => setLightboxImage(null)}
                aria-label={tr("common.close", "Tutup", "Close")}
                className="p-1.5 rounded-lg text-gray-500 dark:text-slate-400 hover:bg-gray-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 bg-gray-100 dark:bg-slate-950 flex items-center justify-center max-h-[80vh] overflow-auto">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={lightboxImage.src}
                alt={lightboxImage.caption}
                className="max-h-[74vh] w-auto rounded-lg object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function NotulenPlayer(props: NotulenPlayerProps) {
  return <NotulenPlayerInner key={`${props.record.id}:${props.record.audioUrl}`} {...props} />;
}
