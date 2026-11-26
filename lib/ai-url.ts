import dns from "node:dns";
import net from "node:net";

// Satu tempat memeriksa alamat server AI yang diisi pengguna.
// Tujuan: server LockIn tidak bisa dipakai sebagai "kurir" ke jaringan internal
// (SSRF). Loopback tetap diizinkan bila izinkanLokal=true (llama.cpp/LM Studio);
// yang dilarang: host lain di jaringan privat, link-local (termasuk metadata
// cloud), CGNAT, ULA, dan skema selain http/https.

const BLOKIR = [
  /^0\./,
  /^10\./,
  /^127\./, // loopback: hanya bila izinkanLokal
  /^169\.254\./, // link-local + metadata cloud
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^192\.168\./,
  /^100\.(6[4-9]|[7-9]\d|1[0-1]\d|12[0-7])\./, // CGNAT
  /^::1$/,
  /^f[cd][0-9a-f]{2}:/i, // unique local IPv6
  /^fe[89ab][0-9a-f]:/i, // link-local IPv6 (fe80::/10)
];

function isBlockedIpv4(ip: string): { blocked: boolean; isLoopback: boolean } {
  if (/^127\./.test(ip)) return { blocked: true, isLoopback: true };
  if (BLOKIR.some((re) => re.test(ip))) return { blocked: true, isLoopback: false };
  // Block unspecified, benchmarking (198.18.0.0/15), and multicast/reserved (>=224.0.0.0)
  if (/^(192\.0\.0\.|192\.0\.2\.|198\.1[89]\.|22[4-9]\.|2[3-5]\d\.)/.test(ip)) {
    return { blocked: true, isLoopback: false };
  }
  return { blocked: false, isLoopback: false };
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

function checkIpSafety(rawIp: string): { blocked: boolean; isLoopback: boolean } {
  const clean = rawIp.replace(/^\[|\]$/g, "").split("%")[0].toLowerCase().trim();
  if (!clean) return { blocked: true, isLoopback: false };

  if (net.isIPv4(clean)) {
    return isBlockedIpv4(clean);
  }

  if (BLOKIR.some((re) => re.test(clean))) {
    return { blocked: true, isLoopback: /^::1$/.test(clean) };
  }

  const words = parseIpv6Words(clean);
  if (!words) return { blocked: true, isLoopback: false };

  const allZeroPrefix6 = words.slice(0, 6).every((w) => w === 0);
  const allZeroPrefix5 = words.slice(0, 5).every((w) => w === 0);

  // :: (unspecified)
  if (allZeroPrefix6 && words[6] === 0 && words[7] === 0) {
    return { blocked: true, isLoopback: false };
  }
  // ::1 (loopback)
  if (allZeroPrefix6 && words[6] === 0 && words[7] === 1) {
    return { blocked: true, isLoopback: true };
  }
  // ::ffff:0:0/96 (IPv4-mapped IPv6)
  if (allZeroPrefix5 && words[5] === 0xffff) {
    return isBlockedIpv4(wordsToIpv4(words[6], words[7]));
  }
  // ::/96 (IPv4-compatible IPv6)
  if (allZeroPrefix6) {
    return isBlockedIpv4(wordsToIpv4(words[6], words[7]));
  }
  // NAT64 64:ff9b::/96
  if (words[0] === 0x0064 && words[1] === 0xff9b && words[2] === 0 && words[3] === 0 && words[4] === 0 && words[5] === 0) {
    return isBlockedIpv4(wordsToIpv4(words[6], words[7]));
  }
  // 6to4 2002::/16 embedding IPv4
  if (words[0] === 0x2002) {
    const embedded = isBlockedIpv4(wordsToIpv4(words[1], words[2]));
    if (embedded.blocked) return { blocked: true, isLoopback: false };
  }
  // ULA fc00::/7
  if ((words[0] & 0xfe00) === 0xfc00) {
    return { blocked: true, isLoopback: false };
  }
  // Link-local fe80::/10
  if ((words[0] & 0xffc0) === 0xfe80) {
    return { blocked: true, isLoopback: false };
  }
  // Multicast ff00::/8
  if ((words[0] & 0xff00) === 0xff00) {
    return { blocked: true, isLoopback: false };
  }

  return { blocked: false, isLoopback: false };
}

export function periksaBaseUrl(raw: unknown, opsi: { izinkanLokal?: boolean } = {}): string {
  const teks = String(raw ?? "").trim().replace(/\/+$/, "");
  if (!teks) throw new Error("Alamat server AI kosong.");
  if (teks.length > 300) throw new Error("Alamat server AI terlalu panjang.");

  let u: URL;
  try {
    u = new URL(teks);
  } catch {
    throw new Error("Alamat server AI bukan URL yang sah.");
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") {
    throw new Error("Alamat server AI harus http:// atau https://.");
  }
  if (u.username || u.password) throw new Error("Alamat server AI tidak boleh memuat sandi.");
  if (!u.hostname) throw new Error("Alamat server AI tanpa host.");

  const host = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  const lokal = host === "localhost" || host === "127.0.0.1" || host === "::1";

  if (lokal) {
    if (!opsi.izinkanLokal) throw new Error("Alamat loopback tidak diizinkan di sini.");
    return teks;
  }

  if (net.isIP(host.split("%")[0])) {
    const check = checkIpSafety(host);
    if (check.isLoopback) {
      if (!opsi.izinkanLokal) throw new Error("Alamat loopback tidak diizinkan di sini.");
      return teks;
    }
    if (check.blocked) {
      throw new Error("Alamat mengarah ke jaringan internal — ditolak.");
    }
  }

  if (/\.local$|\.internal$|^metadata\./.test(host)) {
    throw new Error("Alamat mengarah ke jaringan internal — ditolak.");
  }
  return teks;
}

/**
 * Validates an AI server base URL including DNS resolution to block SSRF
 * against private, link-local, CGNAT, ULA, and IPv4-mapped IPv6 targets.
 */
export async function validasiAlamatAi(
  raw: unknown,
  opsi: { izinkanLokal?: boolean } = {},
): Promise<string> {
  const clean = periksaBaseUrl(raw, opsi);
  const u = new URL(clean);
  const host = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();

  if (net.isIP(host.split("%")[0])) {
    const check = checkIpSafety(host);
    if (check.isLoopback && opsi.izinkanLokal) return clean;
    if (check.blocked) {
      throw new Error("Alamat mengarah ke jaringan internal — ditolak.");
    }
    return clean;
  }

  let addrs: Array<{ address: string; family: number }>;
  try {
    addrs = await dns.promises.lookup(host, { all: true, verbatim: true });
  } catch {
    throw new Error("Alamat server AI tidak dapat di-resolve.");
  }

  if (!addrs || addrs.length === 0) {
    throw new Error("Alamat server AI tidak dapat di-resolve.");
  }

  for (const addr of addrs) {
    const check = checkIpSafety(addr.address);
    if (check.isLoopback) {
      if (!opsi.izinkanLokal) {
        throw new Error("Alamat loopback tidak diizinkan di sini.");
      }
      continue;
    }
    if (check.blocked) {
      throw new Error("Alamat mengarah ke jaringan internal — ditolak.");
    }
  }

  return clean;
}

/**
 * Performs a safe outbound AI request: validates DNS/IPs, validates subPath,
 * disables HTTP redirects, and enforces a timeout.
 */
export async function fetchAiAman(
  baseUrl: string,
  subPath: string,
  init: RequestInit = {},
  opsi: { izinkanLokal?: boolean; timeoutMs?: number } = {},
): Promise<Response> {
  const validBase = await validasiAlamatAi(baseUrl, { izinkanLokal: opsi.izinkanLokal });

  if (typeof subPath !== "string" || !/^\/(?!\/)[^\s\\]*$/.test(subPath) || subPath.includes("..")) {
    throw new Error("Path endpoint AI tidak sah.");
  }

  const baseParsed = new URL(validBase);
  const target = new URL(validBase + subPath);
  if (target.origin !== baseParsed.origin || target.username || target.password) {
    throw new Error("Path endpoint AI tidak sah.");
  }

  const timeoutMs = opsi.timeoutMs ?? 45000;
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const signal =
    init.signal && typeof AbortSignal.any === "function"
      ? AbortSignal.any([init.signal, timeoutSignal])
      : timeoutSignal;

  return fetch(target.toString(), {
    ...init,
    redirect: "error",
    signal,
  });
}

// Bungkus fetch dengan batas waktu supaya permintaan AI tak menggantung.
export function fetchCepat(url: string, init: RequestInit = {}, ms = 30000) {
  return fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(ms) });
}
