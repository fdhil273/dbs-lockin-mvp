import { createHmac } from "node:crypto";
import dns from "node:dns";
import net from "node:net";
import { prisma } from "@/lib/prisma";

const WEBHOOK_TIMEOUT_MS = 6000;
const MAX_WEBHOOK_URL_LENGTH = 500;

function isBlockedIpv4(ip: string): boolean {
  const parts = ip.split(".").map((n) => Number(n));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b, c] = parts;

  if (a === 0) return true; // 0.0.0.0/8 (unspecified)
  if (a === 10) return true; // 10.0.0.0/8 (RFC1918 private)
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local & cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (RFC1918 private)
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 (IETF protocol assignments)
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 (TEST-NET-1)
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 (RFC1918 private)
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 (benchmarking)
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 (TEST-NET-2)
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 (TEST-NET-3)
  if (a >= 224) return true; // 224.0.0.0/4 multicast & 240.0.0.0/4 reserved/broadcast

  return false;
}

function parseIpv6Words(rawIp: string): number[] | null {
  const noZone = rawIp.split("%")[0].toLowerCase().trim();
  if (!noZone || !noZone.includes(":")) return null;

  const halves = noZone.split("::");
  if (halves.length > 2) return null;

  const parsePart = (part: string): number[] | null => {
    if (!part) return [];
    const tokens = part.split(":");
    const words: number[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (!tok) return null;
      if (tok.includes(".")) {
        if (i !== tokens.length - 1 || !net.isIPv4(tok)) return null;
        const octets = tok.split(".").map(Number);
        words.push((octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3]);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(tok)) return null;
        words.push(parseInt(tok, 16));
      }
    }
    return words;
  };

  const left = parsePart(halves[0]);
  if (!left) return null;

  if (halves.length === 1) {
    return left.length === 8 ? left : null;
  }

  const right = parsePart(halves[1]);
  if (!right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;

  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

function wordsToIpv4(hi: number, lo: number): string {
  return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
}

export function isBlockedWebhookIp(rawIp: string): boolean {
  const clean = rawIp.replace(/^\[|\]$/g, "").split("%")[0].toLowerCase().trim();
  if (!clean) return true;

  if (net.isIPv4(clean)) {
    return isBlockedIpv4(clean);
  }

  const words = parseIpv6Words(clean);
  if (!words) return true;

  const allZeroPrefix6 = words.slice(0, 6).every((w) => w === 0);
  const allZeroPrefix5 = words.slice(0, 5).every((w) => w === 0);

  // :: (unspecified) and ::1 (loopback)
  if (allZeroPrefix6 && words[6] === 0 && (words[7] === 0 || words[7] === 1)) {
    return true;
  }
  // ::ffff:0:0/96 (IPv4-mapped IPv6)
  if (allZeroPrefix5 && words[5] === 0xffff) {
    return isBlockedIpv4(wordsToIpv4(words[6], words[7]));
  }
  // ::/96 (IPv4-compatible IPv6)
  if (allZeroPrefix6) {
    return isBlockedIpv4(wordsToIpv4(words[6], words[7]));
  }
  // NAT64 64:ff9b::/96 & 64:ff9b:1::/48
  if (words[0] === 0x0064 && words[1] === 0xff9b) {
    if (words[2] === 0 && words[3] === 0 && words[4] === 0 && words[5] === 0) {
      return isBlockedIpv4(wordsToIpv4(words[6], words[7]));
    }
    if (words[2] === 0x0001) return true;
  }
  // 6to4 2002::/16 embedding IPv4
  if (words[0] === 0x2002) {
    if (isBlockedIpv4(wordsToIpv4(words[1], words[2]))) return true;
  }
  // Discard prefix 100::/64
  if (words[0] === 0x0100 && words[1] === 0 && words[2] === 0 && words[3] === 0) {
    return true;
  }
  // ULA fc00::/7
  if ((words[0] & 0xfe00) === 0xfc00) return true;
  // Link-local fe80::/10
  if ((words[0] & 0xffc0) === 0xfe80) return true;
  // Multicast ff00::/8
  if ((words[0] & 0xff00) === 0xff00) return true;

  return false;
}

/**
 * Validates a webhook endpoint URL strictly against SSRF:
 * requires https:, forbids credentials, blocks localhost/internal/metadata hosts,
 * and resolves DNS to verify no address points to private, loopback, link-local, CGNAT, or ULA ranges.
 */
export async function validateWebhookUrl(rawUrl: unknown): Promise<string> {
  const trimmed = typeof rawUrl === "string" ? rawUrl.trim() : "";
  if (!trimmed) throw new Error("URL webhook tidak boleh kosong.");
  if (trimmed.length > MAX_WEBHOOK_URL_LENGTH) {
    throw new Error("URL webhook terlalu panjang.");
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("URL webhook tidak valid.");
  }

  if (parsed.protocol !== "https:") {
    throw new Error("URL webhook wajib menggunakan https://.");
  }
  if (parsed.username || parsed.password) {
    throw new Error("URL webhook tidak boleh memuat kredensial.");
  }

  const host = parsed.hostname.replace(/^\[|\]$/g, "").replace(/\.+$/, "").toLowerCase();
  if (!host) throw new Error("URL webhook tidak memiliki hostname.");

  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host === "metadata" ||
    host.startsWith("metadata.")
  ) {
    throw new Error("Hostname internal atau metadata tidak diizinkan.");
  }

  if (net.isIP(host.split("%")[0])) {
    if (isBlockedWebhookIp(host)) {
      throw new Error("Alamat IP privat, loopback, atau metadata tidak diizinkan.");
    }
    return parsed.toString();
  }

  let addrs: Array<{ address: string; family: number }>;
  try {
    addrs = await dns.promises.lookup(host, { all: true, verbatim: true });
  } catch {
    throw new Error("Hostname webhook tidak dapat di-resolve.");
  }

  if (!addrs || addrs.length === 0) {
    throw new Error("Hostname webhook tidak dapat di-resolve.");
  }

  for (const addr of addrs) {
    if (isBlockedWebhookIp(addr.address)) {
      throw new Error("Alamat IP hasil resolusi mengarah ke jaringan internal — ditolak.");
    }
  }

  return parsed.toString();
}

export function parseWebhookEvents(eventsJson: string): string[] {
  try {
    const parsed: unknown = JSON.parse(eventsJson);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) => (typeof item === "string" ? item.trim() : ""))
      .filter(Boolean);
  } catch {
    return [];
  }
}

function eventMatches(subscribed: string[], event: string): boolean {
  return subscribed.includes("*") || subscribed.includes(event);
}

/**
 * Dispatches an outbound HMAC-SHA256 signed webhook event to all enabled user endpoints
 * subscribed to `event`. Re-validates SSRF/DNS at delivery time, blocks HTTP redirects,
 * enforces a 6s timeout, and never throws or leaks secrets.
 */
export async function dispatchWebhookEvent(
  userId: string,
  event: string,
  payload: Record<string, unknown>,
): Promise<void> {
  try {
    const cleanUserId = typeof userId === "string" ? userId.trim() : "";
    const cleanEvent = typeof event === "string" ? event.trim() : "";
    if (!cleanUserId || !cleanEvent) return;

    const endpoints = await prisma.webhookEndpoint.findMany({
      where: { userId: cleanUserId, enabled: true },
      select: {
        id: true,
        url: true,
        secret: true,
        eventsJson: true,
      },
    });

    if (endpoints.length === 0) return;

    const matching = endpoints.filter((ep) =>
      eventMatches(parseWebhookEvents(ep.eventsJson), cleanEvent),
    );
    if (matching.length === 0) return;

    const timestamp = String(Math.floor(Date.now() / 1000));
    const bodyString = JSON.stringify({
      event: cleanEvent,
      timestamp,
      data: payload ?? {},
    });

    await Promise.allSettled(
      matching.map(async (ep) => {
        try {
          const safeUrl = await validateWebhookUrl(ep.url);
          const signature = createHmac("sha256", ep.secret)
            .update(bodyString)
            .digest("hex");

          await fetch(safeUrl, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "User-Agent": "LockIn-Webhook/1.0",
              "X-LockIn-Signature": `sha256=${signature}`,
              "X-LockIn-Event": cleanEvent,
              "X-LockIn-Timestamp": timestamp,
            },
            body: bodyString,
            redirect: "error",
            signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
          });
        } catch {
          // Intentionally swallow per-endpoint delivery errors without logging secrets.
        }
      }),
    );
  } catch {
    // Never throw from webhook dispatcher so core user flows remain unaffected.
  }
}
