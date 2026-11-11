"use server";

import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { mkdir, unlink, writeFile } from "fs/promises";
import path from "path";
import { randomUUID } from "crypto";
import { assertProjectEditor } from "@/lib/project-access";

// ponytail: file disimpan di disk lokal (public/uploads), bukan object storage.
// Cukup untuk dev / demo lokal. Kalau nanti deploy ke Vercel, filesystem read-only
// → ganti isi simpanFile()/hapusFile() ke Supabase Storage, sisa kode tidak berubah.

const MAX_BYTES = 10 * 1024 * 1024; // 10 MB

// List putih ekstensi. File yang bisa dirender browser (.html, .svg, .js)
// sengaja TIDAK masuk, karena /uploads disajikan sebagai halaman publik.
const ALLOWED_EXT = new Set([
  ".pdf", ".png", ".jpg", ".jpeg", ".webp", ".gif",
  ".txt", ".csv", ".md",
  ".docx", ".xlsx", ".pptx",
  ".zip",
]);

const UPLOAD_ROOT = path.join(process.cwd(), "public", "uploads");

export async function uploadAttachment(formData: FormData) {
  try {
    const projectId = String(formData.get("projectId") || "");
    if (!projectId) return { error: "Project tidak valid." };

    const { userId } = await assertProjectEditor(projectId);

    const file = formData.get("file");
    if (!(file instanceof File) || file.size === 0) return { error: "Pilih file dulu." };
    if (file.size > MAX_BYTES) return { error: "Ukuran file maksimal 10 MB." };

    const ext = path.extname(file.name).toLowerCase();
    if (!ALLOWED_EXT.has(ext)) {
      return { error: `Tipe file "${ext || "tanpa ekstensi"}" tidak diizinkan.` };
    }

    const storedName = `${randomUUID()}${ext}`;
    const dir = path.join(UPLOAD_ROOT, projectId);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, storedName), Buffer.from(await file.arrayBuffer()));

    await prisma.attachment.create({
      data: {
        name: file.name.slice(0, 180),
        storedName,
        size: file.size,
        mime: file.type || "application/octet-stream",
        projectId,
        uploaderId: userId,
      },
    });

    revalidatePath(`/dashboard/project/${projectId}`);
    return { success: true };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Gagal mengunggah file." };
  }
}

export async function deleteAttachment(id: string) {
  try {
    const row = await prisma.attachment.findUnique({ where: { id } });
    if (!row) return { error: "File tidak ditemukan." };

    await assertProjectEditor(row.projectId);

    await prisma.attachment.delete({ where: { id } });
    // File sudah tidak ada di disk bukan alasan untuk gagal.
    await unlink(path.join(UPLOAD_ROOT, row.projectId, row.storedName)).catch(() => {});

    revalidatePath(`/dashboard/project/${row.projectId}`);
    return { success: true };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Gagal menghapus file." };
  }
}
