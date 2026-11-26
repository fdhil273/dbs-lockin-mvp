import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUserId } from "@/lib/session";
import { assertProjectEditor, projectMemberIds } from "@/lib/project-access";
import { invalidateTaskCachesForUsers } from "@/lib/date-local";

async function resolveWritableTask(id: string, userId: string) {
  const task = await prisma.task.findUnique({
    where: { id },
    select: { id: true, userId: true, projectId: true, dueDate: true, assigneeId: true },
  });
  if (!task) {
    return { error: NextResponse.json({ error: "tugas tidak ada" }, { status: 404 }) };
  }

  if (task.projectId) {
    try {
      await assertProjectEditor(task.projectId);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : "akses ditolak";
      return { error: NextResponse.json({ error: msg }, { status: 403 }) };
    }
  } else if (task.userId !== userId) {
    return { error: NextResponse.json({ error: "tugas tidak ada" }, { status: 404 }) };
  }

  return { task };
}

async function invalidateForTask(
  actingUserId: string,
  task: { userId: string; projectId: string | null; dueDate: Date | null; assigneeId: string | null }
) {
  const users = new Set<string>([actingUserId, task.userId]);
  if (task.assigneeId) users.add(task.assigneeId);
  if (task.projectId) {
    const members = await projectMemberIds(task.projectId);
    for (const mid of members) users.add(mid);
  }
  await invalidateTaskCachesForUsers([...users], task.dueDate);
}

// Tandai selesai / hapus tugas langsung dari pill.
export async function PATCH(req: NextRequest) {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "belum login" }, { status: 401 });

  const body = await req.json().catch(() => ({}) as Record<string, unknown>);
  const id = typeof body?.id === "string" ? body.id.trim() : "";
  const status = body?.status;
  if (!id) return NextResponse.json({ error: "id kosong" }, { status: 400 });
  // Nilai asing ditolak, bukan diam-diam diubah jadi TODO.
  if (status !== "DONE" && status !== "TODO") {
    return NextResponse.json({ error: "status tidak dikenal" }, { status: 400 });
  }

  const found = await resolveWritableTask(id, userId);
  if ("error" in found) return found.error;

  await prisma.task.update({
    where: { id },
    data: {
      status,
      completedAt: status === "DONE" ? new Date() : null,
    },
  });

  await invalidateForTask(userId, found.task);
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: NextRequest) {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "belum login" }, { status: 401 });

  const id = (req.nextUrl.searchParams.get("id") || "").trim();
  if (!id) return NextResponse.json({ error: "id kosong" }, { status: 400 });

  const found = await resolveWritableTask(id, userId);
  if ("error" in found) return found.error;

  await prisma.task.delete({ where: { id } });
  await invalidateForTask(userId, found.task);
  return NextResponse.json({ ok: true });
}
