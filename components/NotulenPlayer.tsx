"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ChevronDown,
  ChevronUp,
  Headphones,
  Info,
  Mic,
  Pause,
  Play,
  Search,
  Sparkles,
  User,
  X,
} from "lucide-react";
import { type Lang, useAppPrefs } from "@/components/AppPreferencesProvider";
import type { NotulenRecord, NotulenSegment, NotulenWord } from "@/lib/meeting-store";
import styles from "@/components/NotulenPlayer.module.css";

export type { NotulenWord, NotulenSegment, NotulenRecord };

interface NotulenPlayerProps {
  record: NotulenRecord;
  lang?: Lang;
  className?: string;
  maxTranscriptHeightClass?: string;
}

const SPEED_OPTIONS = [1, 1.25, 1.5, 2] as const;

const SPEAKER_BADGE_CLASSES = [
  "bg-blue-100 dark:bg-blue-950/70 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800/70",
  "bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/70",
  "bg-violet-100 dark:bg-violet-950/70 text-violet-700 dark:text-violet-300 border-violet-200 dark:border-violet-800/70",
  "bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800/70",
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

function NotulenPlayerInner({
  record,
  lang: langProp,
  className = "",
  maxTranscriptHeightClass = "max-h-72",
}: NotulenPlayerProps) {
  const { lang: ctxLang, t } = useAppPrefs();
  const lang = langProp ?? ctxLang;

  const tr = useCallback(
    (key: string, idText: string, enText: string) =>
      t(key, lang === "en" ? enText : idText),
    [lang, t]
  );

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const pendingSeekRef = useRef<number | null>(null);
  const wordRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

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
        // Multi-word phrase matching across consecutive words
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

        // Also match segment text fallback if tokenization split punctuation differently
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

      {/* Top Row: Mode badge + Source + Click Hint */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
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
          {record.sourceTitle && (
            <span className="text-[11px] font-medium text-gray-500 dark:text-slate-400 truncate max-w-[220px]">
              {record.sourceTitle}
            </span>
          )}
        </div>

        <span className="text-[11px] text-gray-500 dark:text-slate-400">
          {tr(
            "notulen.clickWordHint",
            "Klik kata atau cap waktu mana saja untuk langsung memutar bagian tersebut.",
            "Click any word or timestamp to jump straight to that moment."
          )}
        </span>
      </div>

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
      <div className="rounded-xl bg-white dark:bg-slate-800/90 border border-gray-200 dark:border-slate-700 p-3 space-y-2.5 shadow-xs">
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

      {/* Search Bar */}
      <div className="flex flex-wrap items-center gap-2">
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

      {/* Interactive Karaoke Word-by-Word Transcript */}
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

            const speakerLabel =
              seg.speaker !== null && seg.speaker !== undefined
                ? `${tr("notulen.speaker", "Speaker", "Speaker")} ${seg.speaker + 1}`
                : null;
            const speakerBadgeClass =
              seg.speaker !== null && seg.speaker !== undefined
                ? SPEAKER_BADGE_CLASSES[Math.abs(seg.speaker) % SPEAKER_BADGE_CLASSES.length]
                : "";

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
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold border ${speakerBadgeClass}`}
                    >
                      <User className="w-3 h-3" />
                      {speakerLabel}
                    </span>
                  )}
                </div>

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
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

export default function NotulenPlayer(props: NotulenPlayerProps) {
  return <NotulenPlayerInner key={`${props.record.id}:${props.record.audioUrl}`} {...props} />;
}
