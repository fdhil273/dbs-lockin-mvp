"use server"

import { prisma } from "@/lib/prisma"
import { setSession, clearSession } from "@/lib/session"
import { hashPassword, isHashed, verifyPassword } from "@/lib/password"

// 1. REGISTER
export async function registerUser(name: string, email: string, pass: string) {
  try {
    if (pass.length < 6) return { error: "Password minimal harus 6 karakter." }
    
    const existingUser = await prisma.user.findUnique({ where: { email } })
    if (existingUser) return { error: "Akun dengan email ini sudah terdaftar." }

    await prisma.user.create({
      data: { name, email, password: hashPassword(pass) }
    })
    
    return { success: true }
  } catch (error: any) {
    console.error("REGISTER ERROR:", error);
    return { error: "Gagal menyambung ke Database. Pastikan npx prisma db push sudah berhasil." }
  }
}

// 2. LOGIN
export async function loginUser(email: string, pass: string) {
  try {
    const user = await prisma.user.findUnique({ where: { email } })
    
    if (!user) return { error: "Akun tidak ditemukan. Silakan daftar terlebih dahulu." }
    if (!verifyPassword(pass, user.password)) return { error: "Password salah. Coba lagi." }

    // Akun lama yang passwordnya masih polos: naikkan ke hash sekarang juga.
    if (!isHashed(user.password)) {
      await prisma.user.update({ where: { id: user.id }, data: { password: hashPassword(pass) } })
    }

    await setSession(user.id);
    
    return { success: true }
  } catch (error: any) {
    console.error("LOGIN ERROR:", error);
    return { error: "Gagal menyambung ke Database. Pastikan npx prisma db push sudah berhasil." }
  }
}

// 3. LOGOUT
export async function logoutUser() {
  await clearSession();
}