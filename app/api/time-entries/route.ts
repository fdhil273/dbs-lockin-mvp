import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUserId } from "@/lib/session";
import { assertProjectAccess, isUuid } from "@/lib/project-access";
import { getJakartaDayBounds } from "@/lib/date-local";

const MAX_ENTRY_SEC = 7 * 24 * 60 * 60;
const DAY_MS = 24 * 60 * 60 * 1000;

function getJakartaWeekStart(now: Date): Date {
  const { startOfDay } = getJakartaDayBounds(now);
  const weekdayLabel = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Jakarta",
    weekday: "short",
  }).format(now);
  const offsetDaysMap: Record<string, number> = {
    Mon: 0,
    Tue: 1,
    Wed: 2,
    Thu: 3,
    Fri: 4,
    Sat: 5,
    Sun: 6,
  };
  const offsetDays = offsetDaysMap[weekdayLabel] ?? 0;
  return new Date(startOfDay.getTime() - offsetDays * DAY_MS);
}

function mapAccessError(err: unknown): NextResponse {
  const msg = err instanceof Error ? err.message : "";
  if (msg.includes("belum login")) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }
  if (msg.includes("tidak ditemukan")) {
    return NextResponse.json({ error: "Data tidak ditemukan." }, { status: 404 });
  }
  if (msg.includes("bukan anggota") || msg.includes("akses")) {
    return NextResponse.json({ error: "Akses ditolak." }, { status: 403 });
  }
  return NextResponse.json({ error: "Permintaan tidak valid." }, { status: 400 });
}

async function resolveTargetLinks(
  userId: string,
  rawTaskId: unknown,
  rawProjectId: unknown
): Promise<{
  ok: true;
  taskId: string | null;
  projectId: string | null;
} | { ok: false; response: NextResponse }> {
  let taskId: string | null = null;
  let projectId: string | null = null;

  if (typeof rawProjectId === "string" && rawProjectId.trim()) {
    const pid = rawProjectId.trim();
    if (!isUuid(pid)) {
      return {
        ok: false,
        response: NextResponse.json(
          { error: "projectId tidak valid." },
          { status: 400 }
        ),
      };
    }
    try {
      await assertProjectAccess(pid);
    } catch (err) {
      return { ok: false, response: mapAccessError(err) };
    }
    projectId = pid;
  }

  if (typeof rawTaskId === "string" && rawTaskId.trim()) {
    const tid = rawTaskId.trim();
    if (!isUuid(tid)) {
      return {
        ok: false,
        response: NextResponse.json(
          { error: "taskId tidak valid." },
          { status: 400 }
        ),
      };
    }

    const task = await prisma.task.findUnique({
      where: { id: tid },
      select: {
        id: true,
        userId: true,
        projectId: true,
        extraProjects: { select: { projectId: true } },
      },
    });
    if (!task) {
      return {
        ok: false,
        response: NextResponse.json(
          { error: "Tugas tidak ditemukan." },
          { status: 404 }
        ),
      };
    }

    if (task.projectId) {
      try {
        await assertProjectAccess(task.projectId);
      } catch (err) {
        return { ok: false, response: mapAccessError(err) };
      }
    } else if (task.userId !== userId) {
      return {
        ok: false,
        response: NextResponse.json({ error: "Akses ditolak." }, { status: 403 }),
      };
    }

    taskId = task.id;
    if (!projectId) {
      projectId = task.projectId;
    } else if (
      task.projectId !== projectId &&
      !task.extraProjects.some((ep) => ep.projectId === projectId)
    ) {
      return {
        ok: false,
        response: NextResponse.json(
          { error: "Tugas tidak berada di project tersebut." },
          { status: 400 }
        ),
      };
    }
  }

  return { ok: true, taskId, projectId };
}

export async function GET(req: NextRequest) {
  try {
    const userId = await getSessionUserId();
    if (!userId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    const qProjectId = req.nextUrl.searchParams.get("projectId");
    const qTaskId = req.nextUrl.searchParams.get("taskId");
    const target = await resolveTargetLinks(userId, qTaskId, qProjectId);
    if (!target.ok) return target.response;

    const now = new Date();
    const { startOfDay } = getJakartaDayBounds(now);
    const startOfWeek = getJakartaWeekStart(now);

    const filterWhere = {
      userId,
      ...(target.projectId ? { projectId: target.projectId } : {}),
      ...(target.taskId ? { taskId: target.taskId } : {}),
    };

    const [activeTimer, todayAgg, weekAgg, recentEntries] = await Promise.all([
      prisma.timeEntry.findFirst({
        where: { userId, endedAt: null },
        orderBy: { startedAt: "desc" },
        include: {
          task: { select: { id: true, title: true } },
          project: { select: { id: true, name: true, color: true } },
        },
      }),
      prisma.timeEntry.aggregate({
        where: {
          userId,
          endedAt: { not: null },
          startedAt: { gte: startOfDay },
        },
        _sum: { durationSec: true },
      }),
      prisma.timeEntry.aggregate({
        where: {
          userId,
          endedAt: { not: null },
          startedAt: { gte: startOfWeek },
        },
        _sum: { durationSec: true },
      }),
      prisma.timeEntry.findMany({
        where: filterWhere,
        orderBy: { startedAt: "desc" },
        take: 50,
        include: {
          task: { select: { id: true, title: true } },
          project: { select: { id: true, name: true, color: true } },
        },
      }),
    ]);

    const activeElapsedSec = activeTimer
      ? Math.max(
          0,
          Math.floor((now.getTime() - activeTimer.startedAt.getTime()) / 1000)
        )
      : 0;
    const activeTodayOverlapSec = activeTimer
      ? Math.max(
          0,
          Math.floor(
            (now.getTime() -
              Math.max(activeTimer.startedAt.getTime(), startOfDay.getTime())) /
              1000
          )
        )
      : 0;
    const activeWeekOverlapSec = activeTimer
      ? Math.max(
          0,
          Math.floor(
            (now.getTime() -
              Math.max(activeTimer.startedAt.getTime(), startOfWeek.getTime())) /
              1000
          )
        )
      : 0;

    return NextResponse.json({
      todayFocusSec: (todayAgg._sum.durationSec ?? 0) + activeTodayOverlapSec,
      weekFocusSec: (weekAgg._sum.durationSec ?? 0) + activeWeekOverlapSec,
      activeElapsedSec,
      activeTimer,
      recentEntries,
    });
  } catch (error) {
    console.error("TIME ENTRIES GET ERROR:", error);
    return NextResponse.json(
      { error: "Gagal memuat catatan waktu." },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const userId = await getSessionUserId();
    if (!userId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return NextResponse.json(
        { error: "Format JSON tidak valid." },
        { status: 400 }
      );
    }

    const target = await resolveTargetLinks(
      userId,
      body.taskId,
      body.projectId
    );
    if (!target.ok) return target.response;

    const note =
      typeof body.note === "string"
        ? body.note.trim().slice(0, 500) || null
        : null;

    if (body.action === "start") {
      const now = new Date();

      const entry = await prisma.$transaction(async (tx) => {
        const running = await tx.timeEntry.findMany({
          where: { userId, endedAt: null },
        });
        for (const prev of running) {
          const elapsed = Math.max(
            1,
            Math.min(
              MAX_ENTRY_SEC,
              Math.round((now.getTime() - prev.startedAt.getTime()) / 1000)
            )
          );
          await tx.timeEntry.update({
            where: { id: prev.id },
            data: { endedAt: now, durationSec: elapsed },
          });
        }

        return tx.timeEntry.create({
          data: {
            userId,
            taskId: target.taskId,
            projectId: target.projectId,
            startedAt: now,
            endedAt: null,
            durationSec: 0,
            note,
          },
          include: {
            task: { select: { id: true, title: true } },
            project: { select: { id: true, name: true, color: true } },
          },
        });
      });

      return NextResponse.json(
        { entry, activeTimer: entry },
        { status: 201 }
      );
    }

    const durationSec = Math.round(Number(body.durationSec));
    if (
      !Number.isFinite(durationSec) ||
      durationSec <= 0 ||
      durationSec > MAX_ENTRY_SEC
    ) {
      return NextResponse.json(
        { error: "Durasi harus antara 1 detik sampai 7 hari." },
        { status: 400 }
      );
    }

    const endedAt = new Date();
    const startedAt = new Date(endedAt.getTime() - durationSec * 1000);

    const entry = await prisma.timeEntry.create({
      data: {
        userId,
        taskId: target.taskId,
        projectId: target.projectId,
        startedAt,
        endedAt,
        durationSec,
        note,
      },
      include: {
        task: { select: { id: true, title: true } },
        project: { select: { id: true, name: true, color: true } },
      },
    });

    if (entry.projectId) {
      await prisma.activityLog
        .create({
          data: {
            projectId: entry.projectId,
            userId,
            taskId: entry.taskId,
            action: "TIME_LOGGED",
            detail: `Mencatat waktu manual (${Math.round(durationSec / 60)} menit).`,
          },
        })
        .catch(() => {});
    }

    return NextResponse.json({ entry }, { status: 201 });
  } catch (error) {
    console.error("TIME ENTRIES POST ERROR:", error);
    return NextResponse.json(
      { error: "Gagal menyimpan catatan waktu." },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const userId = await getSessionUserId();
    if (!userId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    let body: Record<string, unknown> = {};
    try {
      const text = await req.text();
      if (text.trim()) body = JSON.parse(text) as Record<string, unknown>;
    } catch {
      return NextResponse.json(
        { error: "Format JSON tidak valid." },
        { status: 400 }
      );
    }

    const entryId =
      typeof body.id === "string" && body.id.trim() ? body.id.trim() : null;
    if (entryId && !isUuid(entryId)) {
      return NextResponse.json(
        { error: "ID catatan waktu tidak valid." },
        { status: 400 }
      );
    }

    const running = await prisma.timeEntry.findFirst({
      where: {
        userId,
        endedAt: null,
        ...(entryId ? { id: entryId } : {}),
      },
      orderBy: { startedAt: "desc" },
    });

    if (!running) {
      return NextResponse.json(
        { error: "Tidak ada timer yang sedang berjalan." },
        { status: 404 }
      );
    }

    const endedAt = new Date();
    const durationSec = Math.max(
      1,
      Math.min(
        MAX_ENTRY_SEC,
        Math.round((endedAt.getTime() - running.startedAt.getTime()) / 1000)
      )
    );

    const noteUpdate =
      body.note !== undefined
        ? typeof body.note === "string"
          ? body.note.trim().slice(0, 500) || null
          : null
        : undefined;

    const updated = await prisma.timeEntry.update({
      where: { id: running.id },
      data: {
        endedAt,
        durationSec,
        ...(noteUpdate !== undefined ? { note: noteUpdate } : {}),
      },
      include: {
        task: { select: { id: true, title: true } },
        project: { select: { id: true, name: true, color: true } },
      },
    });

    if (updated.projectId) {
      await prisma.activityLog
        .create({
          data: {
            projectId: updated.projectId,
            userId,
            taskId: updated.taskId,
            action: "TIME_LOGGED",
            detail: `Menghentikan timer (${durationSec} detik).`,
          },
        })
        .catch(() => {});
    }

    return NextResponse.json({ entry: updated, durationSec });
  } catch (error) {
    console.error("TIME ENTRIES PATCH ERROR:", error);
    return NextResponse.json(
      { error: "Gagal menghentikan timer." },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const userId = await getSessionUserId();
    if (!userId) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }

    let id = req.nextUrl.searchParams.get("id");
    if (!id) {
      try {
        const body = (await req.json()) as { id?: unknown };
        if (typeof body.id === "string") id = body.id;
      } catch {
        // Ignore empty body
      }
    }

    if (!id || !isUuid(id)) {
      return NextResponse.json(
        { error: "ID catatan waktu tidak valid." },
        { status: 400 }
      );
    }

    const deleted = await prisma.timeEntry.deleteMany({
      where: { id, userId },
    });
    if (deleted.count === 0) {
      return NextResponse.json(
        { error: "Catatan waktu tidak ditemukan." },
        { status: 404 }
      );
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("TIME ENTRIES DELETE ERROR:", error);
    return NextResponse.json(
      { error: "Gagal menghapus catatan waktu." },
      { status: 500 }
    );
  }
}
