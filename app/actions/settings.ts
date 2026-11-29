"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { hashPassword, verifyPassword } from "@/lib/password";
import { getSessionUserId } from "@/lib/session";
import { validasiAlamatAi } from "@/lib/ai-url";

const ALLOWED_STT_PROVIDERS = ["deepgram", "gemini", "lokal"] as const;
export type SttProvider = (typeof ALLOWED_STT_PROVIDERS)[number];

const MAX_NAME_LEN = 100;
const MAX_PASSWORD_LEN = 128;
const MAX_MODEL_LEN = 120;
const BIRTHDATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// Ambil ID User yang sedang aktif (Membaca session cookie)
const getUserId = async () => getSessionUserId();

// Mengambil Data Profil
export async function getUserProfile() {
  try {
    const userId = await getUserId();
    if (!userId) return null;

    // Jangan pernah kirim hash password ke client.
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        name: true,
        email: true,
        birthDate: true,
        avatar: true,
        persona: true,
        aiProvider: true,
        aiBaseUrl: true,
        aiModel: true,
        sttProvider: true,
        sttBaseUrl: true,
        sttModel: true,
        pillAktif: true,
        role: true, // dipakai Sidebar, bukan rahasia
      },
    });

    return user;
  } catch {
    return null;
  }
}

// Menyimpan Perubahan Profil
export async function updateUserProfile(data: {
  name: string;
  birthDate: string;
  password?: string;
  currentPassword?: string;
}) {
  try {
    const userId = await getUserId();
    if (!userId) return { success: false, error: "Anda belum login." };

    const cleanName = typeof data.name === "string" ? data.name.trim() : "";
    if (!cleanName) {
      return { success: false, error: "Nama tidak boleh kosong." };
    }
    if (cleanName.length > MAX_NAME_LEN) {
      return { success: false, error: `Nama maksimal ${MAX_NAME_LEN} karakter.` };
    }

    const cleanBirthDate = typeof data.birthDate === "string" ? data.birthDate.trim() : "";
    if (cleanBirthDate && (cleanBirthDate.length > 10 || !BIRTHDATE_RE.test(cleanBirthDate))) {
      return { success: false, error: "Format tanggal lahir tidak valid (YYYY-MM-DD)." };
    }

    const updateData: {
      name: string;
      birthDate: string;
      password?: string;
    } = {
      name: cleanName,
      birthDate: cleanBirthDate,
    };

    // Ganti password WAJIB verifikasi password lama.
    if (data.password && data.password !== "••••••••") {
      if (data.password.length < 6) {
        return { success: false, error: "Password minimal 6 karakter." };
      }
      if (data.password.length > MAX_PASSWORD_LEN) {
        return { success: false, error: `Password maksimal ${MAX_PASSWORD_LEN} karakter.` };
      }
      if (!data.currentPassword) {
        return { success: false, error: "Masukkan password lama dulu." };
      }
      if (data.currentPassword.length > MAX_PASSWORD_LEN) {
        return { success: false, error: "Password lama tidak valid." };
      }
      const baris = await prisma.user.findUnique({
        where: { id: userId },
        select: { password: true },
      });
      if (!baris || !verifyPassword(data.currentPassword, baris.password)) {
        return { success: false, error: "Password lama salah." };
      }
      updateData.password = hashPassword(data.password);
    }

    await prisma.user.update({
      where: { id: userId },
      data: updateData,
    });

    revalidatePath("/dashboard/settings");
    return { success: true };
  } catch (error) {
    console.error("Update Profile Error:", error);
    return { success: false, error: "Gagal menyimpan profil." };
  }
}

// Menyimpan pengaturan Speech-to-Text (Deepgram / Gemini / Local Whisper BYO)
export async function updateSttSettings(input: {
  sttProvider: string;
  sttBaseUrl?: string | null;
  sttModel?: string | null;
}) {
  try {
    const userId = await getUserId();
    if (!userId) return { success: false, error: "Anda belum login." };

    const rawProvider = typeof input.sttProvider === "string" ? input.sttProvider.trim().toLowerCase() : "";
    if (!ALLOWED_STT_PROVIDERS.includes(rawProvider as SttProvider)) {
      return {
        success: false,
        error: "Provider STT tidak valid. Pilih deepgram, gemini, atau lokal.",
      };
    }
    const sttProvider = rawProvider as SttProvider;

    const rawBaseUrl = typeof input.sttBaseUrl === "string" ? input.sttBaseUrl.trim() : "";
    let safeBaseUrl: string | null = null;

    if (sttProvider === "lokal") {
      if (!rawBaseUrl) {
        return {
          success: false,
          error: "Alamat server Whisper lokal wajib diisi (mis. http://127.0.0.1:8081).",
        };
      }
      try {
        safeBaseUrl = await validasiAlamatAi(rawBaseUrl, { izinkanLokal: true });
      } catch (e: unknown) {
        return {
          success: false,
          error: e instanceof Error ? e.message : "Alamat server STT lokal tidak valid.",
        };
      }
    } else if (rawBaseUrl) {
      try {
        safeBaseUrl = await validasiAlamatAi(rawBaseUrl, { izinkanLokal: true });
      } catch (e: unknown) {
        return {
          success: false,
          error: e instanceof Error ? e.message : "Alamat server STT tidak valid.",
        };
      }
    }

    const rawModel = typeof input.sttModel === "string" ? input.sttModel.trim() : "";
    const sttModel = (rawModel || "whisper-1").slice(0, MAX_MODEL_LEN);

    await prisma.user.update({
      where: { id: userId },
      data: {
        sttProvider,
        sttBaseUrl: safeBaseUrl,
        sttModel,
      },
    });

    revalidatePath("/dashboard/settings");
    return {
      success: true,
      sttProvider,
      sttBaseUrl: safeBaseUrl,
      sttModel,
    };
  } catch (error) {
    console.error("Update STT Settings Error:", error);
    return { success: false, error: "Gagal menyimpan pengaturan Speech-to-Text." };
  }
}

// Foto profil disimpan sebagai data URL (maks ~200 KB setelah diperkecil di browser).
export async function saveAvatar(dataUrl: string | null) {
  try {
    const userId = await getUserId();
    if (!userId) return { success: false };
    if (dataUrl) {
      if (dataUrl.length > 400_000) return { success: false, error: "gambar terlalu besar" };
      // Hanya data URL gambar, bukan string bebas.
      if (!/^data:image\/(png|jpe?g|webp);base64,[A-Za-z0-9+/=]+$/.test(dataUrl)) {
        return { success: false, error: "format gambar tidak dikenal" };
      }
    }
    await prisma.user.update({ where: { id: userId }, data: { avatar: dataUrl } });
    revalidatePath("/dashboard/settings");
    return { success: true };
  } catch {
    return { success: false };
  }
}
