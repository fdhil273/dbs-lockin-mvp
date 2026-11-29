"use server";

import { randomBytes } from "crypto";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { getSessionUserId } from "@/lib/session";
import {
  assertProjectAccess,
  assertProjectEditor,
  assertProjectOwner,
  isUuid,
} from "@/lib/project-access";
import { notify } from "@/lib/notify";
import { parseJakartaDate } from "@/lib/date-local";

const ALLOWED_ROLES = ["EDITOR", "VIEWER"] as const;
const ALLOWED_PROJECT_STATUSES = [
  "ACTIVE",
  "ON_HOLD",
  "COMPLETED",
  "ARCHIVED",
] as const;
const ALLOWED_MILESTONE_STATUSES = ["OPEN", "COMPLETED"] as const;
const ALLOWED_RULE_ACTIONS = [
  "SET_QUADRANT_Q1",
  "MOVE_TO_REVIEW",
  "NOTIFY_OWNER",
  "COMPLETE_PARENT",
] as const;

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function getCurrentUserId() {
  const userId = await getSessionUserId();
  if (!userId) throw new Error("Anda belum login!");
  return userId;
}

function cleanProjectName(name: unknown): string {
  const cleaned = String(name ?? "").trim().slice(0, 120);
  if (!cleaned) throw new Error("Nama project tidak boleh kosong.");
  return cleaned;
}

async function logProjectActivity(
  projectId: string,
  userId: string,
  action: string,
  detail: string,
  taskId?: string | null
) {
  try {
    await prisma.activityLog.create({
      data: {
        projectId,
        userId,
        taskId: taskId ?? null,
        action,
        detail: detail.slice(0, 400),
      },
    });
  } catch (err) {
    console.error("PROJECT ACTIVITY LOG ERROR:", err);
  }
}

// Project milik sendiri + project tempat kita jadi anggota, semuanya dengan role.
export async function getProjects() {
  const userId = await getCurrentUserId();

  const [owned, memberships] = await Promise.all([
    prisma.project.findMany({
      where: { ownerId: userId },
      include: {
        tasks: true,
        owner: { select: { id: true, name: true, avatar: true } },
        members: {
          include: { user: { select: { id: true, name: true, avatar: true } } },
        },
        stages: { orderBy: { order: "asc" } },
        milestones: { orderBy: [{ dueDate: "asc" }, { createdAt: "asc" }] },
      },
      orderBy: { createdAt: "desc" },
    }),
    prisma.projectMember.findMany({
      where: { userId },
      include: {
        project: {
          include: {
            tasks: true,
            owner: { select: { id: true, name: true, avatar: true } },
            members: {
              include: {
                user: { select: { id: true, name: true, avatar: true } },
              },
            },
            stages: { orderBy: { order: "asc" } },
            milestones: {
              orderBy: [{ dueDate: "asc" }, { createdAt: "asc" }],
            },
          },
        },
      },
    }),
  ]);

  return [
    ...owned.map((project) => ({ ...project, role: "OWNER" })),
    ...memberships.map((membership) => ({
      ...membership.project,
      role: membership.role,
    })),
  ];
}

export async function createProject(
  name: string,
  extra?: {
    description?: string;
    color?: string;
    budgetAmount?: number;
    hourlyRate?: number;
  }
) {
  const userId = await getCurrentUserId();
  const cleanName = cleanProjectName(name);
  const description =
    extra?.description !== undefined
      ? String(extra.description ?? "").trim().slice(0, 2000) || null
      : null;
  const color =
    extra?.color && HEX_COLOR_RE.test(extra.color.trim())
      ? extra.color.trim()
      : "#2563EB";
  const budgetAmount =
    extra?.budgetAmount !== undefined
      ? Math.max(0, Math.round(Number(extra.budgetAmount) || 0))
      : 0;
  const hourlyRate =
    extra?.hourlyRate !== undefined
      ? Math.max(0, Math.round(Number(extra.hourlyRate) || 0))
      : 0;

  const project = await prisma.project.create({
    data: {
      name: cleanName,
      description,
      color,
      budgetAmount,
      hourlyRate,
      ownerId: userId,
    },
  });

  await logProjectActivity(
    project.id,
    userId,
    "PROJECT_CREATED",
    `Membuat project "${project.name}".`
  );

  revalidatePath("/dashboard/project");
  revalidatePath("/dashboard/task");
  return project;
}

export async function deleteProject(id: string) {
  const userId = await getCurrentUserId();
  if (!isUuid(id)) throw new Error("Project tidak valid.");
  const { count } = await prisma.project.deleteMany({
    where: { id, ownerId: userId },
  });
  if (!count) throw new Error("Project tidak ditemukan atau bukan milikmu.");
  revalidatePath("/dashboard/project");
  revalidatePath("/dashboard/task");
}

// Mengambil detail project lengkap (Dual-Axis, Stages, Milestones, Rules, Invites, Activity, Multi-homed tasks).
export async function getProjectById(projectId: string) {
  if (!isUuid(projectId)) throw new Error("Project tidak valid.");
  const access = await assertProjectAccess(projectId);

  const taskDetailInclude = {
    assignee: { select: { id: true, name: true, avatar: true } },
    user: { select: { id: true, name: true, avatar: true } },
    stage: { select: { id: true, name: true, color: true, isDone: true } },
    milestone: {
      select: { id: true, title: true, status: true, dueDate: true },
    },
    subtasks: {
      orderBy: { createdAt: "asc" as const },
      include: {
        assignee: { select: { id: true, name: true, avatar: true } },
      },
    },
    checklistItems: { orderBy: { order: "asc" as const } },
    blockedBy: {
      include: {
        blockingTask: {
          select: { id: true, title: true, status: true, workflowState: true },
        },
      },
    },
    blocking: {
      include: {
        blockedTask: {
          select: { id: true, title: true, status: true, workflowState: true },
        },
      },
    },
    timeEntries: {
      select: {
        id: true,
        durationSec: true,
        startedAt: true,
        endedAt: true,
        userId: true,
      },
    },
    _count: { select: { comments: true } },
  };

  const [project, timeAgg] = await Promise.all([
    prisma.project.findFirst({
      where: { id: projectId },
      include: {
        owner: {
          select: { id: true, name: true, email: true, avatar: true },
        },
        stages: { orderBy: { order: "asc" } },
        milestones: {
          orderBy: [{ dueDate: "asc" }, { createdAt: "asc" }],
        },
        rules: { orderBy: { createdAt: "asc" } },
        invites: access.isOwner
          ? {
              orderBy: { createdAt: "desc" },
              include: {
                invitedBy: { select: { id: true, name: true } },
              },
            }
          : false,
        activityLogs: {
          orderBy: { createdAt: "desc" },
          take: 30,
          include: {
            user: { select: { id: true, name: true, avatar: true } },
          },
        },
        tasks: {
          orderBy: [{ position: "asc" }, { createdAt: "desc" }],
          include: taskDetailInclude,
        },
        linkedTasks: {
          orderBy: { createdAt: "desc" },
          include: {
            task: { include: taskDetailInclude },
          },
        },
        notes: { orderBy: { createdAt: "desc" } },
        attachments: {
          orderBy: { createdAt: "desc" },
          include: {
            uploader: { select: { id: true, name: true, avatar: true } },
          },
        },
        workspaceLinks: {
          orderBy: { createdAt: "desc" },
          include: {
            addedBy: { select: { id: true, name: true, avatar: true } },
          },
        },
        members: {
          include: {
            user: {
              select: { id: true, name: true, email: true, avatar: true },
            },
          },
          orderBy: { id: "asc" },
        },
      },
    }),
    prisma.timeEntry.aggregate({
      where: { projectId },
      _sum: { durationSec: true },
      _count: { _all: true },
    }),
  ]);

  if (!project) return null;

  const formatTask = (
    t: (typeof project.tasks)[number],
    isLinked: boolean
  ) => {
    const timeEntriesTotalSec = t.timeEntries.reduce(
      (sum, entry) => sum + (entry.durationSec || 0),
      0
    );
    return {
      ...t,
      isLinked,
      commentsCount: t._count.comments,
      timeEntriesTotalSec,
      timeEntriesCount: t.timeEntries.length,
    };
  };

  const seenTaskIds = new Set<string>();
  const mergedTasks: Array<ReturnType<typeof formatTask>> = [];

  for (const t of project.tasks) {
    seenTaskIds.add(t.id);
    mergedTasks.push(formatTask(t, false));
  }
  for (const link of project.linkedTasks) {
    if (link.task && !seenTaskIds.has(link.task.id)) {
      seenTaskIds.add(link.task.id);
      mergedTasks.push(formatTask(link.task, true));
    }
  }

  return {
    ...project,
    shareToken:
      access.isOwner || project.shareEnabled ? project.shareToken : null,
    tasks: mergedTasks,
    invites: access.isOwner ? project.invites : [],
    totalLoggedSec: timeAgg._sum.durationSec ?? 0,
    totalTimeEntries: timeAgg._count._all ?? 0,
    myRole: access.role,
  };
}

// Tambah Anggota via Email (pemilik saja)
export async function addMemberToProject(
  projectId: string,
  email: string,
  role: string = "EDITOR"
) {
  if (!isUuid(projectId)) return { error: "Project tidak valid." };
  await assertProjectOwner(projectId);

  if (!ALLOWED_ROLES.includes(role as (typeof ALLOWED_ROLES)[number])) {
    return { error: "Role tidak dikenal." };
  }

  const cleanEmail = String(email ?? "").trim().toLowerCase();
  if (!EMAIL_RE.test(cleanEmail)) {
    return { error: "Format email tidak valid." };
  }

  const userToAdd = await prisma.user.findUnique({
    where: { email: cleanEmail },
  });
  if (!userToAdd) return { error: "Email tidak ditemukan di sistem LockIn." };

  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) return { error: "Project tidak ditemukan." };
  if (project.ownerId === userToAdd.id) {
    return { error: "Kamu adalah pemilik project ini." };
  }

  const existingMember = await prisma.projectMember.findFirst({
    where: { projectId, userId: userToAdd.id },
  });
  if (existingMember) return { error: "User sudah menjadi anggota." };

  await prisma.projectMember.create({
    data: { projectId, userId: userToAdd.id, role },
  });

  await notify(
    project.ownerId,
    `${userToAdd.name || userToAdd.email} bergabung ke project`,
    `Sekarang menjadi ${role === "VIEWER" ? "pengamat" : "editor"} di "${project.name}".`,
    `/dashboard/project/${projectId}`
  );
  await notify(
    userToAdd.id,
    `Kamu ditambahkan ke "${project.name}"`,
    `Peranmu: ${role === "VIEWER" ? "pengamat" : "editor"}.`,
    `/dashboard/project/${projectId}`
  );

  await logProjectActivity(
    projectId,
    project.ownerId,
    "MEMBER_ADDED",
    `Menambahkan ${userToAdd.name || userToAdd.email} sebagai ${role}.`
  );

  revalidatePath(`/dashboard/project/${projectId}`);
  revalidatePath("/dashboard/notifikasi");

  return { success: true };
}

// Ganti role anggota (pemilik saja)
export async function updateMemberRole(
  projectId: string,
  memberId: string,
  role: string
) {
  if (!isUuid(projectId) || !isUuid(memberId)) {
    return { error: "ID tidak valid." };
  }
  const access = await assertProjectOwner(projectId);
  if (!ALLOWED_ROLES.includes(role as (typeof ALLOWED_ROLES)[number])) {
    return { error: "Role tidak dikenal." };
  }

  const { count } = await prisma.projectMember.updateMany({
    where: { id: memberId, projectId },
    data: { role },
  });
  if (!count) return { error: "Anggota tidak ditemukan." };

  await logProjectActivity(
    projectId,
    access.userId,
    "MEMBER_ROLE_UPDATED",
    `Mengubah peran anggota menjadi ${role}.`
  );

  revalidatePath(`/dashboard/project/${projectId}`);
  return { success: true };
}

// Keluarkan anggota (pemilik saja)
export async function removeMember(projectId: string, memberId: string) {
  if (!isUuid(projectId) || !isUuid(memberId)) {
    return { error: "ID tidak valid." };
  }
  const access = await assertProjectOwner(projectId);

  const { count } = await prisma.projectMember.deleteMany({
    where: { id: memberId, projectId },
  });
  if (!count) return { error: "Anggota tidak ditemukan." };

  await logProjectActivity(
    projectId,
    access.userId,
    "MEMBER_REMOVED",
    `Mengeluarkan anggota dari project.`
  );

  revalidatePath(`/dashboard/project/${projectId}`);
  revalidatePath("/dashboard/project");
  return { success: true };
}

export async function removeMemberFromProject(
  projectId: string,
  memberId: string
) {
  return removeMember(projectId, memberId);
}

// Keluar dari project (anggota, bukan pemilik)
export async function leaveProject(projectId: string) {
  const userId = await getCurrentUserId();
  if (!isUuid(projectId)) return { error: "Project tidak valid." };

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { ownerId: true },
  });
  if (!project) return { error: "Project tidak ditemukan." };
  if (project.ownerId === userId) {
    return {
      error: "Pemilik tidak bisa keluar. Hapus project kalau memang mau diakhiri.",
    };
  }

  const { count } = await prisma.projectMember.deleteMany({
    where: { projectId, userId },
  });
  if (!count) return { error: "Kamu bukan anggota project ini." };

  await logProjectActivity(
    projectId,
    userId,
    "MEMBER_LEFT",
    `Anggota keluar dari project.`
  );

  revalidatePath("/dashboard/project");
  return { success: true };
}

export async function getProjectMembers(projectId: string) {
  await getCurrentUserId();
  if (!isUuid(projectId)) throw new Error("Project tidak valid.");
  await assertProjectAccess(projectId);

  const p = await prisma.project.findUnique({
    where: { id: projectId },
    select: {
      owner: { select: { id: true, name: true, email: true, avatar: true } },
      members: {
        select: {
          role: true,
          user: { select: { id: true, name: true, email: true, avatar: true } },
        },
        orderBy: { id: "asc" },
      },
    },
  });
  if (!p) return [];

  const list = [
    {
      id: p.owner.id,
      name: p.owner.name || "Pemilik",
      email: p.owner.email,
      avatar: p.owner.avatar ?? null,
      role: "OWNER",
    },
    ...p.members.map((m) => ({
      id: m.user.id,
      name: m.user.name || "Anggota",
      email: m.user.email,
      avatar: m.user.avatar ?? null,
      role: m.role,
    })),
  ];

  const uniq = new Map(list.map((u) => [u.id, u]));
  return [...uniq.values()];
}

// ==========================================
// PM-06 / PM-07: META PROJECT
// ==========================================
export async function updateProjectMeta(
  projectId: string,
  meta: {
    name?: string;
    description?: string | null;
    status?: string;
    color?: string;
    budgetAmount?: number;
    hourlyRate?: number;
    archive?: boolean;
  }
) {
  if (!isUuid(projectId)) throw new Error("Project tidak valid.");
  const access = await assertProjectEditor(projectId);

  const data: {
    name?: string;
    description?: string | null;
    status?: string;
    color?: string;
    budgetAmount?: number;
    hourlyRate?: number;
    archivedAt?: Date | null;
  } = {};

  if (meta.name !== undefined) {
    data.name = cleanProjectName(meta.name);
  }
  if (meta.description !== undefined) {
    data.description = meta.description
      ? String(meta.description).trim().slice(0, 2000) || null
      : null;
  }
  if (meta.color !== undefined) {
    const c = String(meta.color).trim();
    if (!HEX_COLOR_RE.test(c)) throw new Error("Format warna harus hex #RRGGBB.");
    data.color = c;
  }
  if (meta.budgetAmount !== undefined) {
    const b = Math.round(Number(meta.budgetAmount));
    if (!Number.isFinite(b) || b < 0) throw new Error("Anggaran tidak valid.");
    data.budgetAmount = b;
  }
  if (meta.hourlyRate !== undefined) {
    const r = Math.round(Number(meta.hourlyRate));
    if (!Number.isFinite(r) || r < 0) throw new Error("Tarif per jam tidak valid.");
    data.hourlyRate = r;
  }
  if (meta.archive !== undefined) {
    if (meta.archive) {
      data.status = "ARCHIVED";
      data.archivedAt = new Date();
    } else {
      data.status = "ACTIVE";
      data.archivedAt = null;
    }
  } else if (meta.status !== undefined) {
    if (
      !ALLOWED_PROJECT_STATUSES.includes(
        meta.status as (typeof ALLOWED_PROJECT_STATUSES)[number]
      )
    ) {
      throw new Error("Status project tidak valid.");
    }
    data.status = meta.status;
    data.archivedAt = meta.status === "ARCHIVED" ? new Date() : null;
  }

  const updated = await prisma.project.update({
    where: { id: projectId },
    data,
  });

  await logProjectActivity(
    projectId,
    access.userId,
    "PROJECT_META_UPDATED",
    `Memperbarui detail project "${updated.name}".`
  );

  revalidatePath(`/dashboard/project/${projectId}`);
  revalidatePath("/dashboard/project");
  return updated;
}

// ==========================================
// PM-01 / PM-06: STAGES CRUD
// ==========================================
export async function createProjectStage(
  projectId: string,
  name: string,
  color: string = "#64748B",
  isDone: boolean = false
) {
  if (!isUuid(projectId)) throw new Error("Project tidak valid.");
  const access = await assertProjectEditor(projectId);

  const cleanName = String(name ?? "").trim().slice(0, 80);
  if (!cleanName) throw new Error("Nama tahap tidak boleh kosong.");
  const validColor = HEX_COLOR_RE.test(color.trim())
    ? color.trim()
    : "#64748B";

  const lastStage = await prisma.projectStage.findFirst({
    where: { projectId },
    orderBy: { order: "desc" },
    select: { order: true },
  });

  const stage = await prisma.projectStage.create({
    data: {
      projectId,
      name: cleanName,
      color: validColor,
      order: (lastStage?.order ?? -1) + 1,
      isDone: Boolean(isDone),
    },
  });

  await logProjectActivity(
    projectId,
    access.userId,
    "STAGE_CREATED",
    `Menambah tahap "${stage.name}".`
  );

  revalidatePath(`/dashboard/project/${projectId}`);
  return stage;
}

export async function updateProjectStage(
  stageId: string,
  data: { name?: string; color?: string; order?: number; isDone?: boolean }
) {
  if (!isUuid(stageId)) throw new Error("Tahap project tidak valid.");
  const existing = await prisma.projectStage.findUnique({
    where: { id: stageId },
  });
  if (!existing) throw new Error("Tahap project tidak ditemukan.");

  const access = await assertProjectEditor(existing.projectId);

  const updateData: {
    name?: string;
    color?: string;
    order?: number;
    isDone?: boolean;
  } = {};

  if (data.name !== undefined) {
    const cleanName = String(data.name).trim().slice(0, 80);
    if (!cleanName) throw new Error("Nama tahap tidak boleh kosong.");
    updateData.name = cleanName;
  }
  if (data.color !== undefined) {
    const c = String(data.color).trim();
    if (!HEX_COLOR_RE.test(c)) throw new Error("Format warna tahap tidak valid.");
    updateData.color = c;
  }
  if (data.order !== undefined) {
    const ord = Math.round(Number(data.order));
    if (!Number.isFinite(ord) || ord < 0) throw new Error("Urutan tahap tidak valid.");
    updateData.order = ord;
  }
  if (data.isDone !== undefined) {
    updateData.isDone = Boolean(data.isDone);
  }

  const updated = await prisma.projectStage.update({
    where: { id: stageId },
    data: updateData,
  });

  await logProjectActivity(
    existing.projectId,
    access.userId,
    "STAGE_UPDATED",
    `Memperbarui tahap "${updated.name}".`
  );

  revalidatePath(`/dashboard/project/${existing.projectId}`);
  return updated;
}

export async function deleteProjectStage(stageId: string) {
  if (!isUuid(stageId)) throw new Error("Tahap project tidak valid.");
  const existing = await prisma.projectStage.findUnique({
    where: { id: stageId },
  });
  if (!existing) throw new Error("Tahap project tidak ditemukan.");

  const access = await assertProjectEditor(existing.projectId);
  await prisma.projectStage.delete({ where: { id: stageId } });

  await logProjectActivity(
    existing.projectId,
    access.userId,
    "STAGE_DELETED",
    `Menghapus tahap "${existing.name}".`
  );

  revalidatePath(`/dashboard/project/${existing.projectId}`);
  return { success: true };
}

// ==========================================
// PM-06: MILESTONES CRUD
// ==========================================
export async function createProjectMilestone(
  projectId: string,
  titleOrData:
    | string
    | {
        title: string;
        description?: string | null;
        dueDate?: string | Date | null;
        status?: string;
      },
  dueDateStr?: string,
  descriptionArg?: string
) {
  if (!isUuid(projectId)) throw new Error("Project tidak valid.");
  const access = await assertProjectEditor(projectId);

  const payload =
    typeof titleOrData === "string"
      ? {
          title: titleOrData,
          dueDate: dueDateStr ?? null,
          description: descriptionArg ?? null,
          status: "OPEN",
        }
      : titleOrData;

  const cleanTitle = String(payload?.title ?? "").trim().slice(0, 120);
  if (!cleanTitle) throw new Error("Judul milestone tidak boleh kosong.");
  const cleanDescription = payload?.description
    ? String(payload.description).trim().slice(0, 1000) || null
    : null;
  const dueDate = payload?.dueDate ? parseJakartaDate(payload.dueDate) : null;
  const status =
    payload?.status &&
    ALLOWED_MILESTONE_STATUSES.includes(
      payload.status as (typeof ALLOWED_MILESTONE_STATUSES)[number]
    )
      ? payload.status
      : "OPEN";

  const milestone = await prisma.projectMilestone.create({
    data: {
      projectId,
      title: cleanTitle,
      description: cleanDescription,
      dueDate,
      status,
    },
  });

  await logProjectActivity(
    projectId,
    access.userId,
    "MILESTONE_CREATED",
    `Menambah milestone "${milestone.title}".`
  );

  revalidatePath(`/dashboard/project/${projectId}`);
  return milestone;
}

export async function updateProjectMilestone(
  milestoneId: string,
  data: {
    title?: string;
    description?: string | null;
    dueDate?: string | Date | null;
    status?: string;
  }
) {
  if (!isUuid(milestoneId)) throw new Error("Milestone tidak valid.");
  const existing = await prisma.projectMilestone.findUnique({
    where: { id: milestoneId },
  });
  if (!existing) throw new Error("Milestone tidak ditemukan.");

  const access = await assertProjectEditor(existing.projectId);

  const updateData: {
    title?: string;
    description?: string | null;
    dueDate?: Date | null;
    status?: string;
  } = {};

  if (data.title !== undefined) {
    const cleanTitle = String(data.title).trim().slice(0, 120);
    if (!cleanTitle) throw new Error("Judul milestone tidak boleh kosong.");
    updateData.title = cleanTitle;
  }
  if (data.description !== undefined) {
    updateData.description = data.description
      ? String(data.description).trim().slice(0, 1000) || null
      : null;
  }
  if (data.dueDate !== undefined) {
    updateData.dueDate = data.dueDate ? parseJakartaDate(data.dueDate) : null;
  }
  if (data.status !== undefined) {
    if (
      !ALLOWED_MILESTONE_STATUSES.includes(
        data.status as (typeof ALLOWED_MILESTONE_STATUSES)[number]
      )
    ) {
      throw new Error("Status milestone tidak valid.");
    }
    updateData.status = data.status;
  }

  const updated = await prisma.projectMilestone.update({
    where: { id: milestoneId },
    data: updateData,
  });

  await logProjectActivity(
    existing.projectId,
    access.userId,
    "MILESTONE_UPDATED",
    `Memperbarui milestone "${updated.title}".`
  );

  revalidatePath(`/dashboard/project/${existing.projectId}`);
  return updated;
}

export async function deleteProjectMilestone(milestoneId: string) {
  if (!isUuid(milestoneId)) throw new Error("Milestone tidak valid.");
  const existing = await prisma.projectMilestone.findUnique({
    where: { id: milestoneId },
  });
  if (!existing) throw new Error("Milestone tidak ditemukan.");

  const access = await assertProjectEditor(existing.projectId);
  await prisma.projectMilestone.delete({ where: { id: milestoneId } });

  await logProjectActivity(
    existing.projectId,
    access.userId,
    "MILESTONE_DELETED",
    `Menghapus milestone "${existing.title}".`
  );

  revalidatePath(`/dashboard/project/${existing.projectId}`);
  return { success: true };
}

// ==========================================
// PM-03: COMMENTS, @MENTIONS & ACTIVITY LOG
// ==========================================
export async function getTaskComments(taskId: string) {
  const userId = await getCurrentUserId();
  if (!isUuid(taskId)) throw new Error("Tugas tidak valid.");

  const task = await prisma.task.findUnique({
    where: { id: taskId },
    select: { id: true, userId: true, projectId: true },
  });
  if (!task) throw new Error("Tugas tidak ditemukan.");

  if (task.projectId) {
    await assertProjectAccess(task.projectId);
  } else if (task.userId !== userId) {
    throw new Error("Tugas tidak ditemukan atau bukan milikmu.");
  }

  return prisma.taskComment.findMany({
    where: { taskId },
    orderBy: { createdAt: "asc" },
    include: {
      user: { select: { id: true, name: true, email: true, avatar: true } },
    },
  });
}

function extractMentionMatches(
  body: string,
  candidates: Array<{ id: string; name: string | null; email: string }>
): { mentionedUserIds: string[]; tokens: string[] } {
  const lowerBody = body.toLowerCase();
  const matchedIds = new Set<string>();
  const matchedTokens = new Set<string>();

  const emailRegex = /@([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/g;
  for (const match of body.matchAll(emailRegex)) {
    const tokenEmail = match[1].toLowerCase();
    const hit = candidates.find((c) => c.email.toLowerCase() === tokenEmail);
    if (hit) {
      matchedIds.add(hit.id);
      matchedTokens.add(`@${match[1]}`);
    }
  }

  for (const c of candidates) {
    const nameLower = (c.name || "").trim().toLowerCase();
    if (nameLower.length >= 2) {
      const needle = `@${nameLower}`;
      let idx = lowerBody.indexOf(needle);
      while (idx !== -1) {
        const nextChar = lowerBody[idx + needle.length];
        if (!nextChar || /[\s.,!?;:)\]]/.test(nextChar)) {
          matchedIds.add(c.id);
          matchedTokens.add(`@${c.name!.trim()}`);
          break;
        }
        idx = lowerBody.indexOf(needle, idx + needle.length);
      }
    }
  }

  const handleRegex = /@([a-zA-Z0-9_.-]{2,40})/g;
  for (const match of body.matchAll(handleRegex)) {
    const token = match[1].toLowerCase();
    for (const c of candidates) {
      const nameLower = (c.name || "").trim().toLowerCase();
      const firstWord = nameLower.split(/\s+/)[0] || "";
      const emailLocal = c.email.split("@")[0].toLowerCase();
      if (
        (firstWord.length >= 2 && token === firstWord) ||
        (nameLower && token === nameLower.replace(/\s+/g, "")) ||
        token === emailLocal
      ) {
        matchedIds.add(c.id);
        matchedTokens.add(`@${match[1]}`);
      }
    }
  }

  return {
    mentionedUserIds: [...matchedIds],
    tokens: [...matchedTokens],
  };
}

export async function addTaskComment(taskId: string, body: string) {
  const userId = await getCurrentUserId();
  if (!isUuid(taskId)) throw new Error("Tugas tidak valid.");

  const cleanBody = String(body ?? "").trim().slice(0, 4000);
  if (!cleanBody) throw new Error("Komentar tidak boleh kosong.");

  const task = await prisma.task.findUnique({
    where: { id: taskId },
    select: { id: true, title: true, userId: true, projectId: true },
  });
  if (!task) throw new Error("Tugas tidak ditemukan.");

  if (task.projectId) {
    await assertProjectAccess(task.projectId);
  } else if (task.userId !== userId) {
    throw new Error("Tugas tidak ditemukan atau bukan milikmu.");
  }

  let mentionedUserIds: string[] = [];
  let tokens: string[] = [];

  if (task.projectId) {
    const proj = await prisma.project.findUnique({
      where: { id: task.projectId },
      select: {
        owner: { select: { id: true, name: true, email: true } },
        members: {
          select: { user: { select: { id: true, name: true, email: true } } },
        },
      },
    });
    if (proj) {
      const candidates = [proj.owner, ...proj.members.map((m) => m.user)];
      const parsed = extractMentionMatches(cleanBody, candidates);
      mentionedUserIds = parsed.mentionedUserIds;
      tokens = parsed.tokens;
    }
  }

  const comment = await prisma.taskComment.create({
    data: {
      taskId,
      userId,
      body: cleanBody,
      mentionsJson:
        mentionedUserIds.length > 0
          ? JSON.stringify({ mentionedUserIds, tokens })
          : null,
    },
    include: {
      user: { select: { id: true, name: true, email: true, avatar: true } },
    },
  });

  const authorLabel = comment.user.name || comment.user.email || "Rekan tim";
  const excerpt = cleanBody.slice(0, 140);

  if (task.projectId) {
    for (const targetId of mentionedUserIds) {
      if (targetId === userId) continue;
      await notify(
        targetId,
        `${authorLabel} menyebutmu di "${task.title}"`,
        excerpt,
        `/dashboard/project/${task.projectId}`
      );
    }

    await logProjectActivity(
      task.projectId,
      userId,
      "TASK_COMMENTED",
      `${authorLabel} berkomentar pada "${task.title}": "${cleanBody.slice(0, 120)}"`,
      task.id
    );
    revalidatePath(`/dashboard/project/${task.projectId}`);
  }

  return comment;
}

export async function getProjectActivity(projectId: string, limit: number = 30) {
  if (!isUuid(projectId)) throw new Error("Project tidak valid.");
  await assertProjectAccess(projectId);

  const safeTake = Math.min(100, Math.max(1, Math.round(Number(limit) || 30)));
  return prisma.activityLog.findMany({
    where: { projectId },
    orderBy: { createdAt: "desc" },
    take: safeTake,
    include: {
      user: { select: { id: true, name: true, avatar: true } },
    },
  });
}

// ==========================================
// PM-08: INVITES & CLIENT PORTAL
// ==========================================
export async function createProjectInvite(
  projectId: string,
  email: string,
  role: string = "EDITOR"
) {
  if (!isUuid(projectId)) return { error: "Project tidak valid." };
  const access = await assertProjectOwner(projectId);

  if (!ALLOWED_ROLES.includes(role as (typeof ALLOWED_ROLES)[number])) {
    return { error: "Role tidak dikenal." };
  }

  const cleanEmail = String(email ?? "").trim().toLowerCase();
  if (!EMAIL_RE.test(cleanEmail) || cleanEmail.length > 254) {
    return { error: "Format email tidak valid." };
  }

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: {
      id: true,
      name: true,
      owner: { select: { id: true, email: true } },
    },
  });
  if (!project) return { error: "Project tidak ditemukan." };
  if (project.owner.email.toLowerCase() === cleanEmail) {
    return { error: "Kamu adalah pemilik project ini." };
  }

  const existingUser = await prisma.user.findUnique({
    where: { email: cleanEmail },
    select: { id: true, name: true },
  });
  if (existingUser) {
    const alreadyMember = await prisma.projectMember.findUnique({
      where: {
        projectId_userId: { projectId, userId: existingUser.id },
      },
      select: { id: true },
    });
    if (alreadyMember) {
      return { error: "User sudah menjadi anggota." };
    }
  }

  await prisma.projectInvite.updateMany({
    where: { projectId, email: cleanEmail, status: "PENDING" },
    data: { status: "REVOKED" },
  });

  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

  const invite = await prisma.projectInvite.create({
    data: {
      projectId,
      email: cleanEmail,
      role,
      token,
      invitedById: access.userId,
      status: "PENDING",
      expiresAt,
    },
  });

  const inviteUrl = `/invites/${token}`;
  const apiUrl = `/api/invites/${token}`;

  if (existingUser) {
    await notify(
      existingUser.id,
      `Undangan bergabung ke "${project.name}"`,
      `Kamu diundang sebagai ${role === "VIEWER" ? "pengamat" : "editor"}.`,
      inviteUrl
    );
  }

  await logProjectActivity(
    projectId,
    access.userId,
    "INVITE_CREATED",
    `Mengirim undangan (${role}) ke ${cleanEmail}.`
  );

  revalidatePath(`/dashboard/project/${projectId}`);
  revalidatePath("/dashboard/notifikasi");

  return {
    success: true,
    invite,
    inviteUrl,
    apiUrl,
  };
}

export async function toggleProjectSharePortal(
  projectId: string,
  enabled: boolean
) {
  if (!isUuid(projectId)) throw new Error("Project tidak valid.");
  const access = await assertProjectOwner(projectId);

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { id: true, shareToken: true },
  });
  if (!project) throw new Error("Project tidak ditemukan.");

  const shareToken =
    enabled && !project.shareToken
      ? randomBytes(24).toString("base64url")
      : project.shareToken;

  const updated = await prisma.project.update({
    where: { id: projectId },
    data: {
      shareEnabled: Boolean(enabled),
      ...(shareToken ? { shareToken } : {}),
    },
    select: { shareEnabled: true, shareToken: true },
  });

  await logProjectActivity(
    projectId,
    access.userId,
    updated.shareEnabled ? "PORTAL_ENABLED" : "PORTAL_DISABLED",
    updated.shareEnabled
      ? "Mengaktifkan tautan portal klien."
      : "Menonaktifkan tautan portal klien."
  );

  revalidatePath(`/dashboard/project/${projectId}`);

  return {
    success: true,
    shareEnabled: updated.shareEnabled,
    shareToken: updated.shareToken,
    shareUrl: updated.shareToken ? `/share/project/${updated.shareToken}` : null,
  };
}

// ==========================================
// PM-09: AUTOMATION RULES CRUD
// ==========================================
export async function createProjectRule(
  projectId: string,
  data: {
    name: string;
    triggerType: string;
    actionType: string;
    configJson?: string | null;
    enabled?: boolean;
  }
) {
  if (!isUuid(projectId)) throw new Error("Project tidak valid.");
  const access = await assertProjectEditor(projectId);

  const cleanName = String(data.name ?? "").trim().slice(0, 120);
  if (!cleanName) throw new Error("Nama aturan tidak boleh kosong.");

  const triggerType = String(data.triggerType ?? "").trim().slice(0, 60);
  if (!triggerType) throw new Error("Pemicu aturan tidak valid.");

  const actionType = String(data.actionType ?? "").trim();
  if (
    !ALLOWED_RULE_ACTIONS.includes(
      actionType as (typeof ALLOWED_RULE_ACTIONS)[number]
    )
  ) {
    throw new Error("Aksi aturan tidak dikenal.");
  }

  let configJson: string | null = null;
  if (data.configJson) {
    const trimmed = String(data.configJson).trim();
    if (trimmed.length > 4000) {
      throw new Error("Konfigurasi aturan terlalu panjang.");
    }
    try {
      JSON.parse(trimmed);
    } catch {
      throw new Error("Konfigurasi aturan harus berupa JSON valid.");
    }
    configJson = trimmed;
  }

  const rule = await prisma.projectRule.create({
    data: {
      projectId,
      name: cleanName,
      triggerType,
      actionType,
      configJson,
      enabled: data.enabled !== undefined ? Boolean(data.enabled) : true,
    },
  });

  await logProjectActivity(
    projectId,
    access.userId,
    "RULE_CREATED",
    `Membuat aturan otomasi "${rule.name}" (${rule.triggerType} -> ${rule.actionType}).`
  );

  revalidatePath(`/dashboard/project/${projectId}`);
  return rule;
}

export async function toggleProjectRule(ruleId: string, enabled?: boolean) {
  if (!isUuid(ruleId)) throw new Error("Aturan tidak valid.");
  const existing = await prisma.projectRule.findUnique({
    where: { id: ruleId },
  });
  if (!existing) throw new Error("Aturan tidak ditemukan.");

  const access = await assertProjectEditor(existing.projectId);
  const nextEnabled =
    typeof enabled === "boolean" ? enabled : !existing.enabled;

  const updated = await prisma.projectRule.update({
    where: { id: ruleId },
    data: { enabled: nextEnabled },
  });

  await logProjectActivity(
    existing.projectId,
    access.userId,
    "RULE_TOGGLED",
    `${updated.enabled ? "Mengaktifkan" : "Menonaktifkan"} aturan "${updated.name}".`
  );

  revalidatePath(`/dashboard/project/${existing.projectId}`);
  return updated;
}

export async function deleteProjectRule(ruleId: string) {
  if (!isUuid(ruleId)) throw new Error("Aturan tidak valid.");
  const existing = await prisma.projectRule.findUnique({
    where: { id: ruleId },
  });
  if (!existing) throw new Error("Aturan tidak ditemukan.");

  const access = await assertProjectEditor(existing.projectId);
  await prisma.projectRule.delete({ where: { id: ruleId } });

  await logProjectActivity(
    existing.projectId,
    access.userId,
    "RULE_DELETED",
    `Menghapus aturan "${existing.name}".`
  );

  revalidatePath(`/dashboard/project/${existing.projectId}`);
  return { success: true };
}
