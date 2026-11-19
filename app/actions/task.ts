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

// Tugas pribadi: hanya pemilik barisnya yang boleh ubah.
// Tugas di dalam project: pemilik project atau anggota ber-role EDITOR.
async function assertTaskWritable(id: string) {
  const userId = await getCurrentUserId()
  const task = await prisma.task.findUnique({
    where: { id },
    select: { userId: true, projectId: true },
  })
  if (!task) throw new Error("Tugas tidak ditemukan.")

  if (task.projectId) await assertProjectEditor(task.projectId)
  else if (task.userId !== userId) throw new Error("Tugas tidak ditemukan atau bukan milikmu.")

  return task
}

export async function getProjects() {
  const userId = await getCurrentUserId()
  return await prisma.project.findMany({
    where: { ownerId: userId },
    select: { id: true, name: true }, 
    orderBy: { createdAt: 'desc' }
  })
}

// ==========================================
// 1. CREATE (SUDAH DITAMBAH TYPE, ENDDATE, NOTE)
// ==========================================
export async function createTask(title: string, quadrant: string, dueDateStr?: string, projectId?: string, type: string = "TASK", endDateStr?: string, note?: string, assigneeId?: string) {
  const userId = await getCurrentUserId()

  // Kalau ditautkan ke project, pastikan boleh mengubah project itu.
  if (projectId) await assertProjectEditor(projectId)
  
  await prisma.task.create({
    data: {
      title,
      quadrant, 
      status: "TODO", 
      type, // <-- INI PENYELAMAT KITA!
      userId,
      assigneeId: assigneeId && assigneeId.trim() ? assigneeId : null,
      dueDate: dueDateStr ? new Date(dueDateStr) : null,
      endDate: endDateStr ? new Date(endDateStr) : null, // <-- UNTUK JAM SELESAI
      note: note || null, // <-- UNTUK CATATAN
      projectId: projectId || null, 
    }
  })
  revalidatePath('/dashboard/task')
  revalidatePath('/dashboard/jadwal')
}

// 2. READ
export async function getTasks() {
  const userId = await getCurrentUserId()
  // Tugas pribadi + tugas semua project tempat user jadi anggota/owner.
  const keanggotaan = await prisma.projectMember.findMany({
    where: { userId },
    select: { projectId: true },
  });
  const projectIds = keanggotaan.map((m) => m.projectId);
  return await prisma.task.findMany({
    where: {
      OR: [
        { userId },
        { projectId: { in: projectIds } },
        { project: { ownerId: userId } },
      ],
    },
    include: {
      project: { select: { name: true } },
      assignee: { select: { id: true, name: true } },
    },
    orderBy: { createdAt: 'desc' }
  })
}

// 3. UPDATE STATUS (Ditambah pencatat waktu selesai untuk Grafik Dashboard)
export async function toggleTaskStatus(id: string, currentStatus: string) {
  await assertTaskWritable(id)
  const newStatus = currentStatus === "TODO" ? "DONE" : "TODO"
  await prisma.task.update({
    where: { id },
    data: { 
      status: newStatus,
      completedAt: newStatus === "DONE" ? new Date() : null
    }
  })
  revalidatePath('/dashboard/task')
  revalidatePath('/dashboard/jadwal')
}

// ==========================================
// 4. UPDATE DETAILS (SUDAH DITAMBAH TYPE, ENDDATE, NOTE)
// ==========================================
export async function editTask(id: string, title: string, quadrant: string, dueDateStr?: string, projectId?: string, type: string = "TASK", endDateStr?: string, note?: string, assigneeId?: string) {
  await assertTaskWritable(id)
  if (projectId) await assertProjectEditor(projectId)

  await prisma.task.update({
    where: { id },
    data: { 
      title, 
      quadrant, 
      type,
      dueDate: dueDateStr ? new Date(dueDateStr) : null,
      endDate: endDateStr ? new Date(endDateStr) : null,
      note: note || null,
      projectId: projectId || null,
    }
  })
  revalidatePath('/dashboard/task')
  revalidatePath('/dashboard/jadwal')
}

// 5. DELETE
export async function deleteTask(id: string) {
  await assertTaskWritable(id)
  await prisma.task.delete({ where: { id } })
  revalidatePath('/dashboard/task')
  revalidatePath('/dashboard/jadwal')
}

// Pindah kuadran lewat drag & drop (tanpa mengubah field lain).
export async function moveTask(id: string, quadrant: string) {
  await assertTaskWritable(id)
  if (!["Q1", "Q2", "Q3", "Q4"].includes(quadrant)) return { success: false }

  const tugas = await prisma.task.update({ where: { id }, data: { quadrant } })

  // Dulu pindah kuadran meninggalkan salinan lama (duplikat). Setelah dipindah,
  // hapus kembaran dengan judul sama yang masih nyangkut di kuadran lain.
  if (tugas.title) {
    await prisma.task.deleteMany({
      where: {
        userId: tugas.userId,
        title: tugas.title,
        type: tugas.type,
        id: { not: tugas.id },
      },
    })
  }

  revalidatePath("/dashboard/task")
  return { success: true }
}

// Anggota project (untuk dropdown penanggung jawab tugas).
export async function getProjectMembers(projectId: string) {
  const userId = await getCurrentUserId()
  const p = await prisma.project.findUnique({
    where: { id: projectId },
    select: {
      owner: { select: { id: true, name: true } },
      members: { select: { user: { select: { id: true, name: true } } } },
    },
  })
  if (!p) return []
  const daftar = [p.owner, ...p.members.map((m) => m.user)].filter(Boolean)
  const unik = new Map(daftar.map((u: any) => [u.id, { id: u.id, name: u.name || "Anggota" }]))
  return [...unik.values()]
}
