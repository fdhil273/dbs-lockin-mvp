type Bucket = {
  count: number;
  resetAt: number;
};

type GlobalRateLimitState = {
  buckets: Map<string, Bucket>;
  ops: number;
};

const g = globalThis as typeof globalThis & { __lockinRateLimit?: GlobalRateLimitState };
const state: GlobalRateLimitState =
  g.__lockinRateLimit ?? (g.__lockinRateLimit = { buckets: new Map<string, Bucket>(), ops: 0 });

const AI_MINUTE_LIMIT = 25;
const AI_MINUTE_WINDOW_MS = 60_000;
const AI_DAY_LIMIT = 300;
const AI_DAY_WINDOW_MS = 24 * 60 * 60_000;

function cleanupExpired(now: number) {
  state.ops += 1;
  if (state.ops % 64 !== 0 && state.buckets.size < 512) return;
  for (const [k, b] of state.buckets.entries()) {
    if (b.resetAt <= now) {
      state.buckets.delete(k);
    }
  }
}

function getActiveBucket(key: string, now: number): Bucket | undefined {
  const existing = state.buckets.get(key);
  if (!existing) return undefined;
  if (existing.resetAt <= now) {
    state.buckets.delete(key);
    return undefined;
  }
  return existing;
}

/**
 * In-memory fixed-window rate limiter with automatic TTL cleanup.
 */
export function checkRateLimit(
  key: string,
  opts: { windowMs: number; max: number },
): { allowed: boolean; retryAfterSec: number; failures: number } {
  const now = Date.now();
  cleanupExpired(now);

  const windowMs = Math.max(1000, Math.floor(opts.windowMs));
  const max = Math.max(0, Math.floor(opts.max));

  let bucket = getActiveBucket(key, now);
  if (!bucket) {
    bucket = { count: 0, resetAt: now + windowMs };
    state.buckets.set(key, bucket);
  }

  bucket.count += 1;
  if (bucket.count > max) {
    const retryAfterSec = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
    return { allowed: false, retryAfterSec, failures: bucket.count };
  }

  return { allowed: true, retryAfterSec: 0, failures: bucket.count };
}

/**
 * Per-user AI quota guard: max 25 requests/minute and 300 requests/day.
 */
export function checkAiQuota(userId: string): { allowed: boolean; retryAfterSec: number; reason?: string } {
  const cleanUser = String(userId || "").trim();
  if (!cleanUser) {
    return { allowed: false, retryAfterSec: 60, reason: "Unauthorized." };
  }

  const now = Date.now();
  cleanupExpired(now);

  const minKey = `ai:min:${cleanUser}`;
  const dayKey = `ai:day:${cleanUser}`;

  let minBucket = getActiveBucket(minKey, now);
  let dayBucket = getActiveBucket(dayKey, now);

  if (minBucket && minBucket.count >= AI_MINUTE_LIMIT) {
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((minBucket.resetAt - now) / 1000)),
      reason: "Too many AI requests per minute. Please wait a moment.",
    };
  }

  if (dayBucket && dayBucket.count >= AI_DAY_LIMIT) {
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((dayBucket.resetAt - now) / 1000)),
      reason: "Daily AI request limit reached. Please try again tomorrow.",
    };
  }

  if (!minBucket) {
    minBucket = { count: 0, resetAt: now + AI_MINUTE_WINDOW_MS };
    state.buckets.set(minKey, minBucket);
  }
  if (!dayBucket) {
    dayBucket = { count: 0, resetAt: now + AI_DAY_WINDOW_MS };
    state.buckets.set(dayKey, dayBucket);
  }

  minBucket.count += 1;
  dayBucket.count += 1;

  return { allowed: true, retryAfterSec: 0 };
}
