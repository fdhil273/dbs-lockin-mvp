import { prisma } from "@/lib/prisma";
import { notify } from "@/lib/notify";
import { isUuid } from "@/lib/project-access";

export type ProjectRuleTrigger =
  | "TASK_CREATED"
  | "TASK_UPDATED"
  | "TASK_MOVED"
  | "WORKFLOW_CHANGED"
  | "QUADRANT_CHANGED"
  | "SUBTASK_DONE"
  | "TASK_DONE"
  | (string & {});

export type ProjectRuleAction =
  | "SET_QUADRANT_Q1"
  | "MOVE_TO_REVIEW"
  | "NOTIFY_OWNER"
  | "COMPLETE_PARENT"
  | (string & {});

export interface EvaluateProjectRulesInput {
  projectId: string;
  userId: string;
  trigger: ProjectRuleTrigger;
  taskId?: string | null;
  quadrant?: string | null;
  workflowState?: string | null;
  depth?: number;
  visited?: Set<string>;
}

interface ParsedRuleConfig {
  whenQuadrant?: string;
  whenWorkflowState?: string;
  quadrant?: string;
  workflowState?: string;
  targetState?: string;
  message?: string;
}

const MAX_RULE_DEPTH = 3;

function parseRuleConfig(raw: string | null): ParsedRuleConfig {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as ParsedRuleConfig;
    }
  } catch {
    // Abaikan config JSON yang tidak valid agar aturan lain tetap berjalan.
  }
  return {};
}

function matchesCondition(
  config: ParsedRuleConfig,
  input: EvaluateProjectRulesInput
): boolean {
  const expectedQuad = config.whenQuadrant ?? config.quadrant;
  if (expectedQuad && input.quadrant && expectedQuad !== input.quadrant) {
    return false;
  }
  if (expectedQuad && !input.quadrant) {
    return false;
  }

  const expectedState = config.whenWorkflowState ?? config.workflowState;
  if (expectedState && input.workflowState && expectedState !== input.workflowState) {
    return false;
  }
  if (expectedState && !input.workflowState) {
    return false;
  }

  return true;
}

/**
 * Evaluates enabled ProjectRule automations for a project event with recursion & cycle guards.
 */
export async function evaluateProjectRules(
  input: EvaluateProjectRulesInput
): Promise<{ executedCount: number; actions: string[] }> {
  const depth = input.depth ?? 0;
  if (depth >= MAX_RULE_DEPTH) {
    return { executedCount: 0, actions: [] };
  }
  if (!isUuid(input.projectId)) {
    return { executedCount: 0, actions: [] };
  }

  const visited = input.visited ?? new Set<string>();
  const actions: string[] = [];

  try {
    const rules = await prisma.projectRule.findMany({
      where: {
        projectId: input.projectId,
        enabled: true,
        triggerType: input.trigger,
      },
      orderBy: { createdAt: "asc" },
    });

    if (rules.length === 0) {
      return { executedCount: 0, actions: [] };
    }

    const [project, task] = await Promise.all([
      prisma.project.findUnique({
        where: { id: input.projectId },
        select: { id: true, name: true, ownerId: true },
      }),
      input.taskId && isUuid(input.taskId)
        ? prisma.task.findFirst({
            where: { id: input.taskId, projectId: input.projectId },
            select: {
              id: true,
              title: true,
              quadrant: true,
              status: true,
              workflowState: true,
              parentId: true,
            },
          })
        : Promise.resolve(null),
    ]);

    if (!project) {
      return { executedCount: 0, actions: [] };
    }

    for (const rule of rules) {
      const visitKey = `${rule.id}:${input.taskId ?? "project"}`;
      if (visited.has(visitKey)) continue;

      const config = parseRuleConfig(rule.configJson);
      if (!matchesCondition(config, input)) continue;

      visited.add(visitKey);

      try {
        if (rule.actionType === "SET_QUADRANT_Q1") {
          if (!task || task.quadrant === "Q1") continue;
          await prisma.task.update({
            where: { id: task.id },
            data: { quadrant: "Q1" },
          });
          await prisma.activityLog.create({
            data: {
              projectId: project.id,
              userId: input.userId,
              taskId: task.id,
              action: "RULE_SET_QUADRANT_Q1",
              detail: `Aturan "${rule.name}" memindahkan "${task.title}" ke Q1.`,
            },
          });
          actions.push("SET_QUADRANT_Q1");
        } else if (rule.actionType === "MOVE_TO_REVIEW") {
          if (!task || task.workflowState === "IN_REVIEW") continue;
          await prisma.task.update({
            where: { id: task.id },
            data: {
              workflowState: "IN_REVIEW",
              status: "TODO",
              completedAt: null,
            },
          });
          await prisma.activityLog.create({
            data: {
              projectId: project.id,
              userId: input.userId,
              taskId: task.id,
              action: "RULE_MOVE_TO_REVIEW",
              detail: `Aturan "${rule.name}" memindahkan "${task.title}" ke IN_REVIEW.`,
            },
          });
          actions.push("MOVE_TO_REVIEW");
        } else if (rule.actionType === "NOTIFY_OWNER") {
          const body =
            config.message?.trim() ||
            (task
              ? `Tugas "${task.title}" memicu aturan "${rule.name}" (${input.trigger}).`
              : `Aktivitas proyek "${project.name}" memicu aturan "${rule.name}".`);
          await notify(
            project.ownerId,
            `[${project.name}] ${rule.name}`,
            body,
            `/dashboard/project/${project.id}`
          );
          await prisma.activityLog.create({
            data: {
              projectId: project.id,
              userId: input.userId,
              taskId: task?.id ?? null,
              action: "RULE_NOTIFY_OWNER",
              detail: `Aturan "${rule.name}" mengirim notifikasi ke pemilik proyek.`,
            },
          });
          actions.push("NOTIFY_OWNER");
        } else if (rule.actionType === "COMPLETE_PARENT") {
          if (!task?.parentId) continue;
          const parent = await prisma.task.findUnique({
            where: { id: task.parentId },
            select: {
              id: true,
              title: true,
              projectId: true,
              status: true,
              workflowState: true,
              subtasks: {
                select: { id: true, status: true, workflowState: true },
              },
            },
          });
          if (!parent || parent.subtasks.length === 0) continue;

          const allSubtasksDone = parent.subtasks.every(
            (sub) => sub.workflowState === "DONE" || sub.status === "DONE"
          );
          if (!allSubtasksDone) continue;

          const targetState =
            config.targetState === "IN_REVIEW" ? "IN_REVIEW" : "DONE";
          if (parent.workflowState === targetState) continue;

          const markDone = targetState === "DONE";
          await prisma.task.update({
            where: { id: parent.id },
            data: {
              workflowState: targetState,
              status: markDone ? "DONE" : "TODO",
              completedAt: markDone ? new Date() : null,
            },
          });

          const targetProjectId = parent.projectId ?? project.id;
          await prisma.activityLog.create({
            data: {
              projectId: targetProjectId,
              userId: input.userId,
              taskId: parent.id,
              action: "RULE_COMPLETE_PARENT",
              detail: `Aturan "${rule.name}" mengubah induk "${parent.title}" ke ${targetState} karena semua subtugas selesai.`,
            },
          });
          actions.push("COMPLETE_PARENT");

          await evaluateProjectRules({
            projectId: targetProjectId,
            userId: input.userId,
            trigger: markDone ? "TASK_DONE" : "WORKFLOW_CHANGED",
            taskId: parent.id,
            workflowState: targetState,
            depth: depth + 1,
            visited,
          });
        }
      } catch (ruleError) {
        console.error("PROJECT RULE ACTION ERROR:", rule.id, ruleError);
      }
    }
  } catch (error) {
    console.error("EVALUATE PROJECT RULES ERROR:", error);
  }

  return { executedCount: actions.length, actions };
}
