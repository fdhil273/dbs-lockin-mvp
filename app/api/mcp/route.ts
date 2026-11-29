import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { invalidateTaskCaches, parseJakartaDate } from "@/lib/date-local";
import { prisma } from "@/lib/prisma";
import { isUuid } from "@/lib/project-access";
import { checkRateLimit } from "@/lib/rate-limit";
import { PayloadTooLargeError, readBodyWithLimit } from "@/lib/read-body";
import { dispatchWebhookEvent } from "@/lib/webhooks";

export const dynamic = "force-dynamic";

const MAX_MCP_BODY_BYTES = 512 * 1024;
const VALID_QUADRANTS = new Set(["Q1", "Q2", "Q3", "Q4"]);
const VALID_WORKFLOW_STATES = new Set(["TODO", "IN_PROGRESS", "WAITING", "IN_REVIEW", "DONE"]);
const VALID_STATUSES = new Set(["TODO", "DONE"]);
const VALID_PROJECT_STATUSES = new Set(["ACTIVE", "ON_HOLD", "COMPLETED", "ARCHIVED"]);

type JsonRpcId = string | number | null;

type TokenAuthContext = {
  tokenId: string;
  userId: string;
  scopes: Set<string>;
};

const MCP_TOOLS = [
  {
    name: "search_meetings",
    description:
      "Search the authenticated user's recorded meetings by keyword query across titles, summaries, and transcripts.",
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Optional search keywords. Omit to list recent meetings.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_notulen",
    description:
      "Fetch a specific meeting's summary markdown, transcript excerpt, speaker labels, and speaker occupancy metrics by ID.",
    inputSchema: {
      type: "object",
      properties: {
        id: {
          type: "string",
          description: "Meeting ID",
        },
      },
      required: ["id"],
      additionalProperties: false,
    },
  },
  {
    name: "list_tasks",
    description:
      "List the authenticated user's tasks with optional status, workflowState, quadrant, and projectId filters.",
    inputSchema: {
      type: "object",
      properties: {
        status: { type: "string", enum: ["TODO", "DONE"] },
        workflowState: {
          type: "string",
          enum: ["TODO", "IN_PROGRESS", "WAITING", "IN_REVIEW", "DONE"],
        },
        quadrant: { type: "string", enum: ["Q1", "Q2", "Q3", "Q4"] },
        projectId: { type: "string", description: "Optional Project UUID filter" },
        limit: { type: "number", description: "Max items to return (1-100, default 50)" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "create_task",
    description: "Create a new task owned by the authenticated user (optionally within an editable project).",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "Task title (required, max 200 chars)" },
        quadrant: { type: "string", enum: ["Q1", "Q2", "Q3", "Q4"] },
        workflowState: {
          type: "string",
          enum: ["TODO", "IN_PROGRESS", "WAITING", "IN_REVIEW", "DONE"],
        },
        dueDate: { type: "string", description: "Optional ISO-8601 date/time string" },
        note: { type: "string", description: "Optional task note" },
        projectId: { type: "string", description: "Optional Project UUID" },
        type: { type: "string", enum: ["TASK", "EVENT"] },
      },
      required: ["title"],
      additionalProperties: false,
    },
  },
  {
    name: "list_projects",
    description: "List projects owned or joined by the authenticated user.",
    inputSchema: {
      type: "object",
      properties: {
        status: { type: "string", enum: ["ACTIVE", "ON_HOLD", "COMPLETED", "ARCHIVED"] },
      },
      additionalProperties: false,
    },
  },
] as const;

function noStoreHeaders(extra?: Record<string, string>): Record<string, string> {
  return {
    "Cache-Control": "no-store, private",
    Pragma: "no-cache",
    ...extra,
  };
}

function rpcSuccess(id: JsonRpcId, result: unknown, status = 200) {
  return NextResponse.json(
    { jsonrpc: "2.0", id, result },
    { status, headers: noStoreHeaders() },
  );
}

function rpcError(id: JsonRpcId, code: number, message: string, status = 200, extraHeaders?: Record<string, string>) {
  return NextResponse.json(
    { jsonrpc: "2.0", id, error: { code, message } },
    { status, headers: noStoreHeaders(extraHeaders) },
  );
}

function parseScopes(raw: string): Set<string> {
  const parts = String(raw || "")
    .split(/[,\s]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return new Set(parts);
}

function hasReadScope(scopes: Set<string>): boolean {
  return scopes.has("read") || scopes.has("*") || scopes.has("admin");
}

function hasWriteScope(scopes: Set<string>): boolean {
  return scopes.has("write") || scopes.has("*") || scopes.has("admin");
}

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

async function authenticateBearerToken(req: NextRequest): Promise<TokenAuthContext | null> {
  const authHeader = req.headers.get("authorization") || "";
  const match = /^Bearer\s+(\S+)$/i.exec(authHeader.trim());
  if (!match) return null;

  const plainToken = match[1];
  if (plainToken.length < 16 || plainToken.length > 256) return null;

  const tokenHash = crypto.createHash("sha256").update(plainToken).digest("hex");
  const tokenRow = await prisma.apiToken.findUnique({
    where: { tokenHash },
    select: { id: true, userId: true, scopes: true },
  });
  if (!tokenRow) return null;

  // Non-blocking audit update of lastUsedAt.
  void prisma.apiToken
    .update({
      where: { id: tokenRow.id },
      data: { lastUsedAt: new Date() },
    })
    .catch(() => {});

  return {
    tokenId: tokenRow.id,
    userId: tokenRow.userId,
    scopes: parseScopes(tokenRow.scopes),
  };
}

async function assertTokenProjectAccess(projectId: string, userId: string): Promise<"OWNER" | "EDITOR" | "VIEWER"> {
  if (!isUuid(projectId)) {
    throw new Error("Project ID tidak valid.");
  }
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { ownerId: true },
  });
  if (!project) {
    throw new Error("Project tidak ditemukan.");
  }
  if (project.ownerId === userId) return "OWNER";

  const member = await prisma.projectMember.findUnique({
    where: { projectId_userId: { projectId, userId } },
    select: { role: true },
  });
  if (!member) {
    throw new Error("Akses project ditolak.");
  }
  return member.role === "EDITOR" ? "EDITOR" : "VIEWER";
}

async function assertTokenProjectEditor(projectId: string, userId: string): Promise<void> {
  const role = await assertTokenProjectAccess(projectId, userId);
  if (role === "VIEWER") {
    throw new Error("Role VIEWER tidak diizinkan membuat tugas di project ini.");
  }
}

function previewText(raw: string | null | undefined, maxLen = 500): string {
  const clean = String(raw || "").replace(/\s+/g, " ").trim();
  if (!clean) return "";
  return clean.length <= maxLen ? clean : `${clean.slice(0, maxLen - 1).trimEnd()}…`;
}

async function handleSearchMeetings(userId: string, args: Record<string, unknown>) {
  const rawQuery = typeof args.query === "string" ? args.query.trim().slice(0, 200) : "";
  const tokens = rawQuery
    .toLowerCase()
    .split(/\s+/)
    .map((t) => t.replace(/[^\p{L}\p{N}_-]+/gu, ""))
    .filter((t) => t.length >= 2)
    .slice(0, 8);

  const accessScope = {
    OR: [
      { userId },
      { project: { ownerId: userId } },
      { project: { members: { some: { userId } } } },
    ],
  };

  const where =
    tokens.length > 0
      ? {
          AND: [
            accessScope,
            {
              OR: tokens.flatMap((tok) => [
                { title: { contains: tok, mode: "insensitive" as const } },
                { summaryMarkdown: { contains: tok, mode: "insensitive" as const } },
                { transcriptText: { contains: tok, mode: "insensitive" as const } },
              ]),
            },
          ],
        }
      : accessScope;

  const rows = await prisma.meeting.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: tokens.length > 0 ? 30 : 10,
    select: {
      id: true,
      title: true,
      createdAt: true,
      durationSec: true,
      momStyle: true,
      projectId: true,
      summaryMarkdown: true,
      transcriptText: true,
    },
  });

  const ranked =
    tokens.length > 0
      ? rows
          .map((r) => {
            const titleLower = r.title.toLowerCase();
            const sumLower = (r.summaryMarkdown || "").toLowerCase();
            const trLower = r.transcriptText.toLowerCase();
            let score = 0;
            for (const tok of tokens) {
              if (titleLower.includes(tok)) score += 5;
              if (sumLower.includes(tok)) score += 3;
              if (trLower.includes(tok)) score += 1;
            }
            return { row: r, score };
          })
          .sort((a, b) => b.score - a.score || b.row.createdAt.getTime() - a.row.createdAt.getTime())
          .slice(0, 10)
          .map((x) => x.row)
      : rows.slice(0, 10);

  return {
    meetings: ranked.map((m) => ({
      id: m.id,
      title: m.title,
      createdAt: m.createdAt.toISOString(),
      durationSec: m.durationSec,
      momStyle: m.momStyle,
      projectId: m.projectId,
      summaryMarkdown: previewText(m.summaryMarkdown, 600),
    })),
    count: ranked.length,
  };
}

async function handleGetNotulen(userId: string, args: Record<string, unknown>) {
  const id = typeof args.id === "string" ? args.id.trim() : "";
  if (!id || id.length > 128) {
    return { isError: true as const, data: { error: "Parameter 'id' wajib diisi." } };
  }

  const meeting = await prisma.meeting.findFirst({
    where: {
      id,
      OR: [
        { userId },
        { project: { ownerId: userId } },
        { project: { members: { some: { userId } } } },
      ],
    },
    select: {
      id: true,
      title: true,
      createdAt: true,
      durationSec: true,
      momStyle: true,
      language: true,
      projectId: true,
      summaryMarkdown: true,
      transcriptText: true,
      speakerLabelsJson: true,
      occupancyJson: true,
      highlightsJson: true,
    },
  });

  if (!meeting) {
    return { isError: true as const, data: { error: "Meeting tidak ditemukan atau akses ditolak." } };
  }

  const maxTranscript = 8000;
  const fullTranscript = meeting.transcriptText || "";
  const speakerLabels = safeJsonParse<Record<string, string>>(meeting.speakerLabelsJson, {});
  const occupancy = safeJsonParse<unknown[]>(meeting.occupancyJson, []);
  const highlights = safeJsonParse<unknown[]>(meeting.highlightsJson, []);

  return {
    isError: false as const,
    data: {
      id: meeting.id,
      title: meeting.title,
      createdAt: meeting.createdAt.toISOString(),
      durationSec: meeting.durationSec,
      momStyle: meeting.momStyle,
      language: meeting.language,
      projectId: meeting.projectId,
      summaryMarkdown: meeting.summaryMarkdown || "",
      transcriptText:
        fullTranscript.length <= maxTranscript
          ? fullTranscript
          : `${fullTranscript.slice(0, maxTranscript)}\n...[truncated]`,
      transcriptTruncated: fullTranscript.length > maxTranscript,
      speakerLabels,
      occupancy,
      highlights,
    },
  };
}

async function handleListTasks(userId: string, args: Record<string, unknown>) {
  const status = typeof args.status === "string" ? args.status.trim().toUpperCase() : "";
  const workflowState =
    typeof args.workflowState === "string" ? args.workflowState.trim().toUpperCase() : "";
  const quadrant = typeof args.quadrant === "string" ? args.quadrant.trim().toUpperCase() : "";
  const projectId = typeof args.projectId === "string" ? args.projectId.trim() : "";
  const rawLimit = typeof args.limit === "number" && Number.isFinite(args.limit) ? args.limit : 50;
  const limit = Math.max(1, Math.min(100, Math.floor(rawLimit)));

  if (status && !VALID_STATUSES.has(status)) {
    return { isError: true as const, data: { error: "Filter status tidak valid." } };
  }
  if (workflowState && !VALID_WORKFLOW_STATES.has(workflowState)) {
    return { isError: true as const, data: { error: "Filter workflowState tidak valid." } };
  }
  if (quadrant && !VALID_QUADRANTS.has(quadrant)) {
    return { isError: true as const, data: { error: "Filter quadrant tidak valid." } };
  }
  if (projectId) {
    try {
      await assertTokenProjectAccess(projectId, userId);
    } catch (e: unknown) {
      return {
        isError: true as const,
        data: { error: e instanceof Error ? e.message : "Akses project ditolak." },
      };
    }
  }

  const tasks = await prisma.task.findMany({
    where: {
      AND: [
        {
          OR: [
            { userId },
            { project: { ownerId: userId } },
            { project: { members: { some: { userId } } } },
          ],
        },
        ...(status ? [{ status }] : []),
        ...(workflowState ? [{ workflowState }] : []),
        ...(quadrant ? [{ quadrant }] : []),
        ...(projectId ? [{ projectId }] : []),
      ],
    },
    orderBy: [{ dueDate: "asc" }, { createdAt: "desc" }],
    take: limit,
    select: {
      id: true,
      title: true,
      status: true,
      workflowState: true,
      quadrant: true,
      type: true,
      dueDate: true,
      endDate: true,
      projectId: true,
      createdAt: true,
      project: { select: { name: true } },
      assignee: { select: { name: true } },
    },
  });

  return {
    isError: false as const,
    data: {
      tasks: tasks.map((t) => ({
        id: t.id,
        title: t.title,
        status: t.status,
        workflowState: t.workflowState,
        quadrant: t.quadrant,
        type: t.type,
        dueDate: t.dueDate ? t.dueDate.toISOString() : null,
        endDate: t.endDate ? t.endDate.toISOString() : null,
        projectId: t.projectId,
        projectName: t.project?.name ?? null,
        assigneeName: t.assignee?.name ?? null,
        createdAt: t.createdAt.toISOString(),
      })),
      count: tasks.length,
    },
  };
}

async function handleCreateTask(userId: string, args: Record<string, unknown>) {
  const title = typeof args.title === "string" ? args.title.trim().slice(0, 200) : "";
  if (!title) {
    return { isError: true as const, data: { error: "Parameter 'title' wajib diisi." } };
  }

  const rawQuadrant = typeof args.quadrant === "string" ? args.quadrant.trim().toUpperCase() : "Q2";
  const quadrant = VALID_QUADRANTS.has(rawQuadrant) ? rawQuadrant : "Q2";

  const rawState =
    typeof args.workflowState === "string" ? args.workflowState.trim().toUpperCase() : "TODO";
  const workflowState = VALID_WORKFLOW_STATES.has(rawState) ? rawState : "TODO";
  const status = workflowState === "DONE" ? "DONE" : "TODO";

  const rawType = typeof args.type === "string" ? args.type.trim().toUpperCase() : "TASK";
  const type = rawType === "EVENT" ? "EVENT" : "TASK";

  const note =
    typeof args.note === "string" && args.note.trim() ? args.note.trim().slice(0, 2000) : null;

  let dueDate: Date | null = null;
  if (args.dueDate !== undefined && args.dueDate !== null && String(args.dueDate).trim() !== "") {
    const parsed = parseJakartaDate(args.dueDate);
    if (!parsed || Number.isNaN(parsed.getTime())) {
      return { isError: true as const, data: { error: "Format 'dueDate' tidak valid." } };
    }
    dueDate = parsed;
  }

  const projectId =
    typeof args.projectId === "string" && args.projectId.trim() ? args.projectId.trim() : null;
  if (projectId) {
    try {
      await assertTokenProjectEditor(projectId, userId);
    } catch (e: unknown) {
      return {
        isError: true as const,
        data: { error: e instanceof Error ? e.message : "Akses tulis project ditolak." },
      };
    }
  }

  const created = await prisma.task.create({
    data: {
      title,
      quadrant,
      status,
      workflowState,
      type,
      dueDate,
      note,
      projectId,
      userId,
      completedAt: status === "DONE" ? new Date() : null,
    },
    select: {
      id: true,
      title: true,
      quadrant: true,
      status: true,
      workflowState: true,
      type: true,
      dueDate: true,
      projectId: true,
      createdAt: true,
    },
  });

  await invalidateTaskCaches(userId, dueDate).catch(() => {});
  void dispatchWebhookEvent(userId, "task.created", {
    taskId: created.id,
    title: created.title,
    quadrant: created.quadrant,
    projectId: created.projectId,
    source: "mcp",
  });

  return {
    isError: false as const,
    data: {
      task: {
        ...created,
        dueDate: created.dueDate ? created.dueDate.toISOString() : null,
        createdAt: created.createdAt.toISOString(),
      },
    },
  };
}

async function handleListProjects(userId: string, args: Record<string, unknown>) {
  const status = typeof args.status === "string" ? args.status.trim().toUpperCase() : "";
  if (status && !VALID_PROJECT_STATUSES.has(status)) {
    return { isError: true as const, data: { error: "Filter status project tidak valid." } };
  }

  const [owned, memberships] = await Promise.all([
    prisma.project.findMany({
      where: {
        ownerId: userId,
        ...(status ? { status } : {}),
      },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        name: true,
        description: true,
        status: true,
        color: true,
        createdAt: true,
        _count: { select: { tasks: true } },
      },
    }),
    prisma.projectMember.findMany({
      where: {
        userId,
        ...(status ? { project: { status } } : {}),
      },
      select: {
        role: true,
        project: {
          select: {
            id: true,
            name: true,
            description: true,
            status: true,
            color: true,
            createdAt: true,
            _count: { select: { tasks: true } },
          },
        },
      },
    }),
  ]);

  const seen = new Set<string>();
  const projects: Array<{
    id: string;
    name: string;
    description: string | null;
    status: string;
    color: string;
    role: string;
    taskCount: number;
    createdAt: string;
  }> = [];

  for (const p of owned) {
    seen.add(p.id);
    projects.push({
      id: p.id,
      name: p.name,
      description: p.description,
      status: p.status,
      color: p.color,
      role: "OWNER",
      taskCount: p._count.tasks,
      createdAt: p.createdAt.toISOString(),
    });
  }

  for (const m of memberships) {
    if (seen.has(m.project.id)) continue;
    projects.push({
      id: m.project.id,
      name: m.project.name,
      description: m.project.description,
      status: m.project.status,
      color: m.project.color,
      role: m.role === "EDITOR" ? "EDITOR" : "VIEWER",
      taskCount: m.project._count.tasks,
      createdAt: m.project.createdAt.toISOString(),
    });
  }

  return { projects, count: projects.length };
}

export async function GET(req: NextRequest) {
  const auth = await authenticateBearerToken(req);
  if (!auth) {
    return rpcError(null, -32001, "Unauthorized", 401, {
      "WWW-Authenticate": 'Bearer realm="LockIn MCP"',
    });
  }
  return NextResponse.json(
    { error: "Use HTTP POST for JSON-RPC 2.0 MCP requests." },
    { status: 405, headers: noStoreHeaders({ Allow: "POST" }) },
  );
}

export async function POST(req: NextRequest) {
  let reqId: JsonRpcId = null;

  try {
    const auth = await authenticateBearerToken(req);
    if (!auth) {
      return rpcError(null, -32001, "Unauthorized", 401, {
        "WWW-Authenticate": 'Bearer realm="LockIn MCP"',
      });
    }

    const rate = checkRateLimit(`mcp:${auth.tokenId}`, { windowMs: 60_000, max: 120 });
    if (!rate.allowed) {
      return rpcError(null, -32029, "Rate limit exceeded", 429, {
        "Retry-After": String(rate.retryAfterSec),
      });
    }

    const rawBody = await readBodyWithLimit(req, MAX_MCP_BODY_BYTES);
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawBody.toString("utf8"));
    } catch {
      return rpcError(null, -32700, "Parse error: invalid JSON", 400);
    }

    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return rpcError(null, -32600, "Invalid Request: expected JSON-RPC object", 400);
    }

    const rpc = parsed as Record<string, unknown>;
    const hasId = rpc.id !== undefined;
    if (
      typeof rpc.id === "string" ||
      typeof rpc.id === "number" ||
      rpc.id === null
    ) {
      reqId = rpc.id;
    }

    if (rpc.jsonrpc !== "2.0" || typeof rpc.method !== "string" || !rpc.method.trim()) {
      return rpcError(reqId, -32600, "Invalid Request", 400);
    }

    const method = rpc.method.trim();

    // JSON-RPC notifications (no id) acknowledge immediately with 202.
    if (!hasId || method.startsWith("notifications/")) {
      return new NextResponse(null, { status: 202, headers: noStoreHeaders() });
    }

    if (method === "initialize") {
      const params =
        rpc.params && typeof rpc.params === "object" && !Array.isArray(rpc.params)
          ? (rpc.params as Record<string, unknown>)
          : {};
      const clientVersion =
        typeof params.protocolVersion === "string" && params.protocolVersion.trim()
          ? params.protocolVersion.trim()
          : "2025-03-26";
      const protocolVersion =
        clientVersion === "2024-11-05" || clientVersion === "2025-03-26"
          ? clientVersion
          : "2025-03-26";

      return rpcSuccess(reqId, {
        protocolVersion,
        capabilities: {
          tools: { listChanged: false },
        },
        serverInfo: {
          name: "lockin-mcp",
          version: "1.0.0",
        },
      });
    }

    if (method === "ping") {
      return rpcSuccess(reqId, {});
    }

    if (method === "tools/list") {
      return rpcSuccess(reqId, {
        tools: MCP_TOOLS,
      });
    }

    if (method === "tools/call") {
      const params =
        rpc.params && typeof rpc.params === "object" && !Array.isArray(rpc.params)
          ? (rpc.params as Record<string, unknown>)
          : null;
      const toolName = params && typeof params.name === "string" ? params.name.trim() : "";
      const args =
        params && params.arguments && typeof params.arguments === "object" && !Array.isArray(params.arguments)
          ? (params.arguments as Record<string, unknown>)
          : {};

      if (!toolName) {
        return rpcError(reqId, -32602, "Invalid params: missing tool name", 400);
      }

      if (toolName === "create_task") {
        if (!hasWriteScope(auth.scopes)) {
          return rpcError(reqId, -32003, "Forbidden: token lacks 'write' scope", 403);
        }
        const result = await handleCreateTask(auth.userId, args);
        return rpcSuccess(reqId, {
          content: [{ type: "text", text: JSON.stringify(result.data, null, 2) }],
          structuredContent: result.data,
          ...(result.isError ? { isError: true } : {}),
        });
      }

      if (!hasReadScope(auth.scopes)) {
        return rpcError(reqId, -32003, "Forbidden: token lacks 'read' scope", 403);
      }

      if (toolName === "search_meetings") {
        const data = await handleSearchMeetings(auth.userId, args);
        return rpcSuccess(reqId, {
          content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
          structuredContent: data,
        });
      }

      if (toolName === "get_notulen") {
        const result = await handleGetNotulen(auth.userId, args);
        return rpcSuccess(reqId, {
          content: [{ type: "text", text: JSON.stringify(result.data, null, 2) }],
          structuredContent: result.data,
          ...(result.isError ? { isError: true } : {}),
        });
      }

      if (toolName === "list_tasks") {
        const result = await handleListTasks(auth.userId, args);
        return rpcSuccess(reqId, {
          content: [{ type: "text", text: JSON.stringify(result.data, null, 2) }],
          structuredContent: result.data,
          ...(result.isError ? { isError: true } : {}),
        });
      }

      if (toolName === "list_projects") {
        const data = await handleListProjects(auth.userId, args);
        return rpcSuccess(reqId, {
          content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
          structuredContent: data,
        });
      }

      return rpcError(reqId, -32601, `Unknown tool: ${toolName}`, 404);
    }

    return rpcError(reqId, -32601, `Method not found: ${method}`, 404);
  } catch (err: unknown) {
    if (err instanceof PayloadTooLargeError) {
      return rpcError(reqId, -32600, "Payload too large", 413);
    }
    console.error("MCP API ERROR:", err);
    return rpcError(reqId, -32603, "Internal server error", 500);
  }
}
