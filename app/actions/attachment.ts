"use server";

import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { mkdir, unlink, writeFile } from "fs/promises";
import path from "path";
import { randomUUID } from "crypto";
import { assertProjectEditor, isUuid, requireProjectEditor } from "@/lib/project-access";
import { getUploadsRoot } from "@/lib/uploads";

const MAX_BYTES = 10 * 1024 * 1024; // 10 MB

const ALLOWED_EXT = new Set([
  ".pdf", ".png", ".jpg", ".jpeg", ".webp", ".gif",
  ".txt", ".csv", ".md",
  ".docx", ".xlsx", ".pptx",
  ".zip",
]);

const SAFE_ACCESS_ERRORS = new Set([
  "Anda belum login!",
  "Project tidak ditemukan.",
  "Kamu bukan anggota project ini.",
  "Kamu hanya punya akses lihat di project ini.",
  "Project tidak valid.",
]);

function safeErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && SAFE_ACCESS_ERRORS.has(error.message)) {
    return error.message;
  }
  return fallback;
}

export async function uploadAttachment(formData: FormData) {
  try {
    const projectId = String(formData.get("projectId") || "");
    if (!isUuid(projectId)) return { error: "Project tidak valid." };

    const { userId } = await requireProjectEditor(projectId);

    const file = formData.get("file");
    if (!(file instanceof File) || file.size === 0) return { error: "Pilih file dulu." };
    if (file.size > MAX_BYTES) return { error: "Ukuran file maksimal 10 MB." };

    const ext = path.extname(file.name).toLowerCase();
    if (!ALLOWED_EXT.has(ext)) {
      return { error: `Tipe file "${ext || "tanpa ekstensi"}" tidak diizinkan.` };
    }

    const storedName = `${randomUUID()}${ext}`;
    const dir = path.join(getUploadsRoot(), projectId);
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
    console.error("UPLOAD ATTACHMENT ERROR:", error);
    return { error: safeErrorMessage(error, "Gagal mengunggah file.") };
  }
}

export async function deleteAttachment(id: string) {
  try {
    if (!isUuid(id)) return { error: "File tidak ditemukan." };

    const row = await prisma.attachment.findUnique({ where: { id } });
    if (!row) return { error: "File tidak ditemukan." };

    await assertProjectEditor(row.projectId);

    await prisma.attachment.delete({ where: { id } });
    const safeStored = path.basename(row.storedName);
    await unlink(path.join(getUploadsRoot(), row.projectId, safeStored)).catch(() => {});

    revalidatePath(`/dashboard/project/${row.projectId}`);
    return { success: true };
  } catch (error) {
    console.error("DELETE ATTACHMENT ERROR:", error);
    return { error: safeErrorMessage(error, "Gagal menghapus file.") };
  }
}
