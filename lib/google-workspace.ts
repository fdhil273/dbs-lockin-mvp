import crypto from "node:crypto";
import { prisma } from "@/lib/prisma";

export const CALENDAR_EVENTS_SCOPE = "https://www.googleapis.com/auth/calendar.events";

export const GOOGLE_WORKSPACE_SCOPES = [
  "openid",
  "email",
  "profile",
  "https://www.googleapis.com/auth/drive.file",
  CALENDAR_EVENTS_SCOPE,
].join(" ");

export const GOOGLE_OAUTH_NONCE_COOKIE = "lockin_google_oauth_nonce";

export type WorkspaceKind = "DRIVE" | "DOCS" | "SHEETS" | "SLIDES";

export interface UnifiedGcalEvent {
  id: string;
  title: string;
  startDate: string;
  endDate: string;
  startIso: string;
  endIso: string;
  allDay: boolean;
  source: "gcal-oauth";
  htmlLink: string;
}

const GOOGLE_DOC_MIMES: Record<string, string> = {
  DOCS: "application/vnd.google-apps.document",
  SHEETS: "application/vnd.google-apps.spreadsheet",
  SLIDES: "application/vnd.google-apps.presentation",
};

const ALLOWED_GOOGLE_HOSTS = new Set([
  "drive.google.com",
  "docs.google.com",
  "sheets.google.com",
  "slides.google.com",
]);

const ALLOWED_CALENDAR_HTML_HOSTS = new Set([
  "calendar.google.com",
  "www.google.com",
  "google.com",
]);

const ENCRYPTION_SALT = "lockin-google-workspace-v1";
const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;

const derivedKeyCache = new Map<string, Buffer>();
const accessTokenCache = new Map<string, { accessToken: string; expiresAt: number }>();

function encryptionKey(): Buffer {
  const tokenSecret = process.env.GOOGLE_TOKEN_SECRET?.trim()
    ? process.env.GOOGLE_TOKEN_SECRET
    : "";
  const sessionSecret = process.env.SESSION_SECRET?.trim() ? process.env.SESSION_SECRET : "";
  const raw = tokenSecret || sessionSecret;
  if (!raw || raw.trim().length < 16) {
    throw new Error(
      "SESSION_SECRET / GOOGLE_TOKEN_SECRET belum diisi di .env (minimal 16 karakter).",
    );
  }

  const cacheKey = `${raw}|${ENCRYPTION_SALT}`;
  const cached = derivedKeyCache.get(cacheKey);
  if (cached) return cached;

  if (derivedKeyCache.size >= 8) {
    derivedKeyCache.clear();
  }
  const derived = crypto.scryptSync(raw, ENCRYPTION_SALT, 32);
  derivedKeyCache.set(cacheKey, derived);
  return derived;
}

/** Checks whether the granted OAuth scope list includes Google Calendar read/write access. */
export function hasCalendarScope(scopes: string | null | undefined): boolean {
  if (!scopes) return false;
  const tokens = String(scopes)
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return (
    tokens.includes(CALENDAR_EVENTS_SCOPE) ||
    tokens.includes("https://www.googleapis.com/auth/calendar")
  );
}

/** Constant-time string comparison guarding against timing side-channels. */
export function constantTimeEqualStrings(a: string, b: string): boolean {
  if (!a || !b) return false;
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/** Encrypts sensitive OAuth refresh tokens or PKCE state payloads using strict AES-256-GCM. */
export function encryptSecret(plain: string): string {
  const key = encryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv, { authTagLength: 16 });
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("base64url")}.${tag.toString("base64url")}.${enc.toString("base64url")}`;
}

/** Decrypts an AES-256-GCM payload produced by encryptSecret with strict 12B IV and 16B tag checks. */
export function decryptSecret(packed: string): string {
  const parts = String(packed || "").split(".");
  if (parts.length !== 3) throw new Error("Format token terenkripsi tidak valid.");
  const [ivB64, tagB64, dataB64] = parts;
  const iv = Buffer.from(ivB64, "base64url");
  const tag = Buffer.from(tagB64, "base64url");
  if (iv.length !== 12 || tag.length !== 16) {
    throw new Error("Parameter AES-256-GCM tidak valid.");
  }
  const decipher = crypto.createDecipheriv("aes-256-gcm", encryptionKey(), iv, {
    authTagLength: 16,
  });
  decipher.setAuthTag(tag);
  const dec = Buffer.concat([
    decipher.update(Buffer.from(dataB64, "base64url")),
    decipher.final(),
  ]);
  return dec.toString("utf8");
}

/** Creates an HMAC-bound cookie value tying the OAuth CSRF nonce to the initiating user. */
export function createOAuthNonceCookieValue(nonce: string, userId: string): string {
  const sig = crypto
    .createHmac("sha256", encryptionKey())
    .update(`${userId}:${nonce}`)
    .digest("base64url");
  return `${nonce}.${sig}`;
}

/** Verifies the OAuth CSRF cookie against the decrypted state nonce and session user in constant time. */
export function verifyOAuthNonceCookie(
  cookieValue: string | undefined | null,
  expectedNonce: string,
  userId: string,
): boolean {
  if (!cookieValue || !expectedNonce || !userId) return false;
  const cut = cookieValue.lastIndexOf(".");
  if (cut <= 0) return false;
  const gotNonce = cookieValue.slice(0, cut);
  const gotSig = cookieValue.slice(cut + 1);
  const wantSig = crypto
    .createHmac("sha256", encryptionKey())
    .update(`${userId}:${expectedNonce}`)
    .digest("base64url");
  return (
    constantTimeEqualStrings(gotNonce, expectedNonce) &&
    constantTimeEqualStrings(gotSig, wantSig)
  );
}

export function isHttpsRequest(req: { nextUrl: URL; headers: Headers }): boolean {
  const forwarded = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
  if (forwarded) return forwarded === "https";
  return req.nextUrl.protocol === "https:";
}

export function isGoogleOAuthConfigured(): boolean {
  return Boolean(process.env.GOOGLE_CLIENT_ID?.trim() && process.env.GOOGLE_CLIENT_SECRET?.trim());
}

export function resolveGoogleRedirectUri(origin: string): string {
  const envUri = process.env.GOOGLE_REDIRECT_URI?.trim();
  if (envUri) return envUri;
  return `${origin.replace(/\/+$/, "")}/api/google/callback`;
}

function sanitizeReturnTo(raw?: string | null): string {
  if (!raw || typeof raw !== "string") return "/dashboard/settings";
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.includes("..")) {
    return "/dashboard/settings";
  }
  return /^\/[a-z0-9\/_-]*(?:\?[a-z0-9_=&%.-]*)?$/i.test(trimmed)
    ? trimmed
    : "/dashboard/settings";
}

/** Creates an encrypted PKCE OAuth state, exposes the CSRF nonce, and builds Google's authorization URL. */
export function createOAuthStateAndUrl(opts: {
  userId: string;
  origin: string;
  returnTo?: string | null;
}): { authUrl: string; state: string; redirectUri: string; nonce: string } {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  if (!clientId) {
    throw new Error("GOOGLE_CLIENT_ID belum diatur di .env.");
  }

  const verifier = crypto.randomBytes(32).toString("base64url");
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  const redirectUri = resolveGoogleRedirectUri(opts.origin);
  const nonce = crypto.randomBytes(16).toString("hex");
  const state = encryptSecret(
    JSON.stringify({
      uid: opts.userId,
      verifier,
      returnTo: sanitizeReturnTo(opts.returnTo),
      exp: Date.now() + 10 * 60_000,
      nonce,
    }),
  );

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: GOOGLE_WORKSPACE_SCOPES,
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
  });

  return {
    authUrl: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
    state,
    redirectUri,
    nonce,
  };
}

/** Verifies and decrypts the OAuth state token returned by Google callback. */
export function verifyOAuthState(
  state: string | null,
): { uid: string; verifier: string; returnTo: string; nonce: string } | null {
  if (!state) return null;
  try {
    const parsed = JSON.parse(decryptSecret(state)) as {
      uid?: string;
      verifier?: string;
      returnTo?: string;
      exp?: number;
      nonce?: string;
    };
    if (!parsed.uid || !parsed.verifier || !parsed.nonce || typeof parsed.exp !== "number") {
      return null;
    }
    if (Date.now() > parsed.exp) return null;
    return {
      uid: parsed.uid,
      verifier: parsed.verifier,
      returnTo: sanitizeReturnTo(parsed.returnTo),
      nonce: parsed.nonce,
    };
  } catch {
    return null;
  }
}

/** Exchanges an authorization code for OAuth tokens and fetches Google profile email. */
export async function exchangeCodeForTokens(opts: {
  code: string;
  verifier: string;
  origin: string;
}): Promise<{
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  scope: string;
  email: string;
}> {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim() || "";
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim() || "";
  const redirectUri = resolveGoogleRedirectUri(opts.origin);

  const body = new URLSearchParams({
    code: opts.code,
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: redirectUri,
    grant_type: "authorization_code",
    code_verifier: opts.verifier,
  });

  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
  const tokenJson = await tokenRes.json().catch(() => ({}));
  if (!tokenRes.ok || !tokenJson.access_token) {
    throw new Error(
      tokenJson.error_description || tokenJson.error || "Gagal menukar kode OAuth Google.",
    );
  }

  let email = "Google Workspace User";
  try {
    const userRes = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
      headers: { Authorization: `Bearer ${tokenJson.access_token}` },
    });
    if (userRes.ok) {
      const userJson = await userRes.json();
      if (typeof userJson.email === "string" && userJson.email) {
        email = userJson.email;
      }
    }
  } catch {
    // Non-fatal fallback if userinfo request temporarily fails
  }

  return {
    accessToken: String(tokenJson.access_token),
    refreshToken: String(tokenJson.refresh_token || ""),
    expiresIn: Number(tokenJson.expires_in) || 3500,
    scope: String(tokenJson.scope || GOOGLE_WORKSPACE_SCOPES),
    email,
  };
}

export function cacheGoogleAccessToken(userId: string, accessToken: string, expiresInSec: number) {
  accessTokenCache.set(userId, {
    accessToken,
    expiresAt: Date.now() + Math.max(120, expiresInSec - 60) * 1000,
  });
}

export function clearCachedGoogleAccessToken(userId: string) {
  accessTokenCache.delete(userId);
}

/** Returns a fresh Google OAuth access token for the user, refreshing from Postgres if needed. */
export async function getValidGoogleAccessToken(userId: string): Promise<{
  accessToken: string;
  email: string;
  scopes: string;
} | null> {
  const conn = await prisma.googleConnection.findUnique({ where: { userId } });
  if (!conn) return null;

  const cached = accessTokenCache.get(userId);
  if (cached && cached.expiresAt > Date.now() + 30_000) {
    return {
      accessToken: cached.accessToken,
      email: conn.googleEmail,
      scopes: conn.scopes,
    };
  }

  const clientId = process.env.GOOGLE_CLIENT_ID?.trim() || "";
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim() || "";
  if (!clientId || !clientSecret) {
    throw new Error("GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET belum dikonfigurasi di .env.");
  }

  const refreshToken = decryptSecret(conn.encryptedRefreshToken);
  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken,
    grant_type: "refresh_token",
  });

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    throw new Error(
      data.error_description || data.error || "Token Google kedaluwarsa. Hubungkan ulang di Settings.",
    );
  }

  const accessToken = String(data.access_token);
  cacheGoogleAccessToken(userId, accessToken, Number(data.expires_in) || 3500);
  return {
    accessToken,
    email: conn.googleEmail,
    scopes: conn.scopes,
  };
}

async function fetchGoogleWithAuthRetry(
  userId: string,
  url: string,
  buildInit: (accessToken: string) => RequestInit,
  options?: { requireCalendarScope?: boolean },
): Promise<Response | null> {
  let auth = await getValidGoogleAccessToken(userId);
  if (!auth) return null;
  if (options?.requireCalendarScope && !hasCalendarScope(auth.scopes)) {
    return null;
  }

  let res = await fetch(url, buildInit(auth.accessToken));
  if (res.status === 401) {
    clearCachedGoogleAccessToken(userId);
    auth = await getValidGoogleAccessToken(userId);
    if (!auth) return null;
    if (options?.requireCalendarScope && !hasCalendarScope(auth.scopes)) {
      return null;
    }
    res = await fetch(url, buildInit(auth.accessToken));
  }
  return res;
}

function buildMultipartDriveBody(
  metadata: Record<string, string>,
  fileBytes: Buffer,
  contentMimeType: string,
) {
  const boundary = `lockin_gdoc_${crypto.randomBytes(12).toString("hex")}`;
  const cleanMime = contentMimeType.replace(/[\r\n]/g, "").trim() || "text/plain; charset=UTF-8";
  const metaPart = Buffer.from(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n`,
    "utf8",
  );
  const fileHeader = Buffer.from(`--${boundary}\r\nContent-Type: ${cleanMime}\r\n\r\n`, "utf8");
  const footer = Buffer.from(`\r\n--${boundary}--\r\n`, "utf8");
  return {
    contentType: `multipart/related; boundary=${boundary}`,
    body: Buffer.concat([metaPart, fileHeader, fileBytes, footer]),
  };
}

/** Exports Markdown content into a newly created Google Doc in the user's Drive via drive.file scope. */
export async function exportMarkdownToGoogleDoc(
  userId: string,
  title: string,
  markdown: string,
): Promise<{ fileId: string; webViewLink: string; previewUrl: string }> {
  const safeTitle =
    String(title || "")
      .replace(/[\r\n]+/g, " ")
      .trim()
      .slice(0, 180) || "LockIn Document";
  const fileBytes = Buffer.from(String(markdown || ""), "utf8");
  const targetDocMime = GOOGLE_DOC_MIMES.DOCS;
  const uploadUrl =
    "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,webViewLink";

  const attemptUpload = async (sourceMime: string) => {
    const { contentType, body } = buildMultipartDriveBody(
      { name: safeTitle, mimeType: targetDocMime },
      fileBytes,
      sourceMime,
    );
    return fetchGoogleWithAuthRetry(userId, uploadUrl, (accessToken) => ({
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": contentType,
      },
      body,
      signal: AbortSignal.timeout(15_000),
    }));
  };

  let res = await attemptUpload("text/markdown; charset=UTF-8");
  if (!res) {
    throw new Error("Google Workspace belum terhubung. Hubungkan akun Google di Settings.");
  }

  if (res.status === 400 || res.status === 415) {
    res = await attemptUpload("text/plain; charset=UTF-8");
    if (!res) {
      throw new Error("Google Workspace belum terhubung. Hubungkan akun Google di Settings.");
    }
  }

  const created = (await res.json().catch(() => ({}))) as {
    id?: string;
    mimeType?: string;
    webViewLink?: string;
    error?: { message?: string };
  };

  if (!res.ok || !created.id || !isValidDriveFileId(created.id)) {
    throw new Error(created.error?.message || "Gagal mengekspor dokumen ke Google Docs.");
  }

  const mimeType = created.mimeType || targetDocMime;
  return {
    fileId: created.id,
    webViewLink: sanitizeGoogleWebUrl(created.webViewLink, created.id, mimeType),
    previewUrl: buildGooglePreviewUrl(created.id, mimeType),
  };
}

function shiftYmdDays(ymd: string, deltaDays: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return ymd;
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0));
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

function extractYmdFromGoogleDateTime(rawDateTime: string, calendarTimeZone?: string): string {
  const trimmed = rawDateTime.trim();
  const offsetMatch = /^(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}:\d{2}(?:\.\d+)?[+-]\d{2}:\d{2}$/.exec(
    trimmed,
  );
  if (offsetMatch) return offsetMatch[1];

  const dt = new Date(trimmed);
  if (Number.isNaN(dt.getTime())) return "";

  const tz = calendarTimeZone || "Asia/Jakarta";
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(dt);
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
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, "0");
  const d = String(dt.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function sanitizeGoogleCalendarHtmlLink(rawUrl: unknown): string {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) return "";
  try {
    const parsed = new URL(rawUrl.trim());
    if (
      parsed.protocol === "https:" &&
      ALLOWED_CALENDAR_HTML_HOSTS.has(parsed.hostname.toLowerCase())
    ) {
      return parsed.toString();
    }
  } catch {
    // Ignore invalid links
  }
  return "";
}

type GoogleCalendarApiItem = {
  id?: string;
  status?: string;
  summary?: string;
  htmlLink?: string;
  start?: { date?: string; dateTime?: string };
  end?: { date?: string; dateTime?: string };
};

function mapGoogleCalendarItemToUnified(
  it: GoogleCalendarApiItem,
  calendarTimeZone?: string,
): UnifiedGcalEvent | null {
  if (!it || it.status === "cancelled") return null;
  const title = String(it.summary || "").trim();
  if (!title) return null;

  const st = it.start || {};
  const en = it.end || {};
  const htmlLink = sanitizeGoogleCalendarHtmlLink(it.htmlLink);

  if (st.date && YMD_RE.test(st.date)) {
    const startDate = st.date;
    let endDate = en.date && YMD_RE.test(en.date) ? shiftYmdDays(en.date, -1) : startDate;
    if (endDate < startDate) endDate = startDate;
    return {
      id: it.id ? `gcal:${it.id}` : `gcal:${startDate}:${title}`,
      title,
      startDate,
      endDate,
      startIso: "",
      endIso: "",
      allDay: true,
      source: "gcal-oauth",
      htmlLink,
    };
  }

  if (st.dateTime) {
    const startDt = new Date(st.dateTime);
    if (Number.isNaN(startDt.getTime())) return null;
    const startDate = extractYmdFromGoogleDateTime(st.dateTime, calendarTimeZone);
    if (!startDate) return null;

    const endDt = en.dateTime ? new Date(en.dateTime) : null;
    const validEnd = endDt && !Number.isNaN(endDt.getTime());
    let endDate =
      validEnd && en.dateTime
        ? extractYmdFromGoogleDateTime(en.dateTime, calendarTimeZone)
        : startDate;
    if (!endDate || endDate < startDate) endDate = startDate;

    const endIso =
      validEnd && endDt.getTime() > startDt.getTime()
        ? endDt.toISOString()
        : new Date(startDt.getTime() + 3600_000).toISOString();

    return {
      id: it.id ? `gcal:${it.id}` : `gcal:${startDate}:${title}`,
      title,
      startDate,
      endDate,
      startIso: startDt.toISOString(),
      endIso,
      allDay: false,
      source: "gcal-oauth",
      htmlLink,
    };
  }

  return null;
}

/** Lists events from the user's primary Google Calendar in the unified LockIn event format. */
export async function listGoogleCalendarEvents(
  userId: string,
  timeMinIso: string,
  timeMaxIso: string,
): Promise<UnifiedGcalEvent[]> {
  const minMs = Date.parse(timeMinIso);
  const maxMs = Date.parse(timeMaxIso);
  if (Number.isNaN(minMs) || Number.isNaN(maxMs) || maxMs <= minMs) {
    throw new Error("Rentang waktu timeMin/timeMax tidak valid.");
  }

  const q = new URLSearchParams({
    singleEvents: "true",
    orderBy: "startTime",
    timeMin: new Date(minMs).toISOString(),
    timeMax: new Date(maxMs).toISOString(),
    maxResults: "250",
  });
  const url = `https://www.googleapis.com/calendar/v3/calendars/primary/events?${q.toString()}`;

  const res = await fetchGoogleWithAuthRetry(
    userId,
    url,
    (accessToken) => ({
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(8000),
    }),
    { requireCalendarScope: true },
  );

  if (!res) return [];
  const data = (await res.json().catch(() => ({}))) as {
    timeZone?: string;
    items?: GoogleCalendarApiItem[];
    error?: { message?: string };
  };
  if (!res.ok) {
    throw new Error(data.error?.message || "Gagal mengambil agenda Google Calendar.");
  }

  const events: UnifiedGcalEvent[] = [];
  for (const item of data.items || []) {
    const mapped = mapGoogleCalendarItemToUnified(item, data.timeZone);
    if (mapped) events.push(mapped);
  }
  return events;
}

/** Creates an all-day or timed event in the user's primary Google Calendar (2-way sync). */
export async function createGoogleCalendarEvent(
  userId: string,
  input: {
    title: string;
    startDate: string;
    endDate?: string;
    startIso?: string;
    endIso?: string;
    allDay?: boolean;
    description?: string;
  },
): Promise<UnifiedGcalEvent> {
  const title = String(input.title || "").trim().slice(0, 250);
  if (!title) {
    throw new Error("Judul acara tidak boleh kosong.");
  }
  const description = typeof input.description === "string"
    ? input.description.trim().slice(0, 4000)
    : undefined;

  const isAllDay = Boolean(input.allDay) || (!input.startIso && YMD_RE.test(input.startDate));
  let payload: Record<string, unknown>;

  if (isAllDay) {
    if (!YMD_RE.test(input.startDate)) {
      throw new Error("Tanggal mulai (YYYY-MM-DD) tidak valid untuk acara seharian.");
    }
    const inclusiveEnd =
      input.endDate && YMD_RE.test(input.endDate) && input.endDate >= input.startDate
        ? input.endDate
        : input.startDate;
    const exclusiveEnd = shiftYmdDays(inclusiveEnd, 1);
    payload = {
      summary: title,
      ...(description ? { description } : {}),
      start: { date: input.startDate },
      end: { date: exclusiveEnd },
    };
  } else {
    let startDt: Date;
    if (input.startIso && !Number.isNaN(Date.parse(input.startIso))) {
      startDt = new Date(input.startIso);
    } else if (YMD_RE.test(input.startDate)) {
      startDt = new Date(`${input.startDate}T09:00:00+07:00`);
    } else {
      throw new Error("Waktu mulai acara tidak valid.");
    }

    let endDt: Date;
    if (
      input.endIso &&
      !Number.isNaN(Date.parse(input.endIso)) &&
      Date.parse(input.endIso) > startDt.getTime()
    ) {
      endDt = new Date(input.endIso);
    } else {
      endDt = new Date(startDt.getTime() + 3600_000);
    }

    payload = {
      summary: title,
      ...(description ? { description } : {}),
      start: { dateTime: startDt.toISOString() },
      end: { dateTime: endDt.toISOString() },
    };
  }

  const auth = await getValidGoogleAccessToken(userId);
  if (!auth) {
    throw new Error("Google Workspace belum terhubung.");
  }
  if (!hasCalendarScope(auth.scopes)) {
    throw new Error(
      "Izin Google Calendar (calendar.events) belum aktif. Hubungkan ulang di Settings.",
    );
  }

  const url = "https://www.googleapis.com/calendar/v3/calendars/primary/events";
  const res = await fetchGoogleWithAuthRetry(
    userId,
    url,
    (accessToken) => ({
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10_000),
    }),
    { requireCalendarScope: true },
  );

  if (!res) {
    throw new Error("Sesi Google Calendar tidak tersedia. Hubungkan ulang di Settings.");
  }

  const created = (await res.json().catch(() => ({}))) as GoogleCalendarApiItem & {
    error?: { message?: string };
  };
  if (!res.ok) {
    throw new Error(created.error?.message || "Gagal membuat acara di Google Calendar.");
  }

  const mapped = mapGoogleCalendarItemToUnified(created);
  if (mapped) return mapped;

  const fallbackDate = YMD_RE.test(input.startDate)
    ? input.startDate
    : extractYmdFromGoogleDateTime(input.startIso || new Date().toISOString());
  return {
    id: created.id ? `gcal:${created.id}` : `gcal:${fallbackDate}:${title}`,
    title,
    startDate: fallbackDate,
    endDate: input.endDate && YMD_RE.test(input.endDate) ? input.endDate : fallbackDate,
    startIso: isAllDay ? "" : String(input.startIso || ""),
    endIso: isAllDay ? "" : String(input.endIso || ""),
    allDay: isAllDay,
    source: "gcal-oauth",
    htmlLink: sanitizeGoogleCalendarHtmlLink(created.htmlLink),
  };
}

export function isValidDriveFileId(id: string): boolean {
  return /^[a-zA-Z0-9_-]{10,128}$/.test(String(id || "").trim());
}

/** Extracts a validated Drive/Docs/Sheets/Slides file ID from either a raw ID or Google URL. */
export function extractDriveFileIdFromInput(input: string): string | null {
  const trimmed = String(input || "").trim();
  if (!trimmed) return null;
  if (isValidDriveFileId(trimmed)) return trimmed;

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" || !ALLOWED_GOOGLE_HOSTS.has(parsed.hostname.toLowerCase())) {
      return null;
    }
    const idParam = parsed.searchParams.get("id");
    if (idParam && isValidDriveFileId(idParam)) return idParam;

    const match = parsed.pathname.match(/\/d\/([a-zA-Z0-9_-]{10,128})(?:\/|$)/);
    if (match && isValidDriveFileId(match[1])) return match[1];
  } catch {
    return null;
  }
  return null;
}

export function inferWorkspaceKind(mimeType: string): WorkspaceKind {
  const m = String(mimeType || "").toLowerCase();
  if (m === GOOGLE_DOC_MIMES.DOCS) return "DOCS";
  if (m === GOOGLE_DOC_MIMES.SHEETS) return "SHEETS";
  if (m === GOOGLE_DOC_MIMES.SLIDES) return "SLIDES";
  return "DRIVE";
}

export function mimeForWorkspaceDocType(docType: string): string | null {
  const key = String(docType || "").toUpperCase();
  return GOOGLE_DOC_MIMES[key] || null;
}

export function buildGooglePreviewUrl(driveFileId: string, mimeType: string): string {
  const kind = inferWorkspaceKind(mimeType);
  if (kind === "DOCS") return `https://docs.google.com/document/d/${driveFileId}/preview`;
  if (kind === "SHEETS") return `https://docs.google.com/spreadsheets/d/${driveFileId}/preview`;
  if (kind === "SLIDES") return `https://docs.google.com/presentation/d/${driveFileId}/preview`;
  return `https://drive.google.com/file/d/${driveFileId}/preview`;
}

export function defaultGoogleWebUrl(driveFileId: string, mimeType: string): string {
  const kind = inferWorkspaceKind(mimeType);
  if (kind === "DOCS") return `https://docs.google.com/document/d/${driveFileId}/edit`;
  if (kind === "SHEETS") return `https://docs.google.com/spreadsheets/d/${driveFileId}/edit`;
  if (kind === "SLIDES") return `https://docs.google.com/presentation/d/${driveFileId}/edit`;
  return `https://drive.google.com/file/d/${driveFileId}/view`;
}

/** Validates that webViewLink stays strictly on trusted Google Workspace HTTPS domains. */
export function sanitizeGoogleWebUrl(
  rawUrl: string | undefined | null,
  driveFileId: string,
  mimeType: string,
): string {
  if (rawUrl) {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol === "https:" && ALLOWED_GOOGLE_HOSTS.has(parsed.hostname.toLowerCase())) {
        return parsed.toString();
      }
    } catch {
      // Fall back to canonical Google Workspace URL
    }
  }
  return defaultGoogleWebUrl(driveFileId, mimeType);
}
