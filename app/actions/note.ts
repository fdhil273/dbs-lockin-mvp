"use server"

import { prisma } from "@/lib/prisma"
import { revalidatePath } from "next/cache"
import { getSessionUserId } from "@/lib/session";
import { assertProjectEditor } from "@/lib/project-access"

async function getCurrentUserId() {
  const userId = await getSessionUserId();
  if (!userId) throw new Error("Anda belum login!")
  return userId
}

// Catatan pribadi: hanya pemilik. Catatan project: pemilik project / editor.
async function assertNoteWritable(id: string) {
  const userId = await getCurrentUserId()
  const note = await prisma.note.findUnique({
    where: { id },
    select: { userId: true, projectId: true },
  })
  if (!note) throw new Error("Catatan tidak ditemukan.")

  if (note.projectId) await assertProjectEditor(note.projectId)
  else if (note.userId !== userId) throw new Error("Catatan tidak ditemukan atau bukan milikmu.")

  return note
}

// 1. GET ALL NOTES
export async function getNotes() {
  const userId = await getCurrentUserId()
  return await prisma.note.findMany({
    where: { userId },
    include: {
      project: { select: { name: true } },
      user: { select: { name: true } }, // siapa yang menulis catatan
    },
    orderBy: { createdAt: 'desc' }
  })
}

// 2. CREATE NOTE (Mendukung Project Relasi)
export async function createNote(title: string, content: string, projectId?: string) {
  const userId = await getCurrentUserId()
  if (projectId) await assertProjectEditor(projectId)
  await prisma.note.create({
    data: { 
      title, 
      content, 
      userId, 
      projectId: projectId || null
    }
  })
  revalidatePath('/dashboard/notes')
}

// 3. EDIT NOTE (Mendukung pemindahan Project)
export async function editNote(id: string, title: string, content: string, projectId?: string) {
  await assertNoteWritable(id)
  if (projectId) await assertProjectEditor(projectId)

  // Catatan milik project tidak boleh "dilepas" jadi catatan pribadi:
  // isinya menghilang dari pemilik project. Hanya owner yang boleh memindah.
  const asal = await prisma.note.findUnique({ where: { id }, select: { projectId: true } });
  const tujuan = projectId && projectId.trim() ? projectId.trim() : null;
  if (asal?.projectId && asal.projectId !== tujuan) {
    const { assertProjectOwner } = await import("@/lib/project-access");
    await assertProjectOwner(asal.projectId);
  }

  await prisma.note.update({
    where: { id },
    data: { 
      title, 
      content,
      projectId: projectId || null 
    }
  })
  revalidatePath('/dashboard/notes')
}

// 4. DELETE NOTE
export async function deleteNote(id: string) {
  await assertNoteWritable(id)
  await prisma.note.delete({ where: { id } })
  revalidatePath('/dashboard/notes')
}