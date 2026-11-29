import { prisma } from "@/lib/prisma";

export type UsageCategory =
  | "STT_SECONDS"
  | "AI_CHAT"
  | "MEETING_SUMMARY"
  | "DOC_EXPORT"
  | "LIVE_QA";

export interface RecordUsageParams {
  userId: string;
  category: UsageCategory;
  provider: string;
  units: number;
  meta?: Record<string, unknown>;
}

export interface UsageCategoryTotals {
  category: string;
  totalUnits: number;
  cloudUnits: number;
  localExemptUnits: number;
  count: number;
}

export interface UsageRecentEntry {
  id: string;
  category: string;
  provider: string;
  units: number;
  isLocalExempt: boolean;
  meta: Record<string, unknown> | null;
  createdAt: Date;
}

export interface UsageSummary {
  days: number;
  since: Date;
  cloudUnits: number;
  localExemptUnits: number;
  totalUnits: number;
  byCategory: Record<string, UsageCategoryTotals>;
  recent: UsageRecentEntry[];
}

const ALL_USAGE_CATEGORIES: readonly UsageCategory[] = [
  "STT_SECONDS",
  "AI_CHAT",
  "MEETING_SUMMARY",
  "DOC_EXPORT",
  "LIVE_QA",
];

function serializeMeta(meta: Record<string, unknown> | undefined): string | null {
  if (!meta) return null;
  try {
    return JSON.stringify(meta);
  } catch {
    return null;
  }
}

function parseMeta(metaJson: string | null): Record<string, unknown> | null {
  if (!metaJson) return null;
  try {
    const parsed: unknown = JSON.parse(metaJson);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Records a usage ledger entry for observability and quota accounting.
 * Never throws and never blocks user actions (no paywall gating).
 * Local providers (`provider === "lokal"`) are marked `isLocalExempt = true`.
 */
export async function recordUsage(params: RecordUsageParams): Promise<void> {
  try {
    const userId = params.userId?.trim();
    if (!userId) return;

    const provider = params.provider?.trim().toLowerCase() || "unknown";
    const isLocalExempt = provider === "lokal";
    const safeUnits =
      typeof params.units === "number" && Number.isFinite(params.units)
        ? Math.max(0, Math.round(params.units))
        : 0;

    await prisma.usageLedger.create({
      data: {
        userId,
        category: params.category,
        provider,
        units: safeUnits,
        isLocalExempt,
        metaJson: serializeMeta(params.meta),
      },
    });
  } catch (err) {
    console.warn("[usage-ledger] gagal mencatat pemakaian:", err);
  }
}

/**
 * Returns rolling usage totals (default 30 days) grouped by category,
 * split into cloudUnits vs localExemptUnits, plus the 20 most recent entries.
 */
export async function getUsageSummary(userId: string, days = 30): Promise<UsageSummary> {
  const safeDays =
    typeof days === "number" && Number.isFinite(days)
      ? Math.min(365, Math.max(1, Math.floor(days)))
      : 30;
  const since = new Date(Date.now() - safeDays * 24 * 60 * 60 * 1000);

  const [grouped, recentRows] = await Promise.all([
    prisma.usageLedger.groupBy({
      by: ["category", "isLocalExempt"],
      where: {
        userId,
        createdAt: { gte: since },
      },
      _sum: { units: true },
      _count: { _all: true },
    }),
    prisma.usageLedger.findMany({
      where: {
        userId,
        createdAt: { gte: since },
      },
      orderBy: { createdAt: "desc" },
      take: 20,
      select: {
        id: true,
        category: true,
        provider: true,
        units: true,
        isLocalExempt: true,
        metaJson: true,
        createdAt: true,
      },
    }),
  ]);

  const byCategory: Record<string, UsageCategoryTotals> = {};
  for (const cat of ALL_USAGE_CATEGORIES) {
    byCategory[cat] = {
      category: cat,
      totalUnits: 0,
      cloudUnits: 0,
      localExemptUnits: 0,
      count: 0,
    };
  }

  let cloudUnits = 0;
  let localExemptUnits = 0;

  for (const row of grouped) {
    const units = row._sum.units ?? 0;
    const count = row._count._all ?? 0;
    const existing =
      byCategory[row.category] ??
      (byCategory[row.category] = {
        category: row.category,
        totalUnits: 0,
        cloudUnits: 0,
        localExemptUnits: 0,
        count: 0,
      });

    existing.totalUnits += units;
    existing.count += count;
    if (row.isLocalExempt) {
      existing.localExemptUnits += units;
      localExemptUnits += units;
    } else {
      existing.cloudUnits += units;
      cloudUnits += units;
    }
  }

  const recent: UsageRecentEntry[] = recentRows.map((row) => ({
    id: row.id,
    category: row.category,
    provider: row.provider,
    units: row.units,
    isLocalExempt: row.isLocalExempt,
    meta: parseMeta(row.metaJson),
    createdAt: row.createdAt,
  }));

  return {
    days: safeDays,
    since,
    cloudUnits,
    localExemptUnits,
    totalUnits: cloudUnits + localExemptUnits,
    byCategory,
    recent,
  };
}
