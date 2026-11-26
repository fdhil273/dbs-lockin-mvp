import { randomBytes, scryptSync, timingSafeEqual } from "crypto";

// ponytail: scrypt bawaan Node, tanpa dependency. Format simpanan: scrypt$<salt>$<hash>.
// Kalau nanti butuh parameter lebih kuat / argon2, cukup ganti dua fungsi ini.

const PREFIX = "scrypt";
const KEYLEN = 64;

export function hashPassword(plain: string) {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(plain, salt, KEYLEN).toString("hex");
  return `${PREFIX}$${salt}$${hash}`;
}

export function isHashed(stored: string) {
  return typeof stored === "string" && stored.startsWith(`${PREFIX}$`);
}

export function verifyPassword(plain: string, stored: string) {
  if (!isHashed(stored)) return false;

  const parts = stored.split("$");
  if (parts.length !== 3) return false;

  const [, salt, hash] = parts;
  const expected = Buffer.from(hash, "hex");
  if (expected.length !== KEYLEN) return false;

  const candidate = scryptSync(plain, salt, KEYLEN);
  return timingSafeEqual(candidate, expected);
}
