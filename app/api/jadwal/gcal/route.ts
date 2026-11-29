import fs from "node:fs";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUserId } from "@/lib/session";
import {
  createGoogleCalendarEvent,
  hasCalendarScope,
  listGoogleCalendarEvents,
} from "@/lib/google-workspace";

type CachedGcalItem = {
  id?: string;
  date?: string;
  startDate?: string;
  endDate?: string;
  at?: string;
  endAt?: string;
  startIso?: string;
  endIso?: string;
  allDay?: boolean;
  title?: string;
  source?: string;
  tanggalMerah?: boolean;
  rrule?: string;
  htmlLink?: string;
};

type GcalConfigFile = {
  enableNasional?: boolean;
  enableInternasional?: boolean;
  icsUrl?: string;
};

type GcalCacheFile = {
  holidayTs?: number;
  nasional?: CachedGcalItem[];
  internasional?: CachedGcalItem[];
  icsTs?: number;
  icsEvents?: CachedGcalItem[];
  oauthMonths?: Record<string, { ts?: number; events?: CachedGcalItem[] }>;
  [key: string]: unknown;
};

type GcalEventOut = {
  id: string;
  title: string;
  startDate: string;
  endDate: string;
  startIso: string;
  endIso: string;
  allDay: boolean;
  source: string;
  htmlLink?: string;
};

type GcalHolidayOut = {
  id: string;
  title: string;
  startDate: string;
  endDate: string;
  tanggalMerah: boolean;
  source: "nasional" | "internasional";
};

type ParsedIcsTime = {
  date: string;
  at: string;
  allDay: boolean;
};

const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_ICS_BYTES = 5 * 1024 * 1024;
const MAX_POST_BODY_BYTES = 64 * 1024;
const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, private",
  Pragma: "no-cache",
};

const inflightIcsRefresh = new Map<string, Promise<CachedGcalItem[] | null>>();

function isValidYmd(v: unknown): v is string {
  return typeof v === "string" && YMD_RE.test(v);
}

function formatYmdLocal(d: Date): string {
  return (
    d.getFullYear() +
    "-" +
    String(d.getMonth() + 1).padStart(2, "0") +
    "-" +
    String(d.getDate()).padStart(2, "0")
  );
}

function formatYmdJakarta(d: Date): string {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Jakarta",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(d);
    const map: Record<string, string> = {};
    for (const p of parts) {
      if (p.type !== "literal") map[p.type] = p.value;
    }
    if (map.year && map.month && map.day) {
      return `${map.year}-${map.month}-${map.day}`;
    }
  } catch {
    // Fall back to process local date
  }
  return formatYmdLocal(d);
}

function subtractOneDayYmd(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return ymd;
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0));
  dt.setUTCDate(dt.getUTCDate() - 1);
  return dt.toISOString().slice(0, 10);
}

function shiftYmdYear(ymd: string, yearDiff: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return ymd;
  const newY = Number(m[1]) + yearDiff;
  const mo = Number(m[2]);
  let da = Number(m[3]);
  if (mo === 2 && da === 29) {
    const isLeap = (newY % 4 === 0 && newY % 100 !== 0) || newY % 400 === 0;
    if (!isLeap) da = 28;
  }
  return `${String(newY).padStart(4, "0")}-${m[2]}-${String(da).padStart(2, "0")}`;
}

function shiftIsoYear(iso: string, yearDiff: number): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const newY = d.getUTCFullYear() + yearDiff;
  if (d.getUTCMonth() === 1 && d.getUTCDate() === 29) {
    const isLeap = (newY % 4 === 0 && newY % 100 !== 0) || newY % 400 === 0;
    if (!isLeap) d.setUTCMonth(1, 28);
  }
  d.setUTCFullYear(newY);
  return d.toISOString();
}

function tzWallToDate(
  y: number,
  mo: number,
  da: number,
  hh: number,
  mm: number,
  ss: number,
  tzId: string,
): Date {
  try {
    const utcGuess = Date.UTC(y, mo - 1, da, hh, mm, ss);
    const dtf = new Intl.DateTimeFormat("en-CA", {
      timeZone: tzId,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    const getWallUtc = (ms: number): number => {
      const parts = dtf.formatToParts(new Date(ms));
      const map: Record<string, number> = {};
      for (const p of parts) {
        if (p.type !== "literal") map[p.type] = Number(p.value);
      }
      return Date.UTC(map.year, map.month - 1, map.day, map.hour % 24, map.minute, map.second);
    };
    const offset1 = getWallUtc(utcGuess) - utcGuess;
    let exact = utcGuess - offset1;
    const offset2 = getWallUtc(exact) - exact;
    if (offset2 !== offset1) exact = utcGuess - offset2;
    return new Date(exact);
  } catch {
    return new Date(y, mo - 1, da, hh, mm, ss);
  }
}

function unescapeIcs(s: string): string {
  return String(s || "")
    .replace(/\\n/gi, " ")
    .replace(/\\,/g, ",")
    .replace(/\\;/g, ";")
    .replace(/\\\\/g, "\\")
    .trim();
}

function parseIcsDateTime(nilaiRaw: string, keyRaw = ""): ParsedIcsTime | null {
  const val = String(nilaiRaw || "").trim();
  if (/^\d{8}$/.test(val)) {
    const y = val.slice(0, 4);
    const m = val.slice(4, 6);
    const d = val.slice(6, 8);
    return { date: `${y}-${m}-${d}`, at: "", allDay: true };
  }
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/.exec(val);
  if (!m) return null;
  const [, y, mo, da, hh, mm, ss, isUtc] = m;
  const tzMatch = /;TZID=([^;:]+)/i.exec(keyRaw);
  const tzId = tzMatch ? tzMatch[1].replace(/^"|"$/g, "").trim() : "";
  let dt: Date;
  if (isUtc) {
    dt = new Date(
      Date.UTC(Number(y), Number(mo) - 1, Number(da), Number(hh), Number(mm), Number(ss)),
    );
  } else if (tzId) {
    dt = tzWallToDate(Number(y), Number(mo), Number(da), Number(hh), Number(mm), Number(ss), tzId);
  } else {
    dt = new Date(Number(y), Number(mo) - 1, Number(da), Number(hh), Number(mm), Number(ss));
  }
  if (Number.isNaN(dt.getTime())) return null;
  return { date: formatYmdLocal(dt), at: dt.toISOString(), allDay: false };
}

function parseIcsText(icsRaw: string, sourceTag: string): CachedGcalItem[] {
  const unfolded = String(icsRaw || "").replace(/\r?\n[ \t]/g, "");
  const lines = unfolded.split(/\r?\n/);
  const results: CachedGcalItem[] = [];
  let cur: {
    summary?: string;
    desc?: string;
    uid?: string;
    status?: string;
    rrule?: string;
    start?: ParsedIcsTime | null;
    end?: ParsedIcsTime | null;
  } | null = null;

  for (const line of lines) {
    if (line === "BEGIN:VEVENT") {
      cur = {};
      continue;
    }
    if (line === "END:VEVENT") {
      if (cur && cur.start && cur.summary && cur.status !== "CANCELLED") {
        let endDate = cur.start.date;
        let endAt = "";
        if (cur.start.allDay) {
          if (cur.end?.date) {
            endDate = subtractOneDayYmd(cur.end.date);
            if (endDate < cur.start.date) endDate = cur.start.date;
          }
        } else {
          endDate = cur.end?.date || cur.start.date;
          if (endDate < cur.start.date) endDate = cur.start.date;
          endAt = cur.end?.at || "";
        }

        const item: CachedGcalItem = {
          id: `${sourceTag}:${cur.uid || `${cur.start.date}:${cur.summary}`}`,
          date: cur.start.date,
          endDate,
          at: cur.start.at,
          endAt,
          allDay: cur.start.allDay,
          title: cur.summary,
          tanggalMerah: false,
          rrule: cur.rrule || "",
          source: sourceTag,
        };
        results.push(item);

        if (/FREQ=YEARLY/i.test(item.rrule || "")) {
          const startYr = Number(cur.start.date.slice(0, 4));
          for (const yr of [2025, 2026, 2027, 2028]) {
            const yearDiff = yr - startYr;
            const targetDate = shiftYmdYear(cur.start.date, yearDiff);
            if (targetDate !== cur.start.date) {
              let targetEndDate = shiftYmdYear(endDate, yearDiff);
              if (targetEndDate < targetDate) targetEndDate = targetDate;
              results.push({
                ...item,
                id: `${item.id}:${yr}`,
                date: targetDate,
                endDate: targetEndDate,
                at: item.at ? shiftIsoYear(item.at, yearDiff) : "",
                endAt: item.endAt ? shiftIsoYear(item.endAt, yearDiff) : "",
              });
            }
          }
        }
      }
      cur = null;
      continue;
    }
    if (!cur) continue;
    const sep = line.indexOf(":");
    if (sep < 0) continue;
    const rawKeyPart = line.slice(0, sep);
    const keyUpper = rawKeyPart.toUpperCase();
    const valPart = line.slice(sep + 1);
    const prop = keyUpper.split(";")[0];

    if (prop === "SUMMARY") cur.summary = unescapeIcs(valPart);
    else if (prop === "DESCRIPTION") cur.desc = unescapeIcs(valPart);
    else if (prop === "UID") cur.uid = valPart.trim();
    else if (prop === "STATUS") cur.status = valPart.trim().toUpperCase();
    else if (prop === "RRULE") cur.rrule = valPart.trim();
    else if (prop === "DTSTART") cur.start = parseIcsDateTime(valPart, rawKeyPart);
    else if (prop === "DTEND") cur.end = parseIcsDateTime(valPart, rawKeyPart);
  }
  return results;
}

function gcalUserPaths(dir: string, userId: string) {
  const safe = String(userId || "")
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .slice(0, 80);
  return {
    cfgPath: path.join(dir, `gcal-config.${safe}.json`),
    cachePath: path.join(dir, `gcal-cache.${safe}.json`),
  };
}

function findNewestGcalDir(): string | null {
  const candidates: string[] = [];
  if (process.env.LOCAL_CACHE_DIR?.trim()) {
    candidates.push(path.dirname(process.env.LOCAL_CACHE_DIR.trim()));
  }
  if (process.env.APPDATA?.trim()) {
    candidates.push(path.join(process.env.APPDATA.trim(), "LockIn"));
    candidates.push(path.join(process.env.APPDATA.trim(), "lockin-mvp"));
  }

  const dirs = Array.from(new Set(candidates.map((d) => path.resolve(d))));
  let bestDir: string | null = null;
  let bestMtime = 0;

  for (const dir of dirs) {
    const names = ["gcal-cache.json", "gcal-config.json"];
    try {
      for (const entry of fs.readdirSync(dir)) {
        if (/^gcal-(cache|config)\..+\.json$/.test(entry)) names.push(entry);
      }
    } catch {
      // Directory may not exist or be unreadable
    }
    for (const fileName of names) {
      const p = path.join(dir, fileName);
      try {
        if (!fs.existsSync(p)) continue;
        const st = fs.statSync(p);
        if (st.mtimeMs > bestMtime) {
          bestMtime = st.mtimeMs;
          bestDir = dir;
        }
      } catch {
        // Ignore unreadable paths
      }
    }
  }
  return bestDir;
}

function isLocalDesktopContext(req: NextRequest): boolean {
  if (process.env.LOCKIN_MULTI_TENANT === "1") return false;
  if (process.env.LOCAL_CACHE_DIR?.trim()) return true;
  const forwardedHost = req.headers.get("x-forwarded-host")?.split(",")[0]?.trim().toLowerCase();
  if (
    forwardedHost &&
    !forwardedHost.startsWith("127.0.0.1") &&
    !forwardedHost.startsWith("localhost")
  ) {
    return false;
  }
  const host = req.nextUrl.hostname.toLowerCase();
  return host === "127.0.0.1" || host === "localhost" || host === "::1";
}

function validateGoogleIcsUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return null;
    if (parsed.username || parsed.password) return null;
    if (parsed.port && parsed.port !== "443") return null;
    if (parsed.hostname.toLowerCase() !== "calendar.google.com") return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/** Reads an external HTTP response body up to maxBytes to prevent unbounded memory growth. */
async function readTextWithByteLimit(
  body: ReadableStream<Uint8Array> | null,
  headers: Headers,
  maxBytes: number,
): Promise<string | null> {
  const rawLen = headers.get("content-length");
  if (rawLen) {
    const declared = Number(rawLen);
    if (Number.isFinite(declared) && declared > maxBytes) {
      if (body) await body.cancel().catch(() => {});
      return null;
    }
  }

  if (!body) return "";
  const reader = body.getReader();
  const chunks: Buffer[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
    }
  } finally {
    reader.releaseLock();
  }

  return Buffer.concat(chunks, totalBytes).toString("utf8");
}

function writeJsonAtomic(filePath: string, payload: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  const json = JSON.stringify(payload);
  fs.writeFileSync(tmpPath, json, { encoding: "utf8" });
  try {
    fs.renameSync(tmpPath, filePath);
  } catch {
    fs.writeFileSync(filePath, json, { encoding: "utf8" });
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      // Ignore cleanup failure
    }
  }
}

async function refreshAndCacheIcs(
  icsUrl: string,
  cachePath: string,
  rawCache: GcalCacheFile,
): Promise<CachedGcalItem[] | null> {
  const existing = inflightIcsRefresh.get(cachePath);
  if (existing) return existing;

  const task = (async (): Promise<CachedGcalItem[] | null> => {
    try {
      const res = await fetch(icsUrl, {
        redirect: "error",
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) return null;

      const text = await readTextWithByteLimit(res.body, res.headers, MAX_ICS_BYTES);
      if (!text || !text.includes("BEGIN:VCALENDAR")) return null;

      const parsedEvents = parseIcsText(text, "gcal-ics");
      const nextCache: GcalCacheFile = {
        ...rawCache,
        icsEvents: parsedEvents,
        icsTs: Date.now(),
      };
      try {
        writeJsonAtomic(cachePath, nextCache);
      } catch {
        // Non-fatal if cache write fails; still return freshly parsed events
      }
      return parsedEvents;
    } catch {
      return null;
    } finally {
      inflightIcsRefresh.delete(cachePath);
    }
  })();

  inflightIcsRefresh.set(cachePath, task);
  return task;
}

function normalizeTimedIso(raw: unknown, dateHint: string): string {
  if (typeof raw !== "string") return "";
  const val = raw.trim();
  if (!val) return "";
  if (val.includes("T")) {
    const ms = Date.parse(val);
    return Number.isNaN(ms) ? "" : val;
  }
  if (/^\d{2}:\d{2}$/.test(val)) {
    const candidate = `${dateHint}T${val}:00`;
    return Number.isNaN(Date.parse(candidate)) ? "" : candidate;
  }
  if (/^\d{2}:\d{2}:\d{2}$/.test(val)) {
    const candidate = `${dateHint}T${val}`;
    return Number.isNaN(Date.parse(candidate)) ? "" : candidate;
  }
  return "";
}

function resolveCalendarRange(req: NextRequest): { timeMinIso: string; timeMaxIso: string } {
  const nowMs = Date.now();
  const defaultMinMs = nowMs - 30 * 86_400_000;
  const defaultMaxMs = nowMs + 90 * 86_400_000;

  const rawMin = req.nextUrl.searchParams.get("timeMin");
  const rawMax = req.nextUrl.searchParams.get("timeMax");
  const parsedMinMs = rawMin ? Date.parse(rawMin) : Number.NaN;
  const parsedMaxMs = rawMax ? Date.parse(rawMax) : Number.NaN;

  const minMs = !Number.isNaN(parsedMinMs) ? parsedMinMs : defaultMinMs;
  const maxMs =
    !Number.isNaN(parsedMaxMs) && parsedMaxMs > minMs
      ? parsedMaxMs
      : Math.max(defaultMaxMs, minMs + 120 * 86_400_000);

  return {
    timeMinIso: new Date(minMs).toISOString(),
    timeMaxIso: new Date(maxMs).toISOString(),
  };
}

export async function GET(req: NextRequest) {
  const userId = await getSessionUserId();
  if (!userId) {
    return NextResponse.json(
      { error: "Anda belum login!" },
      { status: 401, headers: NO_STORE_HEADERS },
    );
  }

  const localDesktopAllowed = isLocalDesktopContext(req);
  const gcalDir = findNewestGcalDir();

  let enableNasional = true;
  let enableInternasional = true;
  let icsUrl = "";
  let rawCache: GcalCacheFile = {};

  if (gcalDir) {
    const { cfgPath, cachePath } = gcalUserPaths(gcalDir, userId);
    const legacyCfgPath = path.join(gcalDir, "gcal-config.json");
    const readCfgPath = fs.existsSync(cfgPath) ? cfgPath : legacyCfgPath;

    try {
      if (fs.existsSync(readCfgPath)) {
        const cfg = JSON.parse(fs.readFileSync(readCfgPath, "utf8")) as GcalConfigFile;
        if (typeof cfg?.enableNasional === "boolean") enableNasional = cfg.enableNasional;
        if (typeof cfg?.enableInternasional === "boolean") {
          enableInternasional = cfg.enableInternasional;
        }
        if (localDesktopAllowed && typeof cfg?.icsUrl === "string") {
          icsUrl = cfg.icsUrl.trim();
        }
      }
    } catch {
      // Ignore unreadable/malformed config
    }

    try {
      if (fs.existsSync(cachePath)) {
        const parsed = JSON.parse(fs.readFileSync(cachePath, "utf8"));
        if (parsed && typeof parsed === "object") {
          rawCache = parsed as GcalCacheFile;
        }
      }
    } catch {
      rawCache = {};
    }
  }

  const conn = await prisma.googleConnection
    .findUnique({
      where: { userId },
      select: { scopes: true },
    })
    .catch(() => null);
  const oauthConnected = Boolean(conn);
  const calendarScopeGranted = Boolean(conn && hasCalendarScope(conn.scopes));

  const { timeMinIso, timeMaxIso } = resolveCalendarRange(req);
  const liveOauthPromise = calendarScopeGranted
    ? listGoogleCalendarEvents(userId, timeMinIso, timeMaxIso).catch(() => [])
    : Promise.resolve([]);

  let icsList: CachedGcalItem[] = [];
  if (localDesktopAllowed && gcalDir) {
    const { cachePath } = gcalUserPaths(gcalDir, userId);
    icsList = Array.isArray(rawCache.icsEvents) ? rawCache.icsEvents : [];
    const safeIcsUrl = validateGoogleIcsUrl(icsUrl);
    const needsIcsRefresh =
      Boolean(safeIcsUrl) &&
      (icsList.length === 0 || icsList.some((x) => !x || !isValidYmd(x.endDate)));

    if (needsIcsRefresh && safeIcsUrl) {
      const refreshed = await refreshAndCacheIcs(safeIcsUrl, cachePath, rawCache);
      if (refreshed) {
        icsList = refreshed;
      }
    }
  }

  try {
    const liveOauthEvents = await liveOauthPromise;

    const collected: CachedGcalItem[] = [
      ...liveOauthEvents.map((ev) => ({
        id: ev.id,
        date: ev.startDate,
        startDate: ev.startDate,
        endDate: ev.endDate,
        startIso: ev.startIso,
        endIso: ev.endIso,
        at: ev.startIso,
        endAt: ev.endIso,
        allDay: ev.allDay,
        title: ev.title,
        source: ev.source,
        htmlLink: ev.htmlLink,
      })),
    ];

    if (localDesktopAllowed) {
      if (rawCache.oauthMonths && typeof rawCache.oauthMonths === "object") {
        for (const bucket of Object.values(rawCache.oauthMonths)) {
          if (Array.isArray(bucket?.events)) {
            collected.push(...bucket.events);
          }
        }
      }
      collected.push(...icsList);
    }

    const seenIds = new Set<string>();
    const seenContent = new Set<string>();
    const events: GcalEventOut[] = [];

    for (const item of collected) {
      if (!item) continue;
      const startDate = isValidYmd(item.startDate)
        ? item.startDate
        : isValidYmd(item.date)
          ? item.date
          : "";
      if (!startDate) continue;
      const title = String(item.title || "").trim();
      if (!title) continue;

      const endDate =
        isValidYmd(item.endDate) && item.endDate >= startDate ? item.endDate : startDate;

      let startIso = "";
      let endIso = "";
      let allDay = Boolean(item.allDay);

      if (!allDay) {
        startIso = normalizeTimedIso(item.startIso || item.at, startDate);
        if (!startIso) {
          allDay = true;
        } else {
          endIso = normalizeTimedIso(item.endIso || item.endAt, endDate);
          const startMs = Date.parse(startIso);
          if (!endIso || Date.parse(endIso) < startMs) {
            endIso = new Date(startMs + 3600_000).toISOString();
          }
        }
      }

      const id = String(item.id || `gcal:${startDate}:${title}`);
      const contentKey = `${startDate}|${endDate}|${allDay ? "allday" : startIso}|${title.toLowerCase()}`;
      if ((id.startsWith("gcal:") && seenIds.has(id)) || seenContent.has(contentKey)) {
        continue;
      }
      seenIds.add(id);
      seenContent.add(contentKey);

      events.push({
        id,
        title,
        startDate,
        endDate,
        startIso,
        endIso,
        allDay,
        source: String(item.source || "gcal-ics"),
        ...(typeof item.htmlLink === "string" && item.htmlLink ? { htmlLink: item.htmlLink } : {}),
      });
    }

    const holidays: GcalHolidayOut[] = [];
    const seenHolidays = new Set<string>();
    const appendHolidays = (list: unknown, source: "nasional" | "internasional") => {
      if (!Array.isArray(list)) return;
      for (const rawItem of list) {
        const item = rawItem as CachedGcalItem;
        if (!item || !isValidYmd(item.date)) continue;
        const title = String(item.title || "").trim();
        if (!title) continue;
        const startDate = item.date;
        const endDate =
          isValidYmd(item.endDate) && item.endDate >= startDate ? item.endDate : startDate;
        const dedupKey = `${source}|${startDate}|${endDate}|${title.toLowerCase()}`;
        if (seenHolidays.has(dedupKey)) continue;
        seenHolidays.add(dedupKey);
        holidays.push({
          id: String(item.id || `${source}:${startDate}:${title}`),
          title,
          startDate,
          endDate,
          tanggalMerah: source === "nasional" ? Boolean(item.tanggalMerah) : false,
          source,
        });
      }
    };

    if (enableNasional) appendHolidays(rawCache.nasional, "nasional");
    if (enableInternasional) appendHolidays(rawCache.internasional, "internasional");

    return NextResponse.json(
      {
        events,
        holidays,
        oauthConnected,
        hasCalendarScope: calendarScopeGranted,
      },
      { headers: NO_STORE_HEADERS },
    );
  } catch {
    return NextResponse.json(
      {
        events: [],
        holidays: [],
        oauthConnected,
        hasCalendarScope: calendarScopeGranted,
      },
      { headers: NO_STORE_HEADERS },
    );
  }
}

export async function POST(req: NextRequest) {
  const userId = await getSessionUserId();
  if (!userId) {
    return NextResponse.json(
      { ok: false, error: "Anda belum login!" },
      { status: 401, headers: NO_STORE_HEADERS },
    );
  }

  const rawText = await readTextWithByteLimit(req.body, req.headers, MAX_POST_BODY_BYTES);
  if (rawText === null) {
    return NextResponse.json(
      { ok: false, error: "Payload terlalu besar." },
      { status: 413, headers: NO_STORE_HEADERS },
    );
  }

  let body: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(rawText || "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return NextResponse.json(
        { ok: false, error: "Format body JSON tidak valid." },
        { status: 400, headers: NO_STORE_HEADERS },
      );
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { ok: false, error: "Format body JSON tidak valid." },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const title = typeof body.title === "string" ? body.title.trim().slice(0, 250) : "";
  if (!title) {
    return NextResponse.json(
      { ok: false, error: "Judul acara tidak boleh kosong." },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const rawStartIso =
    typeof body.startIso === "string"
      ? body.startIso.trim()
      : typeof body.dueDate === "string"
        ? body.dueDate.trim()
        : typeof body.fromDate === "string"
          ? body.fromDate.trim()
          : "";
  const rawEndIso =
    typeof body.endIso === "string"
      ? body.endIso.trim()
      : typeof body.toDate === "string"
        ? body.toDate.trim()
        : "";

  const startIso = rawStartIso && !Number.isNaN(Date.parse(rawStartIso)) ? rawStartIso : "";
  const endIso = rawEndIso && !Number.isNaN(Date.parse(rawEndIso)) ? rawEndIso : "";

  const rawStartDate =
    typeof body.startDate === "string"
      ? body.startDate.trim()
      : typeof body.date === "string"
        ? body.date.trim()
        : "";
  const startDate = isValidYmd(rawStartDate)
    ? rawStartDate
    : startIso
      ? formatYmdJakarta(new Date(startIso))
      : "";

  if (!isValidYmd(startDate) && !startIso) {
    return NextResponse.json(
      { ok: false, error: "Tanggal atau waktu mulai acara tidak valid." },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const rawEndDate = typeof body.endDate === "string" ? body.endDate.trim() : "";
  const endDate =
    isValidYmd(rawEndDate) && (!startDate || rawEndDate >= startDate) ? rawEndDate : undefined;
  const allDay = typeof body.allDay === "boolean" ? body.allDay : !startIso;
  const description =
    typeof body.description === "string"
      ? body.description.trim().slice(0, 4000)
      : typeof body.note === "string"
        ? body.note.trim().slice(0, 4000)
        : undefined;

  const conn = await prisma.googleConnection
    .findUnique({ where: { userId }, select: { scopes: true } })
    .catch(() => null);
  if (!conn) {
    return NextResponse.json(
      { ok: false, error: "Google Workspace belum terhubung.", code: "NOT_CONNECTED" },
      { status: 403, headers: NO_STORE_HEADERS },
    );
  }
  if (!hasCalendarScope(conn.scopes)) {
    return NextResponse.json(
      {
        ok: false,
        error: "Izin Google Calendar (calendar.events) belum aktif. Hubungkan ulang di Settings.",
        code: "MISSING_CALENDAR_SCOPE",
      },
      { status: 403, headers: NO_STORE_HEADERS },
    );
  }

  try {
    const event = await createGoogleCalendarEvent(userId, {
      title,
      startDate,
      endDate,
      startIso: startIso || undefined,
      endIso: endIso || undefined,
      allDay,
      description,
    });
    return NextResponse.json({ ok: true, event }, { status: 201, headers: NO_STORE_HEADERS });
  } catch (error) {
    const msg =
      error instanceof Error && !/prisma|postgres|database|scrypt|secret/i.test(error.message)
        ? error.message
        : "Gagal menambahkan acara ke Google Calendar.";
    return NextResponse.json(
      { ok: false, error: msg },
      { status: 502, headers: NO_STORE_HEADERS },
    );
  }
}
