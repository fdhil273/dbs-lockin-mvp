"use server";

import { prisma } from "@/lib/prisma";
import { hashPassword, verifyPassword } from "@/lib/password";
import { getSessionUserId } from "@/lib/session";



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
        id: true, name: true, email: true, birthDate: true, avatar: true,
        persona: true, aiProvider: true, aiBaseUrl: true, aiModel: true, pillAktif: true,
        role: true, // dipakai Sidebar, bukan rahasia
      },
    });
    
    return user;
  } catch (error) { return null; }
}

// Menyimpan Perubahan Profil
export async function updateUserProfile(data: { name: string; birthDate: string; password?: string; currentPassword?: string }) {
  try {
    const userId = await getUserId();
    if (!userId) return { success: false };

    // Siapkan data yang akan diupdate
    const updateData: any = {
      name: data.name, // atau username, tergantung penamaan di schema-mu
      birthDate: data.birthDate,
    };

    // Ganti password WAJIB verifikasi password lama.
    if (data.password && data.password !== "••••••••") {
      if (data.password.length < 6) return { success: false, error: "Password minimal 6 karakter." };
      if (!data.currentPassword) return { success: false, error: "Masukkan password lama dulu." };
      const baris = await prisma.user.findUnique({ where: { id: userId }, select: { password: true } });
      if (!baris || !verifyPassword(data.currentPassword, baris.password)) {
        return { success: false, error: "Password lama salah." };
      }
      updateData.password = hashPassword(data.password);
    }

    await prisma.user.update({
      where: { id: userId },
      data: updateData
    });

    return { success: true };
  } catch (error) {
    console.error("Update Profile Error:", error);
    return { success: false };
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
    return { success: true };
  } catch {
    return { success: false };
  }
}
