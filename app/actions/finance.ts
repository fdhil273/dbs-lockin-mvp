"use server";

import { prisma } from "@/lib/prisma";
import { assertProjectAccess, isUuid, requireProjectEditor } from "@/lib/project-access";
import { getSessionUserId } from "@/lib/session";
import { revalidatePath } from "next/cache";

async function uid() {
  const id = await getSessionUserId();
  if (!id) throw new Error("belum login");
  return id;
}

export async function getFinances() {
  const userId = await uid();
  return prisma.finance.findMany({
    where: { userId },
    orderBy: { date: "desc" },
    take: 300,
    include: { user: { select: { name: true } } }, // pencatat transaksi
  });
}

// Project yang bisa dipilih untuk menempelkan transaksi.
export async function getFinanceProjects() {
  const userId = await uid();
  const [milik, anggota] = await Promise.all([
    prisma.project.findMany({ where: { ownerId: userId }, select: { id: true, name: true } }),
    prisma.projectMember.findMany({
      where: { userId },
      select: { project: { select: { id: true, name: true } } },
    }),
  ]);
  const semua = [...milik, ...anggota.map((m) => m.project)];
  const unik = new Map(semua.map((p) => [p.id, p]));
  return [...unik.values()];
}

export async function getFinanceTargets() {
  const userId = await uid();
  return prisma.financeTarget.findMany({ where: { userId }, orderBy: { createdAt: "desc" } });
}

export async function addFinance(type: string, amount: number, description: string, dateStr: string, projectId?: string, kategori?: string, akun?: string) {
  const userId = await uid();
  const nominal = Math.round(Number(amount));
  if (!Number.isFinite(nominal) || nominal <= 0) return { error: "nominal harus lebih dari 0" };
  if (type !== "IN" && type !== "OUT") return { error: "jenis tidak dikenal" };

  const pid = projectId && projectId.trim() ? projectId.trim() : null;
  if (pid) await requireProjectEditor(pid); // dulu: projectId client langsung disimpan
  const d = dateStr ? new Date(dateStr) : new Date();
  await prisma.finance.create({
    data: {
      userId,
      type,
      amount: nominal,
      description: (description || "").slice(0, 200) || null,
      projectId: pid,
      kategori: kategori && kategori.trim() ? kategori.trim().slice(0, 40) : null,
      akun: akun && akun.trim() ? akun.trim().slice(0, 40) : null,
      date: isNaN(d.getTime()) ? new Date() : d,
    },
  });
  revalidatePath("/dashboard/keuangan");
  return { success: true };
}

export async function editFinance(
  id: string,
  isi: { type?: string; amount?: number; description?: string; dateStr?: string; projectId?: string; kategori?: string; akun?: string }
) {
  const userId = await uid();
  const lama = await prisma.finance.findFirst({ where: { id, userId }, select: { id: true } });
  if (!lama) return { error: "transaksi tidak ditemukan" };

  const data: {
    type?: string;
    amount?: number;
    description?: string | null;
    kategori?: string | null;
    akun?: string | null;
    projectId?: string | null;
    date?: Date;
  } = {};
  if (isi.type === "IN" || isi.type === "OUT") data.type = isi.type;
  if (isi.amount !== undefined) {
    const n = Math.round(Number(isi.amount));
    if (!Number.isFinite(n) || n <= 0) return { error: "nominal harus lebih dari 0" };
    data.amount = n;
  }
  if (isi.description !== undefined) data.description = isi.description.slice(0, 200) || null;
  if (isi.kategori !== undefined) data.kategori = isi.kategori.trim().slice(0, 40) || null;
  if (isi.akun !== undefined) data.akun = isi.akun.trim().slice(0, 40) || null;
  if (isi.projectId !== undefined) {
    const pid = isi.projectId.trim() || null;
    if (pid) await requireProjectEditor(pid);
    data.projectId = pid;
  }
  if (isi.dateStr !== undefined && isi.dateStr) {
    const d = new Date(isi.dateStr);
    if (!isNaN(d.getTime())) data.date = d;
  }

  await prisma.finance.update({ where: { id }, data });
  revalidatePath("/dashboard/keuangan");
  return { success: true };
}

export async function deleteFinance(id: string) {
  const userId = await uid();
  // deleteMany + userId: baris milik orang lain tak akan ikut terhapus.
  const r = await prisma.finance.deleteMany({ where: { id, userId } });
  revalidatePath("/dashboard/keuangan");
  return { success: r.count > 0 };
}

export async function setFinanceTarget(name: string, targetAmount: number, deadlineStr: string) {
  const userId = await uid();
  const nominal = Math.round(Number(targetAmount));
  if (!name?.trim()) return { error: "nama target kosong" };
  if (!Number.isFinite(nominal) || nominal <= 0) return { error: "target harus lebih dari 0" };
  const dl = deadlineStr ? new Date(deadlineStr) : null;

  await prisma.financeTarget.create({
    data: {
      userId,
      name: name.trim().slice(0, 100),
      targetAmount: nominal,
      deadline: dl && !isNaN(dl.getTime()) ? dl : null,
    },
  });
  revalidatePath("/dashboard/keuangan");
  return { success: true };
}

export async function deleteFinanceTarget(id: string) {
  const userId = await uid();
  const r = await prisma.financeTarget.deleteMany({ where: { id, userId } });
  revalidatePath("/dashboard/keuangan");
  return { success: r.count > 0 };
}

export async function getProjectProfitability(projectId: string) {
  await uid();
  if (!isUuid(projectId)) throw new Error("Project tidak valid.");
  await assertProjectAccess(projectId);

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: {
      id: true,
      name: true,
      budgetAmount: true,
      hourlyRate: true,
      status: true,
      color: true,
    },
  });
  if (!project) throw new Error("Project tidak ditemukan.");

  const [financeSums, recentItems, timeAgg] = await Promise.all([
    prisma.finance.groupBy({
      by: ["type"],
      where: { projectId },
      _sum: { amount: true },
    }),
    prisma.finance.findMany({
      where: { projectId },
      orderBy: { date: "desc" },
      take: 50,
      include: { user: { select: { id: true, name: true } } },
    }),
    prisma.timeEntry.aggregate({
      where: { projectId },
      _sum: { durationSec: true },
    }),
  ]);

  let totalIncome = 0;
  let totalExpense = 0;
  for (const row of financeSums) {
    if (row.type === "IN") totalIncome += row._sum.amount ?? 0;
    else if (row.type === "OUT") totalExpense += row._sum.amount ?? 0;
  }

  const netCashflow = totalIncome - totalExpense;
  const totalDurationSec = timeAgg._sum.durationSec ?? 0;
  const loggedHours = Number((totalDurationSec / 3600).toFixed(2));
  const laborCost = Math.round(loggedHours * project.hourlyRate);
  const budgetRemaining = project.budgetAmount - totalExpense - laborCost;

  return {
    projectId: project.id,
    projectName: project.name,
    budgetAmount: project.budgetAmount,
    hourlyRate: project.hourlyRate,
    totalIncome,
    totalExpense,
    netCashflow,
    totalDurationSec,
    loggedHours,
    laborCost,
    budgetRemaining,
    netProfit: netCashflow - laborCost,
    recentItems,
  };
}
