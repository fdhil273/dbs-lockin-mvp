import { cookies } from "next/headers";
import { createHmac, timingSafeEqual } from "crypto";

// Session = id user + tanda tangan HMAC. Tanpa kunci, cookie tak bisa dipalsukan.
const NAME = "lockin_session";
const OLD_NAME = "lockin_user_id"; // cookie lama tanpa tanda tangan, dibuang
const MAX_AGE = 60 * 60 * 24 * 7;

function secret() {
  const s = process.env.SESSION_SECRET;
  if (!s) throw new Error("SESSION_SECRET belum diisi di .env");
  return s;
}

function sign(userId: string) {
  return createHmac("sha256", secret()).update(userId).digest("base64url");
}

export async function setSession(userId: string) {
  const store = await cookies();
  store.delete(OLD_NAME);
  store.set(NAME, `${userId}.${sign(userId)}`, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: MAX_AGE,
    // Secure mematikan cookie di http://localhost, jadi hanya di produksi.
    secure: process.env.NODE_ENV === "production",
  });
}

export async function clearSession() {
  const store = await cookies();
  store.delete(NAME);
  store.delete(OLD_NAME);
}

/** Id user kalau tanda tangan cocok, null kalau tidak ada / dipalsukan. */
export async function getSessionUserId(): Promise<string | null> {
  const raw = (await cookies()).get(NAME)?.value;
  if (!raw) return null;
  const cut = raw.lastIndexOf(".");
  if (cut <= 0) return null;
  const id = raw.slice(0, cut);
  const got = Buffer.from(raw.slice(cut + 1));
  const want = Buffer.from(sign(id));
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  return id;
}
