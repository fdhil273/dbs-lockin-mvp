import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { assertProjectAccess } from "@/lib/project-access";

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
    const { id } = await ctx.params;
    await assertProjectAccess(id);

    const project = await prisma.project.findUnique({
      where: { id },
      select: { name: true, tasks: { orderBy: { createdAt: "asc" } } },
    });
    if (!project) return new Response("Project tidak ditemukan.", { status: 404 });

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
    const message = error instanceof Error ? error.message : "Gagal mengekspor.";
    return new Response(message, { status: 403 });
  }
}
