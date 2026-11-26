import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getSessionUserId } from "@/lib/session";
import { assertProjectAccess, isUuid } from "@/lib/project-access";

// Sel yang dimulai =, +, -, @ bisa dieksekusi sebagai formula oleh Excel.
const cegahFormula = (v: unknown) => {
  const s = String(v ?? "");
  return /^[=+\-@]/.test(s) ? "'" + s : s;
};

// CSV satu sel: dibungkus kutip, kutip di dalamnya digandakan.
const cell = (value: unknown) => {
  const text = value === null || value === undefined ? "" : String(value);
  return `"${text.replace(/"/g, '""')}"`;
};

const iso = (date: Date | null) => (date ? date.toISOString() : "");

export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const userId = await getSessionUserId();
    if (!userId) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });

    const { id } = await ctx.params;
    if (!isUuid(id)) return NextResponse.json({ error: "Project tidak valid." }, { status: 403 });

    try {
      await assertProjectAccess(id);
    } catch (e: unknown) {
      if (e instanceof Error && e.message.toLowerCase().includes("tidak ditemukan")) {
        return NextResponse.json({ error: "Project tidak ditemukan." }, { status: 404 });
      }
      return NextResponse.json({ error: "Akses ditolak." }, { status: 403 });
    }

    const project = await prisma.project.findUnique({
      where: { id },
      select: { name: true, tasks: { orderBy: { createdAt: "asc" } } },
    });
    if (!project) return NextResponse.json({ error: "Project tidak ditemukan." }, { status: 404 });

    const header = ["Judul", "Kuadran", "Status", "Tipe", "Mulai", "Selesai", "Catatan", "Dibuat", "Diselesaikan"];
    const rows = project.tasks.map((task) => [
      cegahFormula(task.title),
      task.quadrant,
      task.status,
      task.type,
      iso(task.dueDate),
      iso(task.endDate),
      cegahFormula(task.note ?? ""),
      iso(task.createdAt),
      iso(task.completedAt),
    ]);

    // BOM di depan supaya Excel membaca UTF-8 (tanpa ini "é"/emoji jadi rusak).
    const csv = "\uFEFF" + [header, ...rows].map((row) => row.map(cell).join(",")).join("\r\n");
    const fileName = `tugas-${project.name.replace(/[^\w-]+/g, "_").slice(0, 60)}.csv`;

    return new Response(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${fileName}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    console.error("EXPORT ROUTE ERROR:", error);
    return NextResponse.json({ error: "Gagal mengekspor data project." }, { status: 500 });
  }
}
