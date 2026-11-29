import { GoogleGenerativeAI } from "@google/generative-ai";
import { NextRequest, NextResponse } from "next/server";
import { getGeminiApiKey, getGeminiModel } from "@/lib/ai-config";
import { parseAiJsonObject, stripMarkdownCodeFences } from "@/lib/ai-prompt";
import { fetchAiAman } from "@/lib/ai-url";
import { formatLocalYmd } from "@/lib/date-local";
import { prisma } from "@/lib/prisma";
import { assertProjectAccess, isUuid } from "@/lib/project-access";
import { checkAiQuota } from "@/lib/rate-limit";
import { PayloadTooLargeError, readBodyWithLimit } from "@/lib/read-body";
import { getSessionUserId } from "@/lib/session";
import { recordUsage } from "@/lib/usage-ledger";

const MAX_QA_BODY_BYTES = 512 * 1024;
const MAX_TRANSCRIPT_CHARS = 16000;

type LiveQaSource = {
  kind: "note" | "meeting" | "project" | "transcript";
  id?: string;
  title: string;
};

function tokenizeQuery(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9\u00c0-\u024f]+/i)
    .map((w) => w.trim())
    .filter((w) => w.length >= 3)
    .slice(0, 12);
}

function scoreKeywordOverlap(haystack: string, tokens: string[]): number {
  if (!haystack || tokens.length === 0) return 0;
  const lower = haystack.toLowerCase();
  let score = 0;
  for (const tok of tokens) {
    if (lower.includes(tok)) score += 1;
  }
  return score;
}

async function invokeLiveQaModel(
  userId: string,
  systemInstruction: string,
  prompt: string,
): Promise<{ raw: string; provider: "lokal" | "gemini" }> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { aiProvider: true, aiBaseUrl: true, aiModel: true },
  });

  if (user?.aiProvider === "lokal") {
    const res = await fetchAiAman(
      user.aiBaseUrl || "http://127.0.0.1:8080",
      "/v1/chat/completions",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: user.aiModel || "local",
          temperature: 0.2,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: systemInstruction },
            { role: "user", content: prompt },
          ],
        }),
      },
      { izinkanLokal: true, timeoutMs: 30000 },
    );
    if (!res.ok) throw new Error(`AI lokal HTTP ${res.status}`);
    const json = await res.json();
    return {
      raw: String(json?.choices?.[0]?.message?.content || "{}"),
      provider: "lokal",
    };
  }

  const apiKey = getGeminiApiKey();
  if (!apiKey) throw new Error("GEMINI_API_KEY kosong");

  const genAI = new GoogleGenerativeAI(apiKey);
  const model = genAI.getGenerativeModel({
    model: getGeminiModel(),
    generationConfig: { responseMimeType: "application/json" },
  });
  const result = await model.generateContent(`${systemInstruction}\n\n${prompt}`);
  return { raw: result.response.text(), provider: "gemini" };
}

/**
 * M-07 Live Q&A / Meeting Cheat Mode: answers real-time questions during an ongoing
 * meeting using the live transcript plus scoped recent notes, past meetings, and project context.
 */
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

    const rawBody = await readBodyWithLimit(req, MAX_QA_BODY_BYTES);
    let body: Record<string, unknown>;
    try {
      const parsed = JSON.parse(rawBody.toString("utf8")) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return NextResponse.json({ error: "payload JSON tidak valid" }, { status: 400 });
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return NextResponse.json({ error: "gagal membaca JSON" }, { status: 400 });
    }

    const question = typeof body.question === "string" ? body.question.trim().slice(0, 1000) : "";
    if (question.length < 2) {
      return NextResponse.json({ error: "pertanyaan terlalu pendek" }, { status: 400 });
    }

    const rawTranscript = typeof body.liveTranscript === "string" ? body.liveTranscript.trim() : "";
    const liveTranscript =
      rawTranscript.length > MAX_TRANSCRIPT_CHARS
        ? rawTranscript.slice(rawTranscript.length - MAX_TRANSCRIPT_CHARS)
        : rawTranscript;
    const lang: "id" | "en" = body.lang === "en" ? "en" : "id";

    const rawProjectId = typeof body.projectId === "string" ? body.projectId.trim() : "";
    let validProjectId: string | null = null;
    let projectContextLine = "";

    if (rawProjectId) {
      if (!isUuid(rawProjectId)) {
        return NextResponse.json({ error: "projectId tidak valid" }, { status: 400 });
      }
      try {
        await assertProjectAccess(rawProjectId);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : "akses ditolak";
        const status = msg.toLowerCase().includes("tidak ditemukan") ? 404 : 403;
        return NextResponse.json({ error: msg }, { status });
      }
      validProjectId = rawProjectId;
    }

    const [notes, meetings, projectRow] = await Promise.all([
      prisma.note.findMany({
        where: validProjectId ? { projectId: validProjectId } : { userId },
        orderBy: { createdAt: "desc" },
        take: 10,
        select: { id: true, title: true, aiSummary: true, content: true, createdAt: true },
      }),
      prisma.meeting.findMany({
        where: validProjectId ? { projectId: validProjectId } : { userId },
        orderBy: { createdAt: "desc" },
        take: 6,
        select: { id: true, title: true, summaryMarkdown: true, createdAt: true },
      }),
      validProjectId
        ? prisma.project.findUnique({
            where: { id: validProjectId },
            select: {
              id: true,
              name: true,
              description: true,
              tasks: {
                where: { status: { not: "DONE" } },
                orderBy: [{ dueDate: "asc" }, { createdAt: "desc" }],
                take: 10,
                select: { title: true, quadrant: true, workflowState: true, dueDate: true },
              },
            },
          })
        : Promise.resolve(null),
    ]);

    const queryTokens = tokenizeQuery(question);
    const rankedNotes = notes
      .map((n, idx) => ({
        note: n,
        score:
          scoreKeywordOverlap(`${n.title} ${n.aiSummary || ""} ${n.content || ""}`, queryTokens) *
            10 +
          (notes.length - idx),
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 4)
      .map((x) => x.note);

    const rankedMeetings = meetings
      .map((m, idx) => ({
        meeting: m,
        score:
          scoreKeywordOverlap(`${m.title} ${m.summaryMarkdown || ""}`, queryTokens) * 10 +
          (meetings.length - idx),
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 3)
      .map((x) => x.meeting);

    const sources: LiveQaSource[] = [];
    if (liveTranscript) {
      sources.push({
        kind: "transcript",
        title: lang === "en" ? "Live Meeting Transcript" : "Transkrip Rapat Berlangsung",
      });
    }

    if (projectRow) {
      sources.push({
        kind: "project",
        id: projectRow.id,
        title: projectRow.name,
      });
      const taskSummary = projectRow.tasks
        .map(
          (t) =>
            `- ${t.title} [${t.quadrant}/${t.workflowState}]${
              t.dueDate ? ` (due ${formatLocalYmd(t.dueDate)})` : ""
            }`,
        )
        .join("\n");
      projectContextLine = [
        `Project: ${projectRow.name}${projectRow.description ? ` — ${projectRow.description.slice(0, 240)}` : ""}`,
        taskSummary ? `Open Project Tasks:\n${taskSummary}` : "",
      ]
        .filter(Boolean)
        .join("\n");
    }

    const noteBlocks = rankedNotes.map((n) => {
      sources.push({ kind: "note", id: n.id, title: n.title });
      const snippet = (n.aiSummary || n.content || "")
        .replace(/<!--[\s\S]*?-->/g, "")
        .trim()
        .slice(0, 450);
      return `- [Note: ${n.title} (${formatLocalYmd(n.createdAt)})] ${snippet}`;
    });

    const meetingBlocks = rankedMeetings.map((m) => {
      sources.push({ kind: "meeting", id: m.id, title: m.title });
      const snippet = (m.summaryMarkdown || "").trim().slice(0, 450);
      return `- [Meeting: ${m.title} (${formatLocalYmd(m.createdAt)})] ${snippet}`;
    });

    const systemInstruction =
      lang === "en"
        ? "You are LockIn Live Meeting Copilot. Answer concisely, accurately, and practically during an active meeting. Reply ONLY with valid JSON: {\"answer\": \"...\", \"usedSourceTitles\": [\"...\"]}."
        : "Kamu adalah LockIn Live Meeting Copilot. Jawab singkat, akurat, dan praktis untuk membantu pengguna saat rapat berlangsung. Balas HANYA JSON valid: {\"answer\": \"...\", \"usedSourceTitles\": [\"...\"]}.";

    const prompt = [
      lang === "en"
        ? "Answer the user's live meeting question using the live transcript, project context, and historical notes/meetings below. If the context does not contain a specific fact, say so clearly and give the best helpful guidance."
        : "Jawab pertanyaan rapat langsung di bawah ini berdasarkan transkrip langsung, konteks proyek, serta catatan/rapat terkait. Jika fakta spesifik tidak ada di konteks, katakan dengan jujur dan beri arahan terbaik yang membantu.",
      "",
      liveTranscript ? `LIVE TRANSCRIPT:\n${liveTranscript}` : "LIVE TRANSCRIPT: (none yet)",
      projectContextLine ? `\nPROJECT CONTEXT:\n${projectContextLine}` : "",
      meetingBlocks.length > 0 ? `\nRECENT MEETINGS:\n${meetingBlocks.join("\n")}` : "",
      noteBlocks.length > 0 ? `\nRECENT NOTES:\n${noteBlocks.join("\n")}` : "",
      "",
      `QUESTION:\n${question}`,
    ]
      .filter(Boolean)
      .join("\n");

    const { raw, provider } = await invokeLiveQaModel(userId, systemInstruction, prompt);
    const parsed = parseAiJsonObject(raw);
    const answer =
      parsed && typeof parsed.answer === "string" && parsed.answer.trim()
        ? parsed.answer.trim()
        : stripMarkdownCodeFences(raw) ||
          (lang === "en"
            ? "Could not generate a response from the current context."
            : "Belum dapat menyusun jawaban dari konteks saat ini.");

    let finalSources = sources;
    if (parsed && Array.isArray(parsed.usedSourceTitles) && parsed.usedSourceTitles.length > 0) {
      const mentioned = new Set(
        parsed.usedSourceTitles.map((s) => String(s || "").trim().toLowerCase()).filter(Boolean),
      );
      const matched = sources.filter((src) => mentioned.has(src.title.toLowerCase()));
      if (matched.length > 0) finalSources = matched;
    }

    await recordUsage({
      userId,
      category: "LIVE_QA",
      provider,
      units: 1,
      meta: {
        projectId: validProjectId,
        hasLiveTranscript: Boolean(liveTranscript),
        sourcesCount: finalSources.length,
      },
    });

    return NextResponse.json({
      answer,
      sources: finalSources,
    });
  } catch (err: unknown) {
    if (err instanceof PayloadTooLargeError) {
      return NextResponse.json({ error: "permintaan terlalu besar" }, { status: 413 });
    }
    const msg = err instanceof Error ? err.message : String(err);
    const error = msg.includes("AI lokal")
      ? "Live Q&A gagal: AI lokal tidak menjawab."
      : "Live Q&A gagal diproses. Coba lagi sebentar.";
    return NextResponse.json({ error }, { status: 503 });
  }
}
