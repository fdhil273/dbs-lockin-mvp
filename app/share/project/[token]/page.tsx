import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  Calendar,
  CheckCircle2,
  Circle,
  Clock,
  Flag,
  FolderKanban,
  Layers,
  Lock,
  User,
} from "lucide-react";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

const SAFE_HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

const PROJECT_STATUS_STYLES: Record<string, { label: string; badgeClass: string }> = {
  ACTIVE: {
    label: "Active",
    badgeClass:
      "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/60 dark:bg-emerald-950/60 dark:text-emerald-300",
  },
  ON_HOLD: {
    label: "On Hold",
    badgeClass:
      "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/60 dark:text-amber-300",
  },
  COMPLETED: {
    label: "Completed",
    badgeClass:
      "border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-800/60 dark:bg-blue-950/60 dark:text-blue-300",
  },
  ARCHIVED: {
    label: "Archived",
    badgeClass:
      "border-slate-200 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300",
  },
};

const WORKFLOW_STATE_STYLES: Record<string, { label: string; badgeClass: string }> = {
  TODO: {
    label: "To Do",
    badgeClass:
      "border-slate-200 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300",
  },
  IN_PROGRESS: {
    label: "In Progress",
    badgeClass:
      "border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-800/70 dark:bg-blue-950/60 dark:text-blue-300",
  },
  WAITING: {
    label: "Waiting",
    badgeClass:
      "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/60 dark:text-amber-300",
  },
  IN_REVIEW: {
    label: "In Review",
    badgeClass:
      "border-violet-200 bg-violet-50 text-violet-700 dark:border-violet-800/70 dark:bg-violet-950/60 dark:text-violet-300",
  },
  DONE: {
    label: "Done",
    badgeClass:
      "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300",
  },
};

const QUADRANT_STYLES: Record<string, string> = {
  Q1: "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800/60 dark:bg-rose-950/50 dark:text-rose-300",
  Q2: "border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-800/60 dark:bg-blue-950/50 dark:text-blue-300",
  Q3: "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/50 dark:text-amber-300",
  Q4: "border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300",
};

function isValidShareToken(token: string): boolean {
  return token.length >= 8 && token.length <= 128 && /^[a-zA-Z0-9_-]+$/.test(token);
}

function safeHexColor(raw: string | null | undefined, fallback = "#334EAC"): string {
  return raw && SAFE_HEX_COLOR_RE.test(raw) ? raw : fallback;
}

function formatYmd(date: Date | null | undefined): string {
  if (!date) return "";
  return date.toLocaleDateString("en-US", {
    timeZone: "Asia/Jakarta",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function isTaskDone(task: { workflowState: string; status: string }): boolean {
  return task.workflowState === "DONE" || task.status === "DONE";
}

function resolvedWorkflowState(task: { workflowState: string; status: string }): string {
  if (task.status === "DONE") return "DONE";
  return WORKFLOW_STATE_STYLES[task.workflowState] ? task.workflowState : "TODO";
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ token: string }>;
}): Promise<Metadata> {
  const { token } = await params;
  const cleanToken = String(token || "").trim();
  if (!isValidShareToken(cleanToken)) {
    return { title: "Not Found — LockIn", robots: { index: false, follow: false } };
  }

  const project = await prisma.project.findFirst({
    where: { shareToken: cleanToken, shareEnabled: true },
    select: { name: true },
  });

  if (!project) {
    return { title: "Not Found — LockIn", robots: { index: false, follow: false } };
  }

  return {
    title: `${project.name} — LockIn Project Portal`,
    description: "Read-only client & guest project progress portal.",
    robots: { index: false, follow: false },
  };
}

export default async function SharedProjectPortalPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const cleanToken = String(token || "").trim();
  if (!isValidShareToken(cleanToken)) {
    notFound();
  }

  // Strictly project ONLY non-sensitive fields: never member emails, Finance, budget/hourlyRate, or private files.
  const project = await prisma.project.findFirst({
    where: { shareToken: cleanToken, shareEnabled: true },
    select: {
      id: true,
      name: true,
      description: true,
      status: true,
      color: true,
      createdAt: true,
      owner: { select: { name: true } },
      milestones: {
        orderBy: [{ dueDate: "asc" }, { createdAt: "asc" }],
        select: {
          id: true,
          title: true,
          description: true,
          dueDate: true,
          status: true,
        },
      },
      stages: {
        orderBy: { order: "asc" },
        select: {
          id: true,
          name: true,
          color: true,
          order: true,
          isDone: true,
        },
      },
      tasks: {
        orderBy: [{ position: "asc" }, { createdAt: "desc" }],
        select: {
          id: true,
          title: true,
          workflowState: true,
          status: true,
          quadrant: true,
          dueDate: true,
          endDate: true,
          milestoneId: true,
          stageId: true,
          assignee: { select: { name: true } },
        },
      },
    },
  });

  if (!project) {
    notFound();
  }

  const accentColor = safeHexColor(project.color);
  const statusMeta = PROJECT_STATUS_STYLES[project.status] ?? PROJECT_STATUS_STYLES.ACTIVE;

  const totalTasks = project.tasks.length;
  const doneTasks = project.tasks.filter(isTaskDone).length;
  const inProgressTasks = project.tasks.filter(
    (t) => !isTaskDone(t) && (t.workflowState === "IN_PROGRESS" || t.workflowState === "IN_REVIEW"),
  ).length;
  const progressPct = totalTasks > 0 ? Math.round((doneTasks / totalTasks) * 100) : 0;

  const stageById = new Map(project.stages.map((s) => [s.id, s]));
  const milestoneById = new Map(project.milestones.map((m) => [m.id, m]));

  return (
    <div className="min-h-screen bg-[#F8F9FB] text-galaxy dark:bg-[#0B101B] dark:text-slate-100">
      <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6 lg:px-8">
        {/* Project Header & Overall Progress */}
        <header className="mb-6 overflow-hidden rounded-3xl border border-venus/50 bg-white shadow-sm dark:border-slate-800 dark:bg-[#111827]">
          <div className="h-2 w-full" style={{ backgroundColor: accentColor }} />
          <div className="p-6">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0 space-y-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-planetary/10 px-3 py-1 text-xs font-bold text-planetary dark:bg-blue-950/70 dark:text-blue-300">
                    <FolderKanban className="h-3.5 w-3.5" />
                    Client Project Portal
                  </span>
                  <span
                    className={`inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-bold ${statusMeta.badgeClass}`}
                  >
                    {statusMeta.label}
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                    <Lock className="h-3 w-3" />
                    Read-only
                  </span>
                </div>

                <h1 className="text-2xl font-extrabold tracking-tight text-galaxy sm:text-3xl dark:text-white">
                  {project.name}
                </h1>

                {project.description && (
                  <p className="max-w-3xl text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                    {project.description}
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 pt-1 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <span className="inline-flex items-center gap-1.5">
                    <User className="h-3.5 w-3.5 text-planetary dark:text-blue-400" />
                    Owner: {project.owner?.name || "Project Owner"}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <Calendar className="h-3.5 w-3.5 text-planetary dark:text-blue-400" />
                    Created {formatYmd(project.createdAt)}
                  </span>
                </div>
              </div>

              {/* Overall Completion Metric */}
              <div className="shrink-0 rounded-2xl border border-slate-100 bg-slate-50/80 px-5 py-3.5 text-left sm:text-right dark:border-slate-800 dark:bg-slate-900/60">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Overall Progress
                </p>
                <p className="mt-0.5 text-2xl font-extrabold text-galaxy dark:text-white">
                  {progressPct}%
                </p>
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  {doneTasks} / {totalTasks} tasks done
                </p>
              </div>
            </div>

            {/* Overall Progress Bar */}
            <div className="mt-5 space-y-2">
              <div className="h-3 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                <div
                  className="h-full rounded-full transition-all"
                  style={{
                    width: `${progressPct}%`,
                    backgroundColor: accentColor,
                  }}
                />
              </div>

              <div className="grid grid-cols-2 gap-3 pt-2 sm:grid-cols-4">
                <div className="rounded-xl border border-slate-100 bg-slate-50/70 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-900/40">
                  <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    Total Tasks
                  </p>
                  <p className="text-lg font-extrabold text-galaxy dark:text-white">{totalTasks}</p>
                </div>
                <div className="rounded-xl border border-slate-100 bg-slate-50/70 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-900/40">
                  <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    Completed
                  </p>
                  <p className="text-lg font-extrabold text-emerald-600 dark:text-emerald-400">
                    {doneTasks}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-100 bg-slate-50/70 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-900/40">
                  <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    In Progress
                  </p>
                  <p className="text-lg font-extrabold text-blue-600 dark:text-blue-400">
                    {inProgressTasks}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-100 bg-slate-50/70 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-900/40">
                  <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    Milestones
                  </p>
                  <p className="text-lg font-extrabold text-galaxy dark:text-white">
                    {project.milestones.length}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </header>

        {/* Stages & Milestones Summary */}
        {(project.stages.length > 0 || project.milestones.length > 0) && (
          <div className="mb-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
            {/* Stages Summary */}
            <section className="rounded-3xl border border-venus/50 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-[#111827]">
              <div className="mb-4 flex items-center gap-2">
                <Layers className="h-4 w-4 text-planetary dark:text-blue-400" />
                <h2 className="text-sm font-extrabold uppercase tracking-wider text-galaxy dark:text-slate-200">
                  Workflow Stages
                </h2>
              </div>

              {project.stages.length > 0 ? (
                <div className="space-y-2.5">
                  {project.stages.map((stage) => {
                    const stageTasks = project.tasks.filter((t) => t.stageId === stage.id);
                    const stageDone = stageTasks.filter(isTaskDone).length;
                    const stageColor = safeHexColor(stage.color, "#64748B");
                    return (
                      <div
                        key={stage.id}
                        className="flex items-center justify-between gap-3 rounded-2xl border border-slate-100 bg-slate-50/70 px-4 py-3 dark:border-slate-800 dark:bg-slate-900/50"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <span
                            className="h-3 w-3 shrink-0 rounded-full"
                            style={{ backgroundColor: stageColor }}
                          />
                          <span className="truncate text-sm font-bold text-galaxy dark:text-slate-100">
                            {stage.name}
                          </span>
                          {stage.isDone && (
                            <span className="rounded-md bg-emerald-100 px-2 py-0.5 text-[10px] font-bold uppercase text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300">
                              Done Stage
                            </span>
                          )}
                        </div>
                        <span className="shrink-0 text-xs font-bold text-slate-500 dark:text-slate-400">
                          {stageDone}/{stageTasks.length} tasks
                        </span>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="text-sm italic text-slate-500 dark:text-slate-400">
                  No custom stages configured.
                </p>
              )}
            </section>

            {/* Milestones List */}
            <section className="rounded-3xl border border-venus/50 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-[#111827]">
              <div className="mb-4 flex items-center gap-2">
                <Flag className="h-4 w-4 text-planetary dark:text-blue-400" />
                <h2 className="text-sm font-extrabold uppercase tracking-wider text-galaxy dark:text-slate-200">
                  Milestones
                </h2>
              </div>

              {project.milestones.length > 0 ? (
                <div className="space-y-3">
                  {project.milestones.map((ms) => {
                    const msTasks = project.tasks.filter((t) => t.milestoneId === ms.id);
                    const msDone = msTasks.filter(isTaskDone).length;
                    const msPct =
                      msTasks.length > 0
                        ? Math.round((msDone / msTasks.length) * 100)
                        : ms.status === "COMPLETED" || ms.status === "DONE"
                          ? 100
                          : 0;
                    const isClosed =
                      ms.status === "COMPLETED" || ms.status === "DONE" || ms.status === "CLOSED";
                    return (
                      <div
                        key={ms.id}
                        className="rounded-2xl border border-slate-100 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-900/50"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <h3 className="text-sm font-bold text-galaxy dark:text-slate-100">
                              {ms.title}
                            </h3>
                            {ms.description && (
                              <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                                {ms.description}
                              </p>
                            )}
                          </div>
                          <span
                            className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                              isClosed
                                ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300"
                                : "bg-blue-100 text-blue-700 dark:bg-blue-950/70 dark:text-blue-300"
                            }`}
                          >
                            {ms.status}
                          </span>
                        </div>

                        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                          <span className="inline-flex items-center gap-1">
                            <Clock className="h-3.5 w-3.5" />
                            {ms.dueDate ? `Due ${formatYmd(ms.dueDate)}` : "No target date"}
                          </span>
                          <span className="font-bold text-galaxy dark:text-slate-200">
                            {msDone}/{msTasks.length} tasks ({msPct}%)
                          </span>
                        </div>
                        <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                          <div
                            className="h-full rounded-full bg-planetary dark:bg-blue-500"
                            style={{ width: `${msPct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="text-sm italic text-slate-500 dark:text-slate-400">
                  No milestones added yet.
                </p>
              )}
            </section>
          </div>
        )}

        {/* Tasks List (Desktop Table + Mobile Cards) */}
        <section className="rounded-3xl border border-venus/50 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-[#111827]">
          <div className="mb-4 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-planetary dark:text-blue-400" />
              <h2 className="text-sm font-extrabold uppercase tracking-wider text-galaxy dark:text-slate-200">
                Project Deliverables &amp; Tasks
              </h2>
            </div>
            <span className="text-xs font-semibold text-slate-400 dark:text-slate-500">
              {totalTasks} total
            </span>
          </div>

          {project.tasks.length === 0 ? (
            <p className="py-8 text-center text-sm italic text-slate-500 dark:text-slate-400">
              No tasks in this project yet.
            </p>
          ) : (
            <>
              {/* Desktop Table */}
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-100 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:text-slate-400">
                      <th className="py-3 pr-4">Task</th>
                      <th className="py-3 px-3">State</th>
                      <th className="py-3 px-3">Priority</th>
                      <th className="py-3 px-3">Stage / Milestone</th>
                      <th className="py-3 px-3">Assignee</th>
                      <th className="py-3 pl-3 text-right">Due Date</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {project.tasks.map((task) => {
                      const done = isTaskDone(task);
                      const stateKey = resolvedWorkflowState(task);
                      const stateMeta = WORKFLOW_STATE_STYLES[stateKey] ?? WORKFLOW_STATE_STYLES.TODO;
                      const quadClass =
                        QUADRANT_STYLES[task.quadrant] ?? QUADRANT_STYLES.Q4;
                      const stage = task.stageId ? stageById.get(task.stageId) : undefined;
                      const milestone = task.milestoneId
                        ? milestoneById.get(task.milestoneId)
                        : undefined;
                      const dueLabel = formatYmd(task.dueDate);
                      const endLabel = formatYmd(task.endDate);

                      return (
                        <tr
                          key={task.id}
                          className="hover:bg-slate-50/60 dark:hover:bg-slate-900/40"
                        >
                          <td className="py-3.5 pr-4">
                            <div className="flex items-center gap-2.5">
                              {done ? (
                                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
                              ) : (
                                <Circle className="h-4 w-4 shrink-0 text-slate-300 dark:text-slate-600" />
                              )}
                              <span
                                className={`font-semibold ${
                                  done
                                    ? "line-through text-slate-400 dark:text-slate-500"
                                    : "text-galaxy dark:text-slate-100"
                                }`}
                              >
                                {task.title}
                              </span>
                            </div>
                          </td>
                          <td className="py-3.5 px-3">
                            <span
                              className={`inline-flex items-center rounded-lg border px-2 py-0.5 text-[11px] font-bold whitespace-nowrap ${stateMeta.badgeClass}`}
                            >
                              {stateMeta.label}
                            </span>
                          </td>
                          <td className="py-3.5 px-3">
                            <span
                              className={`inline-flex items-center rounded-lg border px-2 py-0.5 text-[11px] font-bold ${quadClass}`}
                            >
                              {task.quadrant}
                            </span>
                          </td>
                          <td className="py-3.5 px-3 text-xs text-slate-600 dark:text-slate-300">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {stage && (
                                <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium dark:bg-slate-800">
                                  <span
                                    className="h-2 w-2 rounded-full"
                                    style={{ backgroundColor: safeHexColor(stage.color, "#64748B") }}
                                  />
                                  {stage.name}
                                </span>
                              )}
                              {milestone && (
                                <span className="inline-flex items-center gap-1 rounded-md bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300">
                                  <Flag className="h-2.5 w-2.5" />
                                  {milestone.title}
                                </span>
                              )}
                              {!stage && !milestone && (
                                <span className="text-slate-400 dark:text-slate-500">—</span>
                              )}
                            </div>
                          </td>
                          <td className="py-3.5 px-3 text-xs font-medium text-slate-700 dark:text-slate-300">
                            {task.assignee?.name || "Unassigned"}
                          </td>
                          <td className="py-3.5 pl-3 text-right text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                            {dueLabel
                              ? endLabel && endLabel !== dueLabel
                                ? `${dueLabel} – ${endLabel}`
                                : dueLabel
                              : "—"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile Cards */}
              <div className="space-y-3 md:hidden">
                {project.tasks.map((task) => {
                  const done = isTaskDone(task);
                  const stateKey = resolvedWorkflowState(task);
                  const stateMeta = WORKFLOW_STATE_STYLES[stateKey] ?? WORKFLOW_STATE_STYLES.TODO;
                  const quadClass = QUADRANT_STYLES[task.quadrant] ?? QUADRANT_STYLES.Q4;
                  const stage = task.stageId ? stageById.get(task.stageId) : undefined;
                  const milestone = task.milestoneId
                    ? milestoneById.get(task.milestoneId)
                    : undefined;
                  const dueLabel = formatYmd(task.dueDate);

                  return (
                    <div
                      key={task.id}
                      className="rounded-2xl border border-slate-100 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-900/50"
                    >
                      <div className="flex items-start gap-2.5">
                        {done ? (
                          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
                        ) : (
                          <Circle className="mt-0.5 h-4 w-4 shrink-0 text-slate-300 dark:text-slate-600" />
                        )}
                        <div className="min-w-0 flex-1 space-y-2">
                          <p
                            className={`text-sm font-bold ${
                              done
                                ? "line-through text-slate-400 dark:text-slate-500"
                                : "text-galaxy dark:text-slate-100"
                            }`}
                          >
                            {task.title}
                          </p>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-bold ${stateMeta.badgeClass}`}
                            >
                              {stateMeta.label}
                            </span>
                            <span
                              className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-bold ${quadClass}`}
                            >
                              {task.quadrant}
                            </span>
                            {stage && (
                              <span className="inline-flex items-center gap-1 rounded-md bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                                <span
                                  className="h-2 w-2 rounded-full"
                                  style={{ backgroundColor: safeHexColor(stage.color, "#64748B") }}
                                />
                                {stage.name}
                              </span>
                            )}
                            {milestone && (
                              <span className="inline-flex items-center gap-1 rounded-md bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300">
                                {milestone.title}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                            <span>{task.assignee?.name || "Unassigned"}</span>
                            <span>{dueLabel || "No due date"}</span>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </section>

        <footer className="mt-8 text-center text-xs text-slate-400 dark:text-slate-500">
          Shared via LockIn · Read-only client &amp; guest project portal
        </footer>
      </div>
    </div>
  );
}
