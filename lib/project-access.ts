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

  return { userId, isOwner: false, role: member.role === "EDITOR" ? "EDITOR" : "VIEWER" };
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

// id project harus uuid — mencegah nilai aneh masuk ke path/query.
export function isUuid(v: unknown): v is string {
  return typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
}

// Dipakai SEMUA jalur tulis yang menyebut projectId dari client.
export async function requireProjectEditor(projectId: string) {
  if (!isUuid(projectId)) throw new Error("Project tidak valid.");
  return assertProjectEditor(projectId);
}

// Daftar id user yang boleh jadi penanggung jawab tugas di project ini.
export async function projectMemberIds(projectId: string): Promise<string[]> {
  const p = await prisma.project.findUnique({
    where: { id: projectId },
    select: { ownerId: true, members: { select: { userId: true } } },
  });
  if (!p) return [];
  return [p.ownerId, ...p.members.map((m) => m.userId)];
}
