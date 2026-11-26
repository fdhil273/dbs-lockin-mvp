import { hapusCache } from "@/lib/cache";

const DEFAULT_TZ = "Asia/Jakarta";

/**
 * Formats a Date as "YYYY-MM-DD" in the target IANA timezone (default Asia/Jakarta).
 */
export function formatLocalYmd(d: Date, tz = DEFAULT_TZ): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

/**
 * Formats a Date as "YYYY-MM-DDTHH:mm:ss+07:00" (when tz is Asia/Jakarta) or local wall-clock parts.
 */
export function formatJakartaDateTime(d: Date, tz = DEFAULT_TZ): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(d);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value || "00";
  const offset = tz === DEFAULT_TZ ? "+07:00" : "";
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}:${get("second")}${offset}`;
}

/**
 * Computes exact 00:00:00+07:00 day and month bounds in Asia/Jakarta.
 */
export function getJakartaDayBounds(now: Date = new Date()): {
  startOfDay: Date;
  endOfDay: Date;
  startOfMonth: Date;
} {
  const safeNow = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();
  const ymd = formatLocalYmd(safeNow, DEFAULT_TZ);
  const [yearStr, monthStr] = ymd.split("-");
  const startOfDay = new Date(`${ymd}T00:00:00+07:00`);
  const endOfDay = new Date(startOfDay.getTime() + 24 * 60 * 60 * 1000);
  const startOfMonth = new Date(`${yearStr}-${monthStr}-01T00:00:00+07:00`);
  return { startOfDay, endOfDay, startOfMonth };
}

/**
 * Returns the pill month cache key ("bulan-YYYY-M", 1-indexed month) in the given timezone.
 */
export function monthCacheKey(d: Date, tz = DEFAULT_TZ): string {
  const [yearStr, monthStr] = formatLocalYmd(d, tz).split("-");
  return `bulan-${Number(yearStr)}-${Number(monthStr)}`;
}

/**
 * Parses date/datetime strings cleanly, treating naive "YYYY-MM-DDTHH:MM" strings as Asia/Jakarta (+07:00).
 */
export function parseJakartaDate(raw: unknown): Date | null {
  if (raw instanceof Date) {
    return Number.isNaN(raw.getTime()) ? null : raw;
  }
  const s = typeof raw === "string" ? raw.trim() : "";
  if (!s) return null;

  // Date-only string stays at UTC midnight (07:00 WIB on the same calendar day) so
  // both WIB getters and YYYY-MM-DD date inputs map to the same date.
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const d = new Date(s);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(s) ? s.replace(" ", "T") : s;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(normalized)) {
    const d = new Date(`${normalized}+07:00`);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

function buildTaskCacheKeys(dates: Array<Date | null | undefined>): string[] {
  const keys = new Set<string>(["island", monthCacheKey(new Date())]);
  for (const d of dates) {
    if (d instanceof Date && !Number.isNaN(d.getTime())) {
      keys.add(monthCacheKey(d));
    }
  }
  return [...keys];
}

/**
 * Invalidates the Dynamic Island summary cache and affected month caches for one user.
 */
export async function invalidateTaskCaches(
  userId: string,
  ...dates: Array<Date | null | undefined>
): Promise<void> {
  if (!userId) return;
  await hapusCache(userId, ...buildTaskCacheKeys(dates));
}

/**
 * Invalidates the Dynamic Island summary cache and affected month caches for multiple users (e.g. shared projects).
 */
export async function invalidateTaskCachesForUsers(
  userIds: Array<string | null | undefined>,
  ...dates: Array<Date | null | undefined>
): Promise<void> {
  const uniqueUsers = [
    ...new Set(userIds.filter((id): id is string => typeof id === "string" && id.length > 0)),
  ];
  if (uniqueUsers.length === 0) return;
  const keys = buildTaskCacheKeys(dates);
  await Promise.all(uniqueUsers.map((uid) => hapusCache(uid, ...keys)));
}
