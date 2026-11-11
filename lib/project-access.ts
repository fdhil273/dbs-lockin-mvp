import { prisma } from "@/lib/prisma";
import { getSessionUserId } from "@/lib/session";

// Satu tempat untuk menjawab "siapa yang login" dan "boleh sentuh project ini?".
// Dipakai server action, route handler, dan export.

export type ProjectRole = "OWNER" | "EDITOR" | "VIEWER";

export type ProjectAccess = {
  userId: string;
  isOwner: boolean;
  role: ProjectRole;
};

export async function currentUserId() {
  const userId = await getSessionUserId();
  if (!userId) throw new Error("Anda belum login!");
  return userId;
}

export async function assertProjectAccess(projectId: string): Promise<ProjectAccess> {
  const userId = await currentUserId();

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { ownerId: true },
  });
  if (!project) throw new Error("Project tidak ditemukan.");
  if (project.ownerId === userId) return { userId, isOwner: true, role: "OWNER" };

  const member = await prisma.projectMember.findUnique({
    where: { projectId_userId: { projectId, userId } },
    select: { role: true },
  });
  if (!member) throw new Error("Kamu bukan anggota project ini.");

  return { userId, isOwner: false, role: member.role === "VIEWER" ? "VIEWER" : "EDITOR" };
}

// Aksi yang mengubah isi: owner dan editor boleh, viewer tidak.
export async function assertProjectEditor(projectId: string) {
  const access = await assertProjectAccess(projectId);
  if (access.role === "VIEWER") throw new Error("Kamu hanya punya akses lihat di project ini.");
  return access;
}

export async function assertProjectOwner(projectId: string) {
  const access = await assertProjectAccess(projectId);
  if (!access.isOwner) throw new Error("Hanya pemilik project yang bisa melakukan ini.");
  return access;
}
