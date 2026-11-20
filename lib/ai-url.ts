import net from "node:net";

// Satu tempat memeriksa alamat server AI yang diisi pengguna.
// Tujuan: server LockIn tidak bisa dipakai sebagai "kurir" ke jaringan internal
// (SSRF). Loopback tetap diizinkan karena fitur AI lokal memang jalan di
// 127.0.0.1 (llama.cpp/LM Studio); yang dilarang: host lain di jaringan privat,
// link-local (termasuk metadata cloud), dan skema selain http/https.

const BLOKIR = [
  /^0\./,
  /^10\./,
  /^127\./,            // loopback: hanya bila izinkanLokal
  /^169\.254\./,       // link-local + metadata cloud
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^192\.168\./,
  /^100\.(6[4-9]|[7-9]\d|1[0-1]\d|12[0-7])\./, // CGNAT
  /^::1$/,
  /^f[cd][0-9a-f]{2}:/i, // unique local IPv6
  /^fe80:/i,
];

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

  if (net.isIP(host) && BLOKIR.some((re) => re.test(host))) {
    throw new Error("Alamat mengarah ke jaringan internal — ditolak.");
  }
  if (/\.local$|\.internal$|^metadata\./.test(host)) {
    throw new Error("Alamat mengarah ke jaringan internal — ditolak.");
  }
  return teks;
}

// Bungkus fetch dengan batas waktu supaya permintaan AI tak menggantung.
export function fetchCepat(url: string, init: RequestInit = {}, ms = 30000) {
  return fetch(url, { ...init, signal: AbortSignal.timeout(ms) });
}
