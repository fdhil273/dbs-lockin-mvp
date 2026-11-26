"use server"

import { prisma } from "@/lib/prisma"
import { revalidatePath } from "next/cache"
import { getSessionUserId } from "@/lib/session";
import { assertProjectAccess, assertProjectOwner } from "@/lib/project-access"

const ALLOWED_ROLES = ["EDITOR", "VIEWER"]

async function getCurrentUserId() {
  const userId = await getSessionUserId();
  if (!userId) throw new Error("Anda belum login!")
  return userId
}

// Project milik sendiri + project tempat kita jadi anggota, semuanya dengan role.
export async function getProjects() {
  const userId = await getCurrentUserId()

  const [owned, memberships] = await Promise.all([
    prisma.project.findMany({
      where: { ownerId: userId },
      include: {
        tasks: true,
        owner: { select: { id: true, name: true, avatar: true } },
        members: { include: { user: { select: { id: true, name: true, avatar: true } } } },
      },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.projectMember.findMany({
      where: { userId },
      include: {
        project: {
          include: {
            tasks: true,
            owner: { select: { id: true, name: true, avatar: true } },
            members: { include: { user: { select: { id: true, name: true, avatar: true } } } },
          },
        },
      },
    }),
  ])

  return [
    ...owned.map((project) => ({ ...project, role: "OWNER" })),
    ...memberships.map((membership) => ({ ...membership.project, role: membership.role })),
  ]
}

export async function createProject(name: string) {
  const userId = await getCurrentUserId()
  await prisma.project.create({
    data: { name, ownerId: userId }
  })
  revalidatePath('/dashboard/project')
  revalidatePath('/dashboard/task') 
}

export async function deleteProject(id: string) {
  const userId = await getCurrentUserId()
  const { count } = await prisma.project.deleteMany({ where: { id, ownerId: userId } })
  if (!count) throw new Error("Project tidak ditemukan atau bukan milikmu.")
  revalidatePath('/dashboard/project')
  revalidatePath('/dashboard/task')
}

// Mengambil detail project + role si pemanggil (dipakai UI untuk sembunyikan tombol).
export async function getProjectById(projectId: string) {
  // Dulu: siapa pun yang tahu ID bisa membaca project apa pun.
  const access = await assertProjectAccess(projectId);
  
  const project = await prisma.project.findFirst({
    where: { id: projectId }, 
    include: {
      owner: { select: { id: true, name: true, email: true, avatar: true } },
      tasks: {
        orderBy: { createdAt: 'desc' },
        include: {
          assignee: { select: { id: true, name: true, avatar: true } },
          user: { select: { id: true, name: true, avatar: true } },
        },
      },
      notes: { orderBy: { createdAt: 'desc' } },
      attachments: {
        orderBy: { createdAt: 'desc' },
        include: { uploader: { select: { id: true, name: true, avatar: true } } }
      },
      members: { 
        include: { user: { select: { id: true, name: true, email: true, avatar: true } } },
        orderBy: { id: 'asc' },
      }
    }
  });
  if (!project) return null;

  return { ...project, myRole: access.role };
}

// Tambah Anggota via Email (pemilik saja)
export async function addMemberToProject(projectId: string, email: string, role: string = "EDITOR") {
  // Hanya pemilik project yang boleh mengundang.
  await assertProjectOwner(projectId);

  if (!ALLOWED_ROLES.includes(role)) return { error: "Role tidak dikenal." };

  // 1. Cari apakah email terdaftar di LockIn
  const userToAdd = await prisma.user.findUnique({ where: { email } });
  if (!userToAdd) return { error: "Email tidak ditemukan di sistem LockIn." };

  // 2. Cek apakah dia ownernya sendiri
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (project?.ownerId === userToAdd.id) return { error: "Kamu adalah pemilik project ini." };

  // 3. Cek apakah sudah jadi member
  const existingMember = await prisma.projectMember.findFirst({
    where: { projectId, userId: userToAdd.id }
  });
  if (existingMember) return { error: "User sudah menjadi anggota." };

  // 4. Masukkan ke dalam project
  await prisma.projectMember.create({
    data: { projectId, userId: userToAdd.id, role }
  });

  // 5. Beri tahu keduanya (pemilik + anggota baru) lewat notifikasi in-app.
  await prisma.notification.create({
    data: {
      userId: project!.ownerId,
      title: `${userToAdd.name || userToAdd.email} bergabung ke project`,
      body: `Sekarang menjadi ${role === "VIEWER" ? "pengamat" : "editor"} di "${project!.name}".`,
      link: `/dashboard/project/${projectId}`,
    },
  });
  await prisma.notification.create({
    data: {
      userId: userToAdd.id,
      title: `Kamu ditambahkan ke "${project!.name}"`,
      body: `Peranmu: ${role === "VIEWER" ? "pengamat" : "editor"}.`,
      link: `/dashboard/project/${projectId}`,
    },
  });

  revalidatePath(`/dashboard/project/${projectId}`);
  revalidatePath("/dashboard/notifikasi");

  return { success: true };
}

// Ganti role anggota (pemilik saja)
export async function updateMemberRole(projectId: string, memberId: string, role: string) {
  await assertProjectOwner(projectId);
  if (!ALLOWED_ROLES.includes(role)) return { error: "Role tidak dikenal." };

  const { count } = await prisma.projectMember.updateMany({
    where: { id: memberId, projectId },
    data: { role },
  });
  if (!count) return { error: "Anggota tidak ditemukan." };

  revalidatePath(`/dashboard/project/${projectId}`);
  return { success: true };
}

// Keluarkan anggota (pemilik saja)
export async function removeMember(projectId: string, memberId: string) {
  await assertProjectOwner(projectId);

  const { count } = await prisma.projectMember.deleteMany({
    where: { id: memberId, projectId },
  });
  if (!count) return { error: "Anggota tidak ditemukan." };

  revalidatePath(`/dashboard/project/${projectId}`);
  revalidatePath('/dashboard/project');
  return { success: true };
}

// Keluar dari project (anggota, bukan pemilik)
export async function leaveProject(projectId: string) {
  const userId = await getCurrentUserId();

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { ownerId: true },
  });
  if (!project) return { error: "Project tidak ditemukan." };
  if (project.ownerId === userId) {
    return { error: "Pemilik tidak bisa keluar. Hapus project kalau memang mau diakhiri." };
  }

  const { count } = await prisma.projectMember.deleteMany({ where: { projectId, userId } });
  if (!count) return { error: "Kamu bukan anggota project ini." };

  revalidatePath('/dashboard/project');
  return { success: true };
}