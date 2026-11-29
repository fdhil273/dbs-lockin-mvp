import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUserId } from "@/lib/session";
import { assertProjectAccess, isUuid } from "@/lib/project-access";

export const dynamic = "force-dynamic";

const ALLOWED_STATES = new Set([
  "TODO",
  "IN_PROGRESS",
  "WAITING",
  "IN_REVIEW",
  "DONE",
]);
const ALLOWED_QUADRANTS = new Set(["Q1", "Q2", "Q3", "Q4"]);
const POLL_INTERVAL_MS = 5000;
const MAX_STREAM_MS = 120_000;

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> }
) {
  try {
    const userId = await getSessionUserId();
    if (!userId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const { id } = await ctx.params;
    if (!isUuid(id)) {
      return NextResponse.json(
        { error: "Project tidak valid." },
        { status: 400 }
      );
    }

    try {
      await assertProjectAccess(id);
    } catch (err) {
      if (err instanceof Error && err.message.includes("tidak ditemukan")) {
        return NextResponse.json(
          { error: "Project tidak ditemukan." },
          { status: 404 }
        );
      }
      return NextResponse.json({ error: "Akses ditolak." }, { status: 403 });
    }

    const mode = req.nextUrl.searchParams.get("mode");
    if (mode === "search") {
      const rawQ = (req.nextUrl.searchParams.get("q") || "").trim().slice(0, 120);
      const state = (req.nextUrl.searchParams.get("state") || "").trim();
      const quadrant = (req.nextUrl.searchParams.get("quadrant") || "").trim();
      const stageId = (req.nextUrl.searchParams.get("stageId") || "").trim();
      const assigneeId = (
        req.nextUrl.searchParams.get("assigneeId") || ""
      ).trim();

      const tasks = await prisma.task.findMany({
        where: {
          OR: [
            { projectId: id },
            { extraProjects: { some: { projectId: id } } },
          ],
          ...(rawQ
            ? {
                AND: [
                  {
                    OR: [
                      { title: { contains: rawQ, mode: "insensitive" } },
                      { note: { contains: rawQ, mode: "insensitive" } },
                    ],
                  },
                ],
              }
            : {}),
          ...(state && ALLOWED_STATES.has(state)
            ? { workflowState: state }
            : {}),
          ...(quadrant && ALLOWED_QUADRANTS.has(quadrant)
            ? { quadrant }
            : {}),
          ...(stageId && isUuid(stageId) ? { stageId } : {}),
          ...(assigneeId && isUuid(assigneeId) ? { assigneeId } : {}),
        },
        orderBy: [{ position: "asc" }, { createdAt: "desc" }],
        take: 150,
        include: {
          assignee: { select: { id: true, name: true, avatar: true } },
          stage: { select: { id: true, name: true, color: true } },
          milestone: { select: { id: true, title: true } },
          subtasks: {
            select: { id: true, title: true, status: true, workflowState: true },
          },
          _count: { select: { comments: true, checklistItems: true } },
        },
      });

      return NextResponse.json(
        { tasks, count: tasks.length },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    const encoder = new TextEncoder();
    let timer: ReturnType<typeof setInterval> | null = null;
    let closed = false;
    let polling = false;
    let lastCheck = new Date();
    const startedAt = Date.now();

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const cleanup = () => {
          if (closed) return;
          closed = true;
          if (timer) {
            clearInterval(timer);
            timer = null;
          }
          req.signal.removeEventListener("abort", cleanup);
          try {
            controller.close();
          } catch {
            // Stream already closed.
          }
        };

        const sendEvent = (event: string, data: unknown) => {
          if (closed) return;
          try {
            controller.enqueue(
              encoder.encode(
                `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
              )
            );
          } catch {
            cleanup();
          }
        };

        req.signal.addEventListener("abort", cleanup);

        sendEvent("ready", {
          projectId: id,
          serverTime: lastCheck.toISOString(),
        });

        timer = setInterval(async () => {
          if (closed || req.signal.aborted) {
            cleanup();
            return;
          }
          if (Date.now() - startedAt >= MAX_STREAM_MS) {
            sendEvent("reconnect", { reason: "window_expired" });
            cleanup();
            return;
          }
          if (polling) return;
          polling = true;

          try {
            const now = new Date();
            const [activityLogs, tasks] = await Promise.all([
              prisma.activityLog.findMany({
                where: { projectId: id, createdAt: { gt: lastCheck } },
                orderBy: { createdAt: "asc" },
                take: 25,
                include: {
                  user: { select: { id: true, name: true, avatar: true } },
                },
              }),
              prisma.task.findMany({
                where: {
                  OR: [
                    { projectId: id },
                    { extraProjects: { some: { projectId: id } } },
                  ],
                  updatedAt: { gt: lastCheck },
                },
                select: {
                  id: true,
                  title: true,
                  status: true,
                  workflowState: true,
                  quadrant: true,
                  stageId: true,
                  updatedAt: true,
                },
                take: 40,
              }),
            ]);

            lastCheck = now;

            if (activityLogs.length > 0 || tasks.length > 0) {
              sendEvent("update", {
                activityLogs,
                tasks,
                timestamp: now.toISOString(),
              });
            }
            sendEvent("heartbeat", { ts: now.toISOString() });
          } catch (err) {
            console.error("SSE POLL ERROR:", err);
            sendEvent("heartbeat", { ts: new Date().toISOString() });
          } finally {
            polling = false;
          }
        }, POLL_INTERVAL_MS);
      },
      cancel() {
        closed = true;
        if (timer) {
          clearInterval(timer);
          timer = null;
        }
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      },
    });
  } catch (error) {
    console.error("PROJECT STREAM ROUTE ERROR:", error);
    return NextResponse.json(
      { error: "Gagal membuka stream proyek." },
      { status: 500 }
    );
  }
}
