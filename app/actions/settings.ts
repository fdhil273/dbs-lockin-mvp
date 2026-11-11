"use server";

import { PrismaClient } from "@prisma/client";
import { hashPassword } from "@/lib/password";
import { getSessionUserId } from "@/lib/session";

const prisma = new PrismaClient();

// Ambil ID User yang sedang aktif (Membaca session cookie)
const getUserId = async () => getSessionUserId();

// Mengambil Data Profil
export async function getUserProfile() {
  try {
    const userId = await getUserId();
    if (!userId) return null;
    
    const user = await prisma.user.findUnique({
      where: { id: userId }
    });
    
    return user;
  } catch (error) { return null; }
}

// Menyimpan Perubahan Profil
export async function updateUserProfile(data: { name: string; birthDate: string; password?: string }) {
  try {
    const userId = await getUserId();
    if (!userId) return { success: false };

    // Siapkan data yang akan diupdate
    const updateData: any = {
      name: data.name, // atau username, tergantung penamaan di schema-mu
      birthDate: data.birthDate,
    };

    // Jika password diisi / diubah, ikut simpan sebagai hash scrypt
    if (data.password && data.password !== "••••••••") {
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