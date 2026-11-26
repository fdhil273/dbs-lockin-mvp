"use server";

import { prisma } from "@/lib/prisma";
import { setSession, clearSession } from "@/lib/session";
import { hashPassword, verifyPassword } from "@/lib/password";
import { checkRateLimit } from "@/lib/rate-limit";

const EMAIL_RE = /^\S+@\S+\.\S+$/;
const AUTH_WINDOW_MS = 15 * 60 * 1000;
const AUTH_MAX_ATTEMPTS = 5;

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// 1. REGISTER
export async function registerUser(name: string, email: string, pass: string) {
  try {
    if (typeof name !== "string" || typeof email !== "string" || typeof pass !== "string") {
      return { error: "Data pendaftaran tidak valid." };
    }

    const cleanName = name.trim();
    const normalizedEmail = email.trim().toLowerCase();
    if (!cleanName || !EMAIL_RE.test(normalizedEmail)) {
      return { error: "Nama atau format email tidak valid." };
    }
    if (pass.length < 6 || pass.length > 200) {
      return { error: "Password harus antara 6 hingga 200 karakter." };
    }

    const rl = checkRateLimit(`register:${normalizedEmail}`, {
      windowMs: AUTH_WINDOW_MS,
      max: AUTH_MAX_ATTEMPTS,
    });
    if (!rl.allowed) {
      return {
        error: `Terlalu banyak percobaan pendaftaran. Coba lagi dalam ${rl.retryAfterSec} detik.`,
      };
    }
    const delayMs = Math.min(2000, rl.failures * 350);
    if (delayMs > 0) await sleep(delayMs);

    const existingUser = await prisma.user.findFirst({
      where: { email: { equals: normalizedEmail, mode: "insensitive" } },
      select: { id: true },
    });
    if (existingUser) {
      return { error: "Tidak dapat mendaftarkan akun dengan email tersebut." };
    }

    await prisma.user.create({
      data: { name: cleanName.slice(0, 120), email: normalizedEmail, password: hashPassword(pass) },
    });

    return { success: true };
  } catch (error: unknown) {
    console.error("REGISTER ERROR:", error);
    return { error: "Pendaftaran gagal. Silakan coba lagi." };
  }
}

// 2. LOGIN
export async function loginUser(email: string, pass: string) {
  try {
    if (typeof email !== "string" || typeof pass !== "string") {
      return { error: "Email atau password salah." };
    }

    const normalizedEmail = email.trim().toLowerCase();
    if (!EMAIL_RE.test(normalizedEmail) || !pass) {
      return { error: "Email atau password salah." };
    }

    const rl = checkRateLimit(`login:${normalizedEmail}`, {
      windowMs: AUTH_WINDOW_MS,
      max: AUTH_MAX_ATTEMPTS,
    });
    if (!rl.allowed) {
      return {
        error: `Terlalu banyak percobaan masuk. Coba lagi dalam ${rl.retryAfterSec} detik.`,
      };
    }
    const delayMs = Math.min(2000, rl.failures * 350);
    if (delayMs > 0) await sleep(delayMs);

    const user = await prisma.user.findFirst({
      where: { email: { equals: normalizedEmail, mode: "insensitive" } },
      select: { id: true, password: true },
    });

    // Pesan seragam: jangan beri tahu mana yang salah (enumerasi akun).
    if (!user || !verifyPassword(pass, user.password)) {
      return { error: "Email atau password salah." };
    }

    await setSession(user.id);

    return { success: true };
  } catch (error: unknown) {
    console.error("LOGIN ERROR:", error);
    return { error: "Terjadi kesalahan saat masuk. Silakan coba lagi." };
  }
}

// 3. LOGOUT
export async function logoutUser() {
  await clearSession();
}
