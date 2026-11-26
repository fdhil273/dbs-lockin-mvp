"use server"

import { prisma } from "@/lib/prisma"
import { revalidatePath } from "next/cache"
import { getSessionUserId } from "@/lib/session";
import { assertProjectEditor, assertProjectAccess, requireProjectEditor, projectMemberIds } from "@/lib/project-access"
import { invalidateTaskCachesForUsers, parseJakartaDate } from "@/lib/date-local";

async function invalidateScope(
  actingUserId: string,
  projectIds: Array<string | null | undefined>,
  userIds: Array<string | null | undefined>,
  ...dates: Array<Date | null | undefined>
) {
  const users = new Set<string>([actingUserId]);
  for (const uid of userIds) {
    if (uid) users.add(uid);
  }
  for (const pid of projectIds) {
    if (pid) {
      const members = await projectMemberIds(pid);
      for (const mid of members) users.add(mid);
    }
  }
  await invalidateTaskCachesForUsers([...users], ...dates);
}

async function getCurrentUserId() {
  const userId = await getSessionUserId();
  if (!userId) throw new Error("Anda belum login!")
  return userId
}

const KUADRAN = ["Q1", "Q2", "Q3", "Q4"];

function bersihkanJudul(title: unknown) {
  const judul = String(title ?? "").trim().slice(0, 200);
  if (!judul) throw new Error("Judul tugas tidak boleh kosong.");
  return judul;
}

// projectId + assigneeId dari client divalidasi di sini, sekali untuk semua.
async function siapkanTautan(projectId?: string, assigneeId?: string) {
  const pid = projectId && projectId.trim() ? projectId.trim() : null;
  if (pid) await requireProjectEditor(pid);

  let aid: string | null = null;
  if (assigneeId && assigneeId.trim()) {
    if (!pid) throw new Error("Penanggung jawab hanya untuk tugas di dalam project.");
    const boleh = await projectMemberIds(pid);
    if (!boleh.includes(assigneeId.trim())) throw new Error("Orang itu bukan anggota project ini.");
    aid = assigneeId.trim();
  }
  return { pid, aid };
}

// Tugas pribadi: hanya pemilik barisnya yang boleh ubah.
// Tugas di dalam project: pemilik project atau anggota ber-role EDITOR.
async function assertTaskWritable(id: string) {
  const userId = await getCurrentUserId()
  const task = await prisma.task.findUnique({
    where: { id },
    select: { userId: true, projectId: true, dueDate: true, assigneeId: true },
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
  const judul = bersihkanJudul(title);
  const kuadran = KUADRAN.includes(quadrant) ? quadrant : "Q2";
  const { pid, aid } = await siapkanTautan(projectId, assigneeId);
  const userId = await getCurrentUserId()

  // Kalau ditautkan ke project, pastikan boleh mengubah project itu.
  if (pid) await assertProjectEditor(pid)

  const due = dueDateStr ? parseJakartaDate(dueDateStr) : null;
  const end = endDateStr ? parseJakartaDate(endDateStr) : null;

  await prisma.task.create({
    data: {
      title: judul,
      quadrant: kuadran, 
      status: "TODO", 
      type, // <-- INI PENYELAMAT KITA!
      userId,
      assigneeId: aid,
      dueDate: due,
      endDate: end, // <-- UNTUK JAM SELESAI
      note: note || null, // <-- UNTUK CATATAN
      projectId: pid, 
    }
  })
  revalidatePath('/dashboard/task');
  revalidatePath('/dashboard/jadwal');
  await invalidateScope(userId, [pid], [aid], due);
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
  const existing = await assertTaskWritable(id)
  const userId = await getCurrentUserId()
  const newStatus = currentStatus === "TODO" ? "DONE" : "TODO"
  await prisma.task.update({
    where: { id },
    data: { 
      status: newStatus,
      completedAt: newStatus === "DONE" ? new Date() : null
    }
  })
  revalidatePath('/dashboard/task');
  revalidatePath('/dashboard/jadwal');
  await invalidateScope(userId, [existing.projectId], [existing.userId, existing.assigneeId], existing.dueDate);
}

// ==========================================
// 4. UPDATE DETAILS (SUDAH DITAMBAH TYPE, ENDDATE, NOTE)
// ==========================================
export async function editTask(id: string, title: string, quadrant: string, dueDateStr?: string, projectId?: string, type: string = "TASK", endDateStr?: string, note?: string, assigneeId?: string) {
  const judul = bersihkanJudul(title);
  const kuadran = KUADRAN.includes(quadrant) ? quadrant : "Q2";
  const { pid, aid } = await siapkanTautan(projectId, assigneeId);
  const existing = await assertTaskWritable(id)
  const userId = await getCurrentUserId()
  if (pid) await assertProjectEditor(pid)

  const newDue = dueDateStr ? parseJakartaDate(dueDateStr) : null;
  const newEnd = endDateStr ? parseJakartaDate(endDateStr) : null;

  await prisma.task.update({
    where: { id },
    data: { 
      title: judul, 
      quadrant: kuadran, 
      type,
      dueDate: newDue,
      endDate: newEnd,
      note: note || null,
      projectId: pid,
      assigneeId: aid,
    }
  })
  revalidatePath('/dashboard/task');
  revalidatePath('/dashboard/jadwal');
  await invalidateScope(
    userId,
    [existing.projectId, pid],
    [existing.userId, existing.assigneeId, aid],
    existing.dueDate,
    newDue,
  );
}

// 5. DELETE
export async function deleteTask(id: string) {
  const existing = await assertTaskWritable(id)
  const userId = await getCurrentUserId()
  await prisma.task.delete({ where: { id } })
  revalidatePath('/dashboard/task');
  revalidatePath('/dashboard/jadwal');
  await invalidateScope(userId, [existing.projectId], [existing.userId, existing.assigneeId], existing.dueDate);
}

// Pindah kuadran lewat drag & drop (tanpa mengubah field lain).
export async function moveTask(id: string, quadrant: string) {
  const existing = await assertTaskWritable(id)
  const userId = await getCurrentUserId()
  if (!["Q1", "Q2", "Q3", "Q4"].includes(quadrant)) return { success: false }

  const tugas = await prisma.task.update({ where: { id }, data: { quadrant } })

  // JANGAN hapus tugas lain berjudul sama: dulu blok deleteMany di sini
  // menghapus tugas serupa di project lain (kehilangan data). Duplikat hanya
  // muncul karena bug lama, dan sumbernya sudah diperbaiki.

  revalidatePath("/dashboard/task")
  revalidatePath("/dashboard/jadwal")
  await invalidateScope(userId, [existing.projectId], [existing.userId, existing.assigneeId], tugas.dueDate);
  return { success: true }
}

// Anggota project (untuk dropdown penanggung jawab tugas).
export async function getProjectMembers(projectId: string) {
  await getCurrentUserId()
  await assertProjectAccess(projectId) // dulu: siapa pun yang tahu id bisa enumerasi anggota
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
