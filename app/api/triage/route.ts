import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import {
  bangunPrompt,
  enforceConversationalSafety,
  invokeAiJson,
  loadAiUserContext,
  mapAiRouteError,
  parseAiJsonObject,
} from "@/lib/ai-prompt";
import { formatJakartaDateTime, parseJakartaDate } from "@/lib/date-local";
import { prisma } from "@/lib/prisma";
import { checkAiQuota } from "@/lib/rate-limit";
import { readBodyWithLimit } from "@/lib/read-body";
import { getSessionUserId } from "@/lib/session";

function sanitizeIsoDateField(raw: unknown): string | null {
  if (!raw) return null;
  const parsed = parseJakartaDate(raw);
  return parsed && !Number.isNaN(parsed.getTime()) ? parsed.toISOString() : null;
}

function sanitizeTriageDates(data: Record<string, unknown>): Record<string, unknown> {
  if (Array.isArray(data.tasks)) {
    data.tasks = data.tasks.slice(0, 15).map((item) => {
      if (!item || typeof item !== "object") return item;
      const t = item as Record<string, unknown>;
      return {
        ...t,
        dueDate: sanitizeIsoDateField(t.dueDate),
      };
    });
  }
  if (Array.isArray(data.events)) {
    data.events = data.events.slice(0, 15).map((item) => {
      if (!item || typeof item !== "object") return item;
      const ev = item as Record<string, unknown>;
      return {
        ...ev,
        date: sanitizeIsoDateField(ev.date ?? ev.dueDate),
      };
    });
  }
  if (Array.isArray(data.savingTargets)) {
    data.savingTargets = data.savingTargets.slice(0, 5).map((item) => {
      if (!item || typeof item !== "object") return item;
      const st = item as Record<string, unknown>;
      return {
        ...st,
        deadline: sanitizeIsoDateField(st.deadline),
      };
    });
  }
  return data;
}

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

    const rawBody = await readBodyWithLimit(req, 1024 * 1024);
    let body: Record<string, unknown> = {};
    try {
      const parsedBody = JSON.parse(rawBody.toString("utf8"));
      if (parsedBody && typeof parsedBody === "object" && !Array.isArray(parsedBody)) {
        body = parsedBody as Record<string, unknown>;
      }
    } catch {
      return NextResponse.json({ error: "JSON tidak sah" }, { status: 400 });
    }

    const text = typeof body.transcript === "string" ? body.transcript.trim().slice(0, 30000) : "";
    if (!text) return NextResponse.json({ error: "Transkrip kosong" }, { status: 400 });

    const rawSessionId =
      typeof body.sessionId === "string" && body.sessionId.trim()
        ? body.sessionId.trim().slice(0, 100)
        : undefined;
    const reqLang: "id" | "en" | undefined =
      body.lang === "en" ? "en" : body.lang === "id" ? "id" : undefined;

    let prompt = "";
    try {
      let riwayat = "";
      if (rawSessionId) {
        const pastChats = await prisma.aiChat.findMany({
          where: { userId, OR: [{ sessionId: rawSessionId }, { id: rawSessionId }] },
          orderBy: { createdAt: "desc" },
          take: 8,
          select: { prompt: true, response: true },
        });
        if (pastChats.length > 0) {
          riwayat = pastChats
            .slice()
            .reverse()
            .map((c) => {
              const parsedPrev = parseAiJsonObject(c.response);
              const aiSummary =
                parsedPrev && typeof parsedPrev.message === "string"
                  ? parsedPrev.message.slice(0, 400)
                  : c.response.slice(0, 400);
              return `User: ${c.prompt.slice(0, 500)}\nAI: ${aiSummary}`;
            })
            .join("\n\n");
        }
      }

      const ctx = await loadAiUserContext(userId, { lang: reqLang, riwayat });
      prompt = bangunPrompt(text, ctx);
    } catch {
      console.warn("Konteks DB gagal, pakai prompt minimal");
    }

    if (!prompt) {
      prompt = bangunPrompt(text, {
        waktu: formatJakartaDateTime(new Date()),
        lang: reqLang,
      });
    }

    const systemInstruction =
      reqLang === "en"
        ? "Reply ONLY with a single valid JSON object, without markdown code fences or extra prose."
        : "Balas HANYA satu objek JSON valid, tanpa code fence atau penjelasan tambahan.";

    const rawAi = await invokeAiJson(userId, prompt, systemInstruction);
    const parsedAi = parseAiJsonObject(rawAi);
    if (!parsedAi) {
      return NextResponse.json({ error: "AI tak bisa diurai" }, { status: 502 });
    }

    const triageData = sanitizeTriageDates(enforceConversationalSafety(parsedAi, text, reqLang));

    const returnedSessionId = await prisma.$transaction(async (tx) => {
      const projObj =
        triageData.project &&
        typeof triageData.project === "object" &&
        !Array.isArray(triageData.project)
          ? (triageData.project as Record<string, unknown>)
          : null;
      const namaProject = typeof projObj?.name === "string" ? projObj.name.trim() : "";

      if (namaProject) {
        const proj = await tx.project.create({
          data: { name: namaProject.slice(0, 80), ownerId: userId },
        });
        triageData.project = { id: proj.id, name: proj.name };
      }

      let activeSessionId = rawSessionId || "";
      let sessionTitle = text.substring(0, 25) + "...";

      if (activeSessionId) {
        const existing = await tx.aiChat.findFirst({
          where: { userId, OR: [{ sessionId: activeSessionId }, { id: activeSessionId }] },
          select: { title: true },
        });
        if (existing?.title) sessionTitle = existing.title;
      } else {
        activeSessionId = crypto.randomUUID();
      }

      await tx.aiChat.create({
        data: {
          userId,
          prompt: text,
          response: JSON.stringify(triageData),
          sessionId: activeSessionId,
          title: sessionTitle,
        },
      });

      return activeSessionId;
    });

    return NextResponse.json({ ...triageData, sessionId: returnedSessionId }, { status: 200 });
  } catch (error: unknown) {
    console.error("TRIAGE API ERROR:", error);
    const { status, error: msg } = mapAiRouteError(error);
    return NextResponse.json({ error: msg }, { status });
  }
}
