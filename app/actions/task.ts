"use server";

import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { getSessionUserId } from "@/lib/session";
import {
  assertProjectEditor,
  assertProjectAccess,
  requireProjectEditor,
  projectMemberIds,
  isUuid,
} from "@/lib/project-access";
import { invalidateTaskCachesForUsers, parseJakartaDate } from "@/lib/date-local";
import { evaluateProjectRules } from "@/lib/project-rules";

export type TaskWorkflowState =
  | "TODO"
  | "IN_PROGRESS"
  | "WAITING"
  | "IN_REVIEW"
  | "DONE";

export type TaskRecurrenceRule = "NONE" | "DAILY" | "WEEKLY" | "MONTHLY";

export type TaskExtraPayload = {
  workflowState?: string;
  stageId?: string | null;
  milestoneId?: string | null;
  parentId?: string | null;
  startDate?: string | Date | null;
  recurrenceRule?: string | null;
  estimatedMinutes?: number;
  customFieldsJson?: string | null;
};

const KUADRAN = ["Q1", "Q2", "Q3", "Q4"] as const;
const WORKFLOW_STATES: readonly TaskWorkflowState[] = [
  "TODO",
  "IN_PROGRESS",
  "WAITING",
  "IN_REVIEW",
  "DONE",
];
const RECURRENCE_RULES: readonly TaskRecurrenceRule[] = [
  "NONE",
  "DAILY",
  "WEEKLY",
  "MONTHLY",
];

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
  if (!userId) throw new Error("Anda belum login!");
  return userId;
}

function bersihkanJudul(title: unknown) {
  const judul = String(title ?? "").trim().slice(0, 200);
  if (!judul) throw new Error("Judul tugas tidak boleh kosong.");
  return judul;
}

function normalizeWorkflowState(
  state: unknown,
  fallback: TaskWorkflowState = "TODO"
): TaskWorkflowState {
  if (
    typeof state === "string" &&
    WORKFLOW_STATES.includes(state as TaskWorkflowState)
  ) {
    return state as TaskWorkflowState;
  }
  return fallback;
}

function normalizeRecurrenceRule(rule: unknown): TaskRecurrenceRule | null {
  if (rule === null || rule === undefined || rule === "") return null;
  if (
    typeof rule === "string" &&
    RECURRENCE_RULES.includes(rule as TaskRecurrenceRule)
  ) {
    return rule as TaskRecurrenceRule;
  }
  throw new Error("Aturan pengulangan tidak valid.");
}

function normalizeEstimatedMinutes(val: unknown): number {
  if (val === undefined || val === null || val === "") return 0;
  const n = Math.round(Number(val));
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(n, 60 * 24 * 365);
}

function normalizeCustomFieldsJson(val: unknown): string | null {
  if (val === undefined || val === null || val === "") return null;
  if (typeof val !== "string") {
    throw new Error("Format customFieldsJson tidak valid.");
  }
  const trimmed = val.trim();
  if (!trimmed) return null;
  if (trimmed.length > 10000) {
    throw new Error("customFieldsJson terlalu besar (maks 10 KB).");
  }
  try {
    JSON.parse(trimmed);
  } catch {
    throw new Error("customFieldsJson harus berupa JSON valid.");
  }
  return trimmed;
}

function shiftDateByRecurrence(base: Date, rule: TaskRecurrenceRule): Date {
  const next = new Date(base.getTime());
  if (rule === "DAILY") {
    next.setTime(next.getTime() + 24 * 60 * 60 * 1000);
    return next;
  }
  if (rule === "WEEKLY") {
    next.setTime(next.getTime() + 7 * 24 * 60 * 60 * 1000);
    return next;
  }
  if (rule === "MONTHLY") {
    const day = next.getUTCDate();
    next.setUTCDate(1);
    next.setUTCMonth(next.getUTCMonth() + 1);
    const maxDay = new Date(
      Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)
    ).getUTCDate();
    next.setUTCDate(Math.min(day, maxDay));
    return next;
  }
  return next;
}

async function logTaskActivity(
  projectId: string | null | undefined,
  userId: string,
  taskId: string | null | undefined,
  action: string,
  detail: string
) {
  if (!projectId) return;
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
    console.error("TASK ACTIVITY LOG ERROR:", err);
  }
}

async function spawnRecurringTaskIfNeeded(
  task: {
    id: string;
    title: string;
    quadrant: string;
    type: string;
    note: string | null;
    userId: string;
    assigneeId: string | null;
    projectId: string | null;
    stageId: string | null;
    milestoneId: string | null;
    parentId: string | null;
    startDate: Date | null;
    dueDate: Date | null;
    endDate: Date | null;
    recurrenceRule: string | null;
    estimatedMinutes: number;
    customFieldsJson: string | null;
  },
  actingUserId: string
) {
  if (
    task.recurrenceRule !== "DAILY" &&
    task.recurrenceRule !== "WEEKLY" &&
    task.recurrenceRule !== "MONTHLY"
  ) {
    return null;
  }
  const rule = task.recurrenceRule;
  const baseDue = task.dueDate ?? new Date();
  const nextDue = shiftDateByRecurrence(baseDue, rule);
  const nextStart = task.startDate
    ? shiftDateByRecurrence(task.startDate, rule)
    : null;
  const nextEnd = task.endDate
    ? shiftDateByRecurrence(task.endDate, rule)
    : null;

  const created = await prisma.task.create({
    data: {
      title: task.title,
      quadrant: task.quadrant,
      status: "TODO",
      workflowState: "TODO",
      type: task.type,
      note: task.note,
      userId: task.userId,
      assigneeId: task.assigneeId,
      projectId: task.projectId,
      stageId: task.stageId,
      milestoneId: task.milestoneId,
      parentId: task.parentId,
      startDate: nextStart,
      dueDate: nextDue,
      endDate: nextEnd,
      recurrenceRule: rule,
      estimatedMinutes: task.estimatedMinutes,
      customFieldsJson: task.customFieldsJson,
    },
  });

  await logTaskActivity(
    task.projectId,
    actingUserId,
    created.id,
    "TASK_RECURRENCE_SPAWNED",
    `Tugas berulang (${rule}) "${created.title}" dijadwalkan ulang otomatis.`
  );

  return created;
}

// projectId + assigneeId dari client divalidasi di sini, sekali untuk semua.
async function siapkanTautan(projectId?: string, assigneeId?: string) {
  const pid = projectId && projectId.trim() ? projectId.trim() : null;
  if (pid) await requireProjectEditor(pid);

  let aid: string | null = null;
  if (assigneeId && assigneeId.trim()) {
    if (!pid)
      throw new Error("Penanggung jawab hanya untuk tugas di dalam project.");
    const boleh = await projectMemberIds(pid);
    if (!boleh.includes(assigneeId.trim()))
      throw new Error("Orang itu bukan anggota project ini.");
    aid = assigneeId.trim();
  }
  return { pid, aid };
}

async function resolveProjectRelations(
  projectId: string | null,
  actingUserId: string,
  extra?: TaskExtraPayload
) {
  let stageId: string | null | undefined = undefined;
  if (extra?.stageId !== undefined) {
    if (!extra.stageId) {
      stageId = null;
    } else {
      if (!isUuid(extra.stageId)) throw new Error("Tahap project tidak valid.");
      if (!projectId)
        throw new Error("Tahap hanya berlaku untuk tugas di dalam project.");
      const stage = await prisma.projectStage.findFirst({
        where: { id: extra.stageId, projectId },
        select: { id: true },
      });
      if (!stage) throw new Error("Tahap project tidak ditemukan.");
      stageId = stage.id;
    }
  }

  let milestoneId: string | null | undefined = undefined;
  if (extra?.milestoneId !== undefined) {
    if (!extra.milestoneId) {
      milestoneId = null;
    } else {
      if (!isUuid(extra.milestoneId)) throw new Error("Milestone tidak valid.");
      if (!projectId)
        throw new Error(
          "Milestone hanya berlaku untuk tugas di dalam project."
        );
      const milestone = await prisma.projectMilestone.findFirst({
        where: { id: extra.milestoneId, projectId },
        select: { id: true },
      });
      if (!milestone) throw new Error("Milestone project tidak ditemukan.");
      milestoneId = milestone.id;
    }
  }

  let parentId: string | null | undefined = undefined;
  if (extra?.parentId !== undefined) {
    if (!extra.parentId) {
      parentId = null;
    } else {
      if (!isUuid(extra.parentId))
        throw new Error("Tugas induk tidak valid.");
      const parent = await prisma.task.findUnique({
        where: { id: extra.parentId },
        select: { id: true, userId: true, projectId: true },
      });
      if (!parent) throw new Error("Tugas induk tidak ditemukan.");
      if (parent.projectId) {
        await assertProjectEditor(parent.projectId);
        if (projectId && parent.projectId !== projectId) {
          throw new Error("Subtugas harus berada di project yang sama.");
        }
      } else if (parent.userId !== actingUserId) {
        throw new Error("Tugas induk tidak ditemukan atau bukan milikmu.");
      }
      parentId = parent.id;
    }
  }

  return { stageId, milestoneId, parentId };
}

// Tugas pribadi: hanya pemilik barisnya yang boleh ubah.
// Tugas di dalam project: pemilik project atau anggota ber-role EDITOR.
async function assertTaskWritable(id: string) {
  const userId = await getCurrentUserId();
  if (!isUuid(id)) throw new Error("Tugas tidak valid.");
  const task = await prisma.task.findUnique({
    where: { id },
    select: {
      id: true,
      title: true,
      quadrant: true,
      status: true,
      workflowState: true,
      type: true,
      note: true,
      userId: true,
      projectId: true,
      stageId: true,
      milestoneId: true,
      parentId: true,
      startDate: true,
      dueDate: true,
      endDate: true,
      assigneeId: true,
      recurrenceRule: true,
      estimatedMinutes: true,
      customFieldsJson: true,
      completedAt: true,
    },
  });
  if (!task) throw new Error("Tugas tidak ditemukan.");

  if (task.projectId) await assertProjectEditor(task.projectId);
  else if (task.userId !== userId)
    throw new Error("Tugas tidak ditemukan atau bukan milikmu.");

  return task;
}

function revalidateTaskPaths(projectIds: Array<string | null | undefined>) {
  revalidatePath("/dashboard/task");
  revalidatePath("/dashboard/jadwal");
  const seen = new Set<string>();
  for (const pid of projectIds) {
    if (pid && !seen.has(pid)) {
      seen.add(pid);
      revalidatePath(`/dashboard/project/${pid}`);
    }
  }
}

export async function getProjects() {
  const userId = await getCurrentUserId();
  return await prisma.project.findMany({
    where: {
      OR: [
        { ownerId: userId },
        { members: { some: { userId, role: "EDITOR" } } },
      ],
    },
    select: { id: true, name: true },
    orderBy: { createdAt: "desc" },
  });
}

// ==========================================
// 1. CREATE (DUAL-AXIS + BACKWARD COMPAT)
// ==========================================
export async function createTask(
  title: string,
  quadrant: string,
  dueDateStr?: string,
  projectId?: string,
  type: string = "TASK",
  endDateStr?: string,
  note?: string,
  assigneeId?: string,
  extra?: TaskExtraPayload
) {
  const judul = bersihkanJudul(title);
  const kuadran = KUADRAN.includes(quadrant as (typeof KUADRAN)[number])
    ? quadrant
    : "Q2";
  const { pid, aid } = await siapkanTautan(projectId, assigneeId);
  const userId = await getCurrentUserId();

  if (pid) await assertProjectEditor(pid);

  const due = dueDateStr ? parseJakartaDate(dueDateStr) : null;
  const end = endDateStr ? parseJakartaDate(endDateStr) : null;
  const start = extra?.startDate ? parseJakartaDate(extra.startDate) : null;
  const workflowState = normalizeWorkflowState(extra?.workflowState, "TODO");
  const status = workflowState === "DONE" ? "DONE" : "TODO";
  const recurrenceRule = normalizeRecurrenceRule(extra?.recurrenceRule);
  const estimatedMinutes = normalizeEstimatedMinutes(extra?.estimatedMinutes);
  const customFieldsJson = normalizeCustomFieldsJson(extra?.customFieldsJson);
  const rel = await resolveProjectRelations(pid, userId, extra);

  const created = await prisma.task.create({
    data: {
      title: judul,
      quadrant: kuadran,
      status,
      workflowState,
      completedAt: status === "DONE" ? new Date() : null,
      type,
      userId,
      assigneeId: aid,
      startDate: start,
      dueDate: due,
      endDate: end,
      note: note || null,
      projectId: pid,
      stageId: rel.stageId ?? null,
      milestoneId: rel.milestoneId ?? null,
      parentId: rel.parentId ?? null,
      recurrenceRule,
      estimatedMinutes,
      customFieldsJson,
    },
  });

  if (pid) {
    await logTaskActivity(
      pid,
      userId,
      created.id,
      "TASK_CREATED",
      `Membuat tugas "${created.title}" (${created.quadrant}/${created.workflowState}).`
    );
    await evaluateProjectRules({
      projectId: pid,
      userId,
      trigger: "TASK_CREATED",
      taskId: created.id,
      quadrant: created.quadrant,
      workflowState: created.workflowState,
    });
  }

  revalidateTaskPaths([pid]);
  await invalidateScope(userId, [pid], [aid], due);
  return created;
}

// 2. READ
export async function getTasks() {
  const userId = await getCurrentUserId();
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
        {
          extraProjects: {
            some: {
              project: {
                OR: [{ ownerId: userId }, { members: { some: { userId } } }],
              },
            },
          },
        },
      ],
    },
    include: {
      project: { select: { name: true, color: true } },
      assignee: { select: { id: true, name: true, avatar: true } },
      stage: { select: { id: true, name: true, color: true, isDone: true } },
      milestone: { select: { id: true, title: true, status: true } },
      subtasks: {
        select: {
          id: true,
          title: true,
          status: true,
          workflowState: true,
          assigneeId: true,
        },
        orderBy: { createdAt: "asc" },
      },
      checklistItems: { orderBy: { order: "asc" } },
      extraProjects: {
        include: {
          project: { select: { id: true, name: true, color: true } },
        },
      },
      _count: { select: { comments: true, subtasks: true, checklistItems: true } },
    },
    orderBy: { createdAt: "desc" },
  });
}

// 3. UPDATE STATUS (Sinkron status + workflowState + recurrence + rules)
export async function toggleTaskStatus(id: string, currentStatus: string) {
  const existing = await assertTaskWritable(id);
  const userId = await getCurrentUserId();
  const newStatus = currentStatus === "TODO" ? "DONE" : "TODO";
  const newWorkflowState: TaskWorkflowState =
    newStatus === "DONE" ? "DONE" : "TODO";

  const updated = await prisma.task.update({
    where: { id },
    data: {
      status: newStatus,
      workflowState: newWorkflowState,
      completedAt: newStatus === "DONE" ? new Date() : null,
    },
  });

  let spawnedDue: Date | null = null;
  if (existing.status !== "DONE" && newStatus === "DONE") {
    const spawned = await spawnRecurringTaskIfNeeded(existing, userId);
    spawnedDue = spawned?.dueDate ?? null;
  }

  if (existing.projectId) {
    await logTaskActivity(
      existing.projectId,
      userId,
      existing.id,
      newStatus === "DONE" ? "TASK_COMPLETED" : "TASK_REOPENED",
      `${newStatus === "DONE" ? "Menyelesaikan" : "Membuka kembali"} tugas "${existing.title}".`
    );

    const sharedVisited = new Set<string>();
    if (newStatus === "DONE") {
      if (existing.parentId) {
        await evaluateProjectRules({
          projectId: existing.projectId,
          userId,
          trigger: "SUBTASK_DONE",
          taskId: existing.id,
          quadrant: updated.quadrant,
          workflowState: updated.workflowState,
          visited: sharedVisited,
        });
      }
      await evaluateProjectRules({
        projectId: existing.projectId,
        userId,
        trigger: "TASK_DONE",
        taskId: existing.id,
        quadrant: updated.quadrant,
        workflowState: updated.workflowState,
        visited: sharedVisited,
      });
    } else {
      await evaluateProjectRules({
        projectId: existing.projectId,
        userId,
        trigger: "WORKFLOW_CHANGED",
        taskId: existing.id,
        quadrant: updated.quadrant,
        workflowState: updated.workflowState,
        visited: sharedVisited,
      });
    }
  }

  revalidateTaskPaths([existing.projectId]);
  await invalidateScope(
    userId,
    [existing.projectId],
    [existing.userId, existing.assigneeId],
    existing.dueDate,
    spawnedDue
  );
}

// ==========================================
// 4. UPDATE DETAILS (DUAL-AXIS + BACKWARD COMPAT)
// ==========================================
export async function editTask(
  id: string,
  title: string,
  quadrant: string,
  dueDateStr?: string,
  projectId?: string,
  type: string = "TASK",
  endDateStr?: string,
  note?: string,
  assigneeId?: string,
  extra?: TaskExtraPayload
) {
  const judul = bersihkanJudul(title);
  const kuadran = KUADRAN.includes(quadrant as (typeof KUADRAN)[number])
    ? quadrant
    : "Q2";
  const { pid, aid } = await siapkanTautan(projectId, assigneeId);
  const existing = await assertTaskWritable(id);
  const userId = await getCurrentUserId();
  if (pid) await assertProjectEditor(pid);

  const newDue = dueDateStr ? parseJakartaDate(dueDateStr) : null;
  const newEnd = endDateStr ? parseJakartaDate(endDateStr) : null;

  const projectChanged = existing.projectId !== pid;
  const rel = await resolveProjectRelations(pid, userId, extra);

  const updateData: {
    title: string;
    quadrant: string;
    type: string;
    dueDate: Date | null;
    endDate: Date | null;
    note: string | null;
    projectId: string | null;
    assigneeId: string | null;
    workflowState?: TaskWorkflowState;
    status?: string;
    completedAt?: Date | null;
    stageId?: string | null;
    milestoneId?: string | null;
    parentId?: string | null;
    startDate?: Date | null;
    recurrenceRule?: TaskRecurrenceRule | null;
    estimatedMinutes?: number;
    customFieldsJson?: string | null;
  } = {
    title: judul,
    quadrant: kuadran,
    type,
    dueDate: newDue,
    endDate: newEnd,
    note: note || null,
    projectId: pid,
    assigneeId: aid,
  };

  if (projectChanged) {
    if (extra?.stageId === undefined) updateData.stageId = null;
    if (extra?.milestoneId === undefined) updateData.milestoneId = null;
  }
  if (rel.stageId !== undefined) updateData.stageId = rel.stageId;
  if (rel.milestoneId !== undefined) updateData.milestoneId = rel.milestoneId;
  if (rel.parentId !== undefined) {
    if (rel.parentId === id) throw new Error("Tugas tidak bisa menjadi induk dirinya sendiri.");
    updateData.parentId = rel.parentId;
  }
  if (extra?.startDate !== undefined) {
    updateData.startDate = extra.startDate
      ? parseJakartaDate(extra.startDate)
      : null;
  }
  if (extra?.recurrenceRule !== undefined) {
    updateData.recurrenceRule = normalizeRecurrenceRule(extra.recurrenceRule);
  }
  if (extra?.estimatedMinutes !== undefined) {
    updateData.estimatedMinutes = normalizeEstimatedMinutes(
      extra.estimatedMinutes
    );
  }
  if (extra?.customFieldsJson !== undefined) {
    updateData.customFieldsJson = normalizeCustomFieldsJson(
      extra.customFieldsJson
    );
  }
  if (extra?.workflowState !== undefined) {
    const nextWf = normalizeWorkflowState(
      extra.workflowState,
      normalizeWorkflowState(existing.workflowState, "TODO")
    );
    updateData.workflowState = nextWf;
    updateData.status = nextWf === "DONE" ? "DONE" : "TODO";
    updateData.completedAt =
      nextWf === "DONE" ? (existing.completedAt ?? new Date()) : null;
  }

  const updated = await prisma.task.update({
    where: { id },
    data: updateData,
  });

  let spawnedDue: Date | null = null;
  if (
    existing.workflowState !== "DONE" &&
    existing.status !== "DONE" &&
    updated.workflowState === "DONE"
  ) {
    const spawned = await spawnRecurringTaskIfNeeded(updated, userId);
    spawnedDue = spawned?.dueDate ?? null;
  }

  const activeProjectId = pid ?? existing.projectId;
  if (activeProjectId) {
    await logTaskActivity(
      activeProjectId,
      userId,
      updated.id,
      "TASK_UPDATED",
      `Memperbarui tugas "${updated.title}".`
    );
    const sharedVisited = new Set<string>();
    await evaluateProjectRules({
      projectId: activeProjectId,
      userId,
      trigger: "TASK_UPDATED",
      taskId: updated.id,
      quadrant: updated.quadrant,
      workflowState: updated.workflowState,
      visited: sharedVisited,
    });
    if (existing.quadrant !== updated.quadrant) {
      await evaluateProjectRules({
        projectId: activeProjectId,
        userId,
        trigger: "QUADRANT_CHANGED",
        taskId: updated.id,
        quadrant: updated.quadrant,
        workflowState: updated.workflowState,
        visited: sharedVisited,
      });
    }
  }

  revalidateTaskPaths([existing.projectId, pid]);
  await invalidateScope(
    userId,
    [existing.projectId, pid],
    [existing.userId, existing.assigneeId, aid],
    existing.dueDate,
    newDue,
    spawnedDue
  );
}

// 5. DELETE
export async function deleteTask(id: string) {
  const existing = await assertTaskWritable(id);
  const userId = await getCurrentUserId();
  await prisma.task.delete({ where: { id } });
  if (existing.projectId) {
    await logTaskActivity(
      existing.projectId,
      userId,
      null,
      "TASK_DELETED",
      `Menghapus tugas "${existing.title}".`
    );
  }
  revalidateTaskPaths([existing.projectId]);
  await invalidateScope(
    userId,
    [existing.projectId],
    [existing.userId, existing.assigneeId],
    existing.dueDate
  );
}

// Pindah kuadran lewat drag & drop (tanpa mengubah field lain).
export async function moveTask(id: string, quadrant: string) {
  const existing = await assertTaskWritable(id);
  const userId = await getCurrentUserId();
  if (!KUADRAN.includes(quadrant as (typeof KUADRAN)[number])) {
    return { success: false };
  }

  const tugas = await prisma.task.update({ where: { id }, data: { quadrant } });

  if (existing.projectId) {
    await logTaskActivity(
      existing.projectId,
      userId,
      tugas.id,
      "TASK_MOVED",
      `Memindahkan "${tugas.title}" ke kuadran ${quadrant}.`
    );
    const sharedVisited = new Set<string>();
    await evaluateProjectRules({
      projectId: existing.projectId,
      userId,
      trigger: "QUADRANT_CHANGED",
      taskId: tugas.id,
      quadrant: tugas.quadrant,
      workflowState: tugas.workflowState,
      visited: sharedVisited,
    });
    await evaluateProjectRules({
      projectId: existing.projectId,
      userId,
      trigger: "TASK_MOVED",
      taskId: tugas.id,
      quadrant: tugas.quadrant,
      workflowState: tugas.workflowState,
      visited: sharedVisited,
    });
  }

  revalidateTaskPaths([existing.projectId]);
  await invalidateScope(
    userId,
    [existing.projectId],
    [existing.userId, existing.assigneeId],
    tugas.dueDate
  );
  return { success: true };
}

// Anggota project (untuk dropdown penanggung jawab tugas).
export async function getProjectMembers(projectId: string) {
  await getCurrentUserId();
  if (!isUuid(projectId)) throw new Error("Project tidak valid.");
  await assertProjectAccess(projectId);
  const p = await prisma.project.findUnique({
    where: { id: projectId },
    select: {
      owner: { select: { id: true, name: true, avatar: true } },
      members: {
        select: { user: { select: { id: true, name: true, avatar: true } } },
      },
    },
  });
  if (!p) return [];
  const daftar = [p.owner, ...p.members.map((m) => m.user)].filter(Boolean);
  const unik = new Map(
    daftar.map((u) => [
      u.id,
      { id: u.id, name: u.name || "Anggota", avatar: u.avatar ?? null },
    ])
  );
  return [...unik.values()];
}

// ==========================================
// 6. DUAL-AXIS WORKFLOW, SUBTASKS, CHECKLIST, DEPENDENCIES & MULTI-HOMING
// ==========================================
export async function updateTaskWorkflowState(
  taskId: string,
  workflowState: string,
  stageId?: string | null
) {
  const userId = await getCurrentUserId();
  if (!isUuid(taskId)) throw new Error("Tugas tidak valid.");
  if (!WORKFLOW_STATES.includes(workflowState as TaskWorkflowState)) {
    throw new Error("Status workflow tidak valid.");
  }

  const existing = await assertTaskWritable(taskId);
  const nextState = workflowState as TaskWorkflowState;
  const nextStatus = nextState === "DONE" ? "DONE" : "TODO";

  let resolvedStageId: string | null | undefined = undefined;
  if (stageId !== undefined) {
    if (!stageId) {
      resolvedStageId = null;
    } else {
      if (!isUuid(stageId)) throw new Error("Tahap project tidak valid.");
      if (!existing.projectId) {
        throw new Error("Tahap hanya tersedia untuk tugas di dalam project.");
      }
      const stage = await prisma.projectStage.findFirst({
        where: { id: stageId, projectId: existing.projectId },
        select: { id: true },
      });
      if (!stage) throw new Error("Tahap project tidak ditemukan.");
      resolvedStageId = stage.id;
    }
  }

  const updated = await prisma.task.update({
    where: { id: taskId },
    data: {
      workflowState: nextState,
      status: nextStatus,
      completedAt:
        nextState === "DONE" ? (existing.completedAt ?? new Date()) : null,
      ...(resolvedStageId !== undefined ? { stageId: resolvedStageId } : {}),
    },
  });

  let spawnedDue: Date | null = null;
  if (
    existing.workflowState !== "DONE" &&
    existing.status !== "DONE" &&
    nextState === "DONE"
  ) {
    const spawned = await spawnRecurringTaskIfNeeded(updated, userId);
    spawnedDue = spawned?.dueDate ?? null;
  }

  if (existing.projectId) {
    await logTaskActivity(
      existing.projectId,
      userId,
      updated.id,
      "WORKFLOW_CHANGED",
      `Mengubah status "${updated.title}" dari ${existing.workflowState} ke ${nextState}.`
    );

    const sharedVisited = new Set<string>();
    await evaluateProjectRules({
      projectId: existing.projectId,
      userId,
      trigger: "WORKFLOW_CHANGED",
      taskId: updated.id,
      quadrant: updated.quadrant,
      workflowState: nextState,
      visited: sharedVisited,
    });

    if (nextState === "DONE") {
      if (existing.parentId) {
        await evaluateProjectRules({
          projectId: existing.projectId,
          userId,
          trigger: "SUBTASK_DONE",
          taskId: updated.id,
          quadrant: updated.quadrant,
          workflowState: nextState,
          visited: sharedVisited,
        });
      }
      await evaluateProjectRules({
        projectId: existing.projectId,
        userId,
        trigger: "TASK_DONE",
        taskId: updated.id,
        quadrant: updated.quadrant,
        workflowState: nextState,
        visited: sharedVisited,
      });
    }
  }

  revalidateTaskPaths([existing.projectId]);
  await invalidateScope(
    userId,
    [existing.projectId],
    [existing.userId, existing.assigneeId],
    existing.dueDate,
    spawnedDue
  );
  return updated;
}

export async function createSubtask(
  parentId: string,
  title: string,
  assigneeId?: string
) {
  const userId = await getCurrentUserId();
  if (!isUuid(parentId)) throw new Error("Tugas induk tidak valid.");
  const parent = await assertTaskWritable(parentId);
  const cleanTitle = bersihkanJudul(title);

  let validAssigneeId: string | null = null;
  if (assigneeId && assigneeId.trim()) {
    const aid = assigneeId.trim();
    if (!isUuid(aid)) throw new Error("Penanggung jawab tidak valid.");
    if (!parent.projectId) {
      throw new Error("Penanggung jawab hanya untuk tugas di dalam project.");
    }
    const memberIds = await projectMemberIds(parent.projectId);
    if (!memberIds.includes(aid)) {
      throw new Error("Orang itu bukan anggota project ini.");
    }
    validAssigneeId = aid;
  }

  const subtask = await prisma.task.create({
    data: {
      title: cleanTitle,
      quadrant: parent.quadrant,
      status: "TODO",
      workflowState: "TODO",
      type: "TASK",
      userId,
      projectId: parent.projectId,
      parentId: parent.id,
      assigneeId: validAssigneeId,
    },
    include: {
      assignee: { select: { id: true, name: true, avatar: true } },
    },
  });

  if (parent.projectId) {
    await logTaskActivity(
      parent.projectId,
      userId,
      subtask.id,
      "SUBTASK_CREATED",
      `Menambahkan subtugas "${subtask.title}" pada "${parent.title}".`
    );
    await evaluateProjectRules({
      projectId: parent.projectId,
      userId,
      trigger: "TASK_CREATED",
      taskId: subtask.id,
      quadrant: subtask.quadrant,
      workflowState: subtask.workflowState,
    });
  }

  revalidateTaskPaths([parent.projectId]);
  await invalidateScope(
    userId,
    [parent.projectId],
    [parent.userId, validAssigneeId],
    parent.dueDate
  );
  return subtask;
}

export async function addChecklistItem(taskId: string, title: string) {
  const userId = await getCurrentUserId();
  if (!isUuid(taskId)) throw new Error("Tugas tidak valid.");
  const task = await assertTaskWritable(taskId);
  const cleanTitle = String(title ?? "").trim().slice(0, 200);
  if (!cleanTitle) throw new Error("Judul item checklist tidak boleh kosong.");

  const last = await prisma.taskChecklistItem.findFirst({
    where: { taskId },
    orderBy: { order: "desc" },
    select: { order: true },
  });

  const item = await prisma.taskChecklistItem.create({
    data: {
      taskId,
      title: cleanTitle,
      order: (last?.order ?? -1) + 1,
    },
  });

  await logTaskActivity(
    task.projectId,
    userId,
    task.id,
    "CHECKLIST_ADDED",
    `Menambah checklist "${item.title}" pada "${task.title}".`
  );

  revalidateTaskPaths([task.projectId]);
  return item;
}

export async function toggleChecklistItem(itemId: string) {
  const userId = await getCurrentUserId();
  if (!isUuid(itemId)) throw new Error("Item checklist tidak valid.");

  const existing = await prisma.taskChecklistItem.findUnique({
    where: { id: itemId },
    include: {
      task: { select: { id: true, title: true, userId: true, projectId: true } },
    },
  });
  if (!existing) throw new Error("Item checklist tidak ditemukan.");

  if (existing.task.projectId) {
    await assertProjectEditor(existing.task.projectId);
  } else if (existing.task.userId !== userId) {
    throw new Error("Item checklist bukan milikmu.");
  }

  const updated = await prisma.taskChecklistItem.update({
    where: { id: itemId },
    data: { done: !existing.done },
  });

  await logTaskActivity(
    existing.task.projectId,
    userId,
    existing.task.id,
    "CHECKLIST_TOGGLED",
    `${updated.done ? "Mencentang" : "Membatalkan"} checklist "${updated.title}".`
  );

  revalidateTaskPaths([existing.task.projectId]);
  return updated;
}

export async function deleteChecklistItem(itemId: string) {
  const userId = await getCurrentUserId();
  if (!isUuid(itemId)) throw new Error("Item checklist tidak valid.");

  const existing = await prisma.taskChecklistItem.findUnique({
    where: { id: itemId },
    include: {
      task: { select: { id: true, title: true, userId: true, projectId: true } },
    },
  });
  if (!existing) throw new Error("Item checklist tidak ditemukan.");

  if (existing.task.projectId) {
    await assertProjectEditor(existing.task.projectId);
  } else if (existing.task.userId !== userId) {
    throw new Error("Item checklist bukan milikmu.");
  }

  await prisma.taskChecklistItem.delete({ where: { id: itemId } });

  await logTaskActivity(
    existing.task.projectId,
    userId,
    existing.task.id,
    "CHECKLIST_DELETED",
    `Menghapus checklist "${existing.title}".`
  );

  revalidateTaskPaths([existing.task.projectId]);
  return { success: true };
}

async function createsDependencyCycle(
  blockingTaskId: string,
  blockedTaskId: string
): Promise<boolean> {
  const queue: string[] = [blockedTaskId];
  const seen = new Set<string>();
  while (queue.length > 0) {
    const current = queue.shift()!;
    if (current === blockingTaskId) return true;
    if (seen.has(current)) continue;
    seen.add(current);
    const outgoing = await prisma.taskDependency.findMany({
      where: { blockingTaskId: current },
      select: { blockedTaskId: true },
    });
    for (const edge of outgoing) {
      if (!seen.has(edge.blockedTaskId)) {
        queue.push(edge.blockedTaskId);
      }
    }
  }
  return false;
}

export async function addTaskDependency(
  blockingTaskId: string,
  blockedTaskId: string
) {
  const userId = await getCurrentUserId();
  if (!isUuid(blockingTaskId) || !isUuid(blockedTaskId)) {
    throw new Error("ID tugas ketergantungan tidak valid.");
  }
  if (blockingTaskId === blockedTaskId) {
    throw new Error("Tugas tidak dapat memblokir dirinya sendiri.");
  }

  const [blockingTask, blockedTask] = await Promise.all([
    assertTaskWritable(blockingTaskId),
    assertTaskWritable(blockedTaskId),
  ]);

  if (await createsDependencyCycle(blockingTaskId, blockedTaskId)) {
    throw new Error("Ketergantungan melingkar tidak diperbolehkan.");
  }

  const dependency = await prisma.taskDependency.upsert({
    where: {
      blockingTaskId_blockedTaskId: { blockingTaskId, blockedTaskId },
    },
    update: {},
    create: { blockingTaskId, blockedTaskId },
  });

  const targetProjectId = blockedTask.projectId ?? blockingTask.projectId;
  await logTaskActivity(
    targetProjectId,
    userId,
    blockedTask.id,
    "DEPENDENCY_ADDED",
    `"${blockingTask.title}" ditetapkan memblokir "${blockedTask.title}".`
  );

  revalidateTaskPaths([blockingTask.projectId, blockedTask.projectId]);
  return dependency;
}

export async function removeTaskDependency(id: string) {
  const userId = await getCurrentUserId();
  if (!isUuid(id)) throw new Error("ID ketergantungan tidak valid.");

  const existing = await prisma.taskDependency.findUnique({
    where: { id },
    include: {
      blockingTask: { select: { id: true, title: true, projectId: true, userId: true } },
      blockedTask: { select: { id: true, title: true, projectId: true, userId: true } },
    },
  });
  if (!existing) throw new Error("Ketergantungan tidak ditemukan.");

  await assertTaskWritable(existing.blockedTaskId);

  await prisma.taskDependency.delete({ where: { id } });

  const targetProjectId =
    existing.blockedTask.projectId ?? existing.blockingTask.projectId;
  await logTaskActivity(
    targetProjectId,
    userId,
    existing.blockedTask.id,
    "DEPENDENCY_REMOVED",
    `Menghapus ketergantungan "${existing.blockingTask.title}" -> "${existing.blockedTask.title}".`
  );

  revalidateTaskPaths([
    existing.blockingTask.projectId,
    existing.blockedTask.projectId,
  ]);
  return { success: true };
}

export async function linkTaskToProject(taskId: string, projectId: string) {
  const userId = await getCurrentUserId();
  if (!isUuid(taskId) || !isUuid(projectId)) {
    throw new Error("ID tugas atau project tidak valid.");
  }

  const [task] = await Promise.all([
    assertTaskWritable(taskId),
    requireProjectEditor(projectId),
  ]);

  if (task.projectId === projectId) {
    return { success: true, alreadyPrimary: true };
  }

  const link = await prisma.taskProjectLink.upsert({
    where: { taskId_projectId: { taskId, projectId } },
    update: {},
    create: { taskId, projectId },
  });

  await logTaskActivity(
    projectId,
    userId,
    task.id,
    "TASK_LINKED",
    `Menautkan tugas "${task.title}" ke project ini.`
  );

  revalidateTaskPaths([task.projectId, projectId]);
  await invalidateScope(userId, [projectId], [task.userId], task.dueDate);
  return { success: true, link };
}

export async function unlinkTaskFromProject(taskId: string, projectId: string) {
  const userId = await getCurrentUserId();
  if (!isUuid(taskId) || !isUuid(projectId)) {
    throw new Error("ID tugas atau project tidak valid.");
  }

  await requireProjectEditor(projectId);
  const task = await prisma.task.findUnique({
    where: { id: taskId },
    select: { id: true, title: true, projectId: true, userId: true, dueDate: true },
  });
  if (!task) throw new Error("Tugas tidak ditemukan.");

  const deleted = await prisma.taskProjectLink.deleteMany({
    where: { taskId, projectId },
  });

  if (deleted.count > 0) {
    await logTaskActivity(
      projectId,
      userId,
      task.id,
      "TASK_UNLINKED",
      `Melepas tautan tugas "${task.title}" dari project ini.`
    );
  }

  revalidateTaskPaths([task.projectId, projectId]);
  await invalidateScope(userId, [projectId], [task.userId], task.dueDate);
  return { success: deleted.count > 0 };
}
