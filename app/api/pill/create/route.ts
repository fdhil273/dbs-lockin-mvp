import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUserId } from "@/lib/session";
import { invalidateTaskCaches, parseJakartaDate } from "@/lib/date-local";

// Buat tugas/acara langsung dari pill, tanpa membuka jendela app.
export async function POST(req: NextRequest) {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "belum login" }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const title = String(body?.title || "").trim().slice(0, 200);
  const type = body?.type === "EVENT" ? "EVENT" : "TASK";
  const quadrant = ["Q1", "Q2", "Q3", "Q4"].includes(body?.quadrant) ? body.quadrant : type === "EVENT" ? "Q2" : "Q4";
  if (!title) return NextResponse.json({ error: "judul kosong" }, { status: 400 });

  const due = body?.when ? parseJakartaDate(body.when) : null;

  const row = await prisma.task.create({
    data: { userId, title, type, quadrant, status: "TODO", dueDate: due },
  });

  await invalidateTaskCaches(userId, due);

  return NextResponse.json({ ok: true, id: row.id, title: row.title, type, at: row.dueDate });
}
