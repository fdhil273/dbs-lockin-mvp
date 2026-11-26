import { NextRequest, NextResponse } from "next/server";
import {
  bangunPrompt,
  enforceConversationalSafety,
  invokeAiJson,
  loadAiUserContext,
  mapAiRouteError,
  parseAiJsonObject,
} from "@/lib/ai-prompt";
import { invalidateTaskCaches, parseJakartaDate } from "@/lib/date-local";
import { prisma } from "@/lib/prisma";
import { checkAiQuota } from "@/lib/rate-limit";
import { readBodyWithLimit } from "@/lib/read-body";
import { getSessionUserId } from "@/lib/session";

const VALID_QUADRANTS = new Set(["Q1", "Q2", "Q3", "Q4"]);
const VALID_KATEGORI = new Set([
  "makan",
  "transport",
  "belanja",
  "alat",
  "tagihan",
  "pemasukan",
  "lain-lain",
]);
const VALID_AKUN = new Set(["tunai", "bank", "e-wallet"]);

function parseValidDate(raw: unknown): Date | null {
  if (!raw) return null;
  const parsed = parseJakartaDate(raw);
  return parsed && !Number.isNaN(parsed.getTime()) ? parsed : null;
}

// Satu pintu: teks bebas (hasil bicara / command pill) -> percakapan atau tugas/jadwal/catatan di DB.
export async function POST(req: NextRequest) {
  try {
    const userId = await getSessionUserId();
    if (!userId) return NextResponse.json({ error: "belum login" }, { status: 401 });

    const quota = checkAiQuota(userId);
    if (!quota.allowed) {
      return NextResponse.json(
        { error: quota.reason || "Terlalu banyak permintaan AI. Coba lagi sebentar." },
        { status: 429, headers: { "Retry-After": String(quota.retryAfterSec) } },
      );
    }

    const rawBody = await readBodyWithLimit(req, 512 * 1024);
    let body: Record<string, unknown> = {};
    try {
      const parsedBody = JSON.parse(rawBody.toString("utf8"));
      if (parsedBody && typeof parsedBody === "object" && !Array.isArray(parsedBody)) {
        body = parsedBody as Record<string, unknown>;
      }
    } catch {
      return NextResponse.json({ error: "JSON tidak sah" }, { status: 400 });
    }

    const text = typeof body.transcript === "string" ? body.transcript.trim().slice(0, 10000) : "";
    if (!text) return NextResponse.json({ error: "teks kosong" }, { status: 400 });

    const reqLang: "id" | "en" | undefined =
      body.lang === "en" ? "en" : body.lang === "id" ? "id" : undefined;

    const ctx = await loadAiUserContext(userId, { lang: reqLang });
    const prompt = bangunPrompt(text, ctx);
    const systemInstruction =
      reqLang === "en"
        ? "Reply ONLY with a single valid JSON object, without markdown code fences or extra prose."
        : "Balas HANYA satu objek JSON valid, tanpa code fence atau penjelasan tambahan.";

    const rawAi = await invokeAiJson(userId, prompt, systemInstruction);
    const parsedAi = parseAiJsonObject(rawAi);
    if (!parsedAi) {
      return NextResponse.json({ error: "AI tak bisa diurai" }, { status: 502 });
    }

    const data = enforceConversationalSafety(parsedAi, text, reqLang);

    const created: { type: string; title: string }[] = [];
    const touchedDates: Date[] = [];
    let touchedTasks = false;

    const tasks = Array.isArray(data.tasks) ? data.tasks.slice(0, 10) : [];
    const events = Array.isArray(data.events) ? data.events.slice(0, 10) : [];
    const money = Array.isArray(data.money) ? data.money.slice(0, 10) : [];
    const savingTargets = Array.isArray(data.savingTargets) ? data.savingTargets.slice(0, 5) : [];
    const noteObj =
      data.note && typeof data.note === "object" && !Array.isArray(data.note)
        ? (data.note as Record<string, unknown>)
        : null;

    await prisma.$transaction(async (tx) => {
      for (const item of tasks) {
        if (!item || typeof item !== "object") continue;
        const t = item as Record<string, unknown>;
        const title = String(t.title || "").trim().slice(0, 200);
        if (!title) continue;
        const quadrant = VALID_QUADRANTS.has(String(t.quadrant || ""))
          ? String(t.quadrant)
          : "Q4";
        const due = parseValidDate(t.dueDate);
        await tx.task.create({
          data: {
            title,
            quadrant,
            status: "TODO",
            type: "TASK",
            dueDate: due,
            userId,
          },
        });
        if (due) touchedDates.push(due);
        touchedTasks = true;
        created.push({ type: "tugas", title });
      }

      for (const item of events) {
        if (!item || typeof item !== "object") continue;
        const ev = item as Record<string, unknown>;
        const title = String(ev.title || "").trim().slice(0, 200);
        if (!title) continue;
        const when = parseValidDate(ev.date ?? ev.dueDate);
        await tx.task.create({
          data: {
            title,
            quadrant: "Q2",
            status: "TODO",
            type: "EVENT",
            dueDate: when,
            userId,
          },
        });
        if (when) touchedDates.push(when);
        touchedTasks = true;
        created.push({ type: "jadwal", title });
      }

      await tx.aiChat.create({
        data: {
          userId,
          prompt: text,
          response: JSON.stringify(data),
          title: text.slice(0, 25),
        },
      });

      if (noteObj && (noteObj.title || noteObj.content)) {
        const noteTitle = String(noteObj.title || "Catatan").trim().slice(0, 120) || "Catatan";
        const noteContent = String(noteObj.content || "").slice(0, 5000);
        await tx.note.create({
          data: {
            userId,
            title: noteTitle,
            content: noteContent,
            aiSummary: noteContent.slice(0, 500),
          },
        });
        created.push({ type: "catatan", title: noteTitle });
      }

      for (const item of money) {
        if (!item || typeof item !== "object") continue;
        const m = item as Record<string, unknown>;
        const nominal = Math.round(Number(m.amount));
        if (!Number.isFinite(nominal) || nominal <= 0) continue;
        const type = m.type === "IN" ? "IN" : "OUT";
        const desc = String(m.description || "").trim().slice(0, 200) || null;
        const rawKat = String(m.kategori || "");
        const kategori = VALID_KATEGORI.has(rawKat)
          ? rawKat
          : type === "IN"
            ? "pemasukan"
            : "lain-lain";
        const rawAkun = String(m.akun || "");
        const akun = VALID_AKUN.has(rawAkun) ? rawAkun : "tunai";
        await tx.finance.create({
          data: {
            userId,
            type,
            amount: nominal,
            description: desc,
            date: new Date(),
            kategori,
            akun,
          },
        });
        created.push({
          type: type === "IN" ? "uang masuk" : "uang keluar",
          title: `${nominal}${desc ? " · " + desc : ""}`,
        });
      }

      for (const item of savingTargets) {
        if (!item || typeof item !== "object") continue;
        const t = item as Record<string, unknown>;
        const nominal = Math.round(Number(t.targetAmount));
        const name = String(t.name || "").trim().slice(0, 100);
        if (!name || !Number.isFinite(nominal) || nominal <= 0) continue;
        const dl = parseValidDate(t.deadline);
        await tx.financeTarget.create({
          data: {
            userId,
            name,
            targetAmount: nominal,
            deadline: dl,
          },
        });
        created.push({ type: "target tabungan", title: `${name} · ${nominal}` });
      }
    });

    if (touchedTasks) {
      await invalidateTaskCaches(userId, ...touchedDates);
    }

    return NextResponse.json({
      type: data.type,
      message: String(data.message || ""),
      created,
    });
  } catch (e: unknown) {
    console.error("QUICK-ADD ERROR:", e);
    const { status, error } = mapAiRouteError(e);
    return NextResponse.json({ error }, { status });
  }
}
