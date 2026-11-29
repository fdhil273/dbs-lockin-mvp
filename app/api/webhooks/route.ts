import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isUuid } from "@/lib/project-access";
import { PayloadTooLargeError, readBodyWithLimit } from "@/lib/read-body";
import { getSessionUserId } from "@/lib/session";
import { getUsageSummary } from "@/lib/usage-ledger";
import { parseWebhookEvents, validateWebhookUrl } from "@/lib/webhooks";

export const dynamic = "force-dynamic";

const ALLOWED_SCOPES = new Set(["read", "write"]);
const EVENT_NAME_RE = /^(?:\*|[a-z][a-z0-9_.-]{1,60})$/;
const MAX_TOKENS_PER_USER = 25;
const MAX_WEBHOOKS_PER_USER = 20;

function noStoreHeaders(): Record<string, string> {
  return {
    "Cache-Control": "no-store, private",
    Pragma: "no-cache",
  };
}

function jsonNoStore(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: noStoreHeaders() });
}

function normalizeScopes(raw: unknown): string {
  const items = Array.isArray(raw)
    ? raw.map((x) => String(x || ""))
    : typeof raw === "string"
      ? raw.split(/[,\s]+/)
      : [];

  const valid = [...new Set(items.map((s) => s.trim().toLowerCase()).filter((s) => ALLOWED_SCOPES.has(s)))];
  if (valid.length === 0) return "read,write";
  return valid.join(",");
}

function normalizeEvents(raw: unknown): string[] {
  const items = Array.isArray(raw)
    ? raw.map((x) => String(x ?? ""))
    : typeof raw === "string"
      ? raw.split(/[,\s]+/)
      : [];

  const unique: string[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const clean = item.trim().toLowerCase();
    if (!clean || seen.has(clean)) continue;
    if (!EVENT_NAME_RE.test(clean)) {
      throw new Error(`Nama event webhook tidak valid: ${clean.slice(0, 32)}`);
    }
    seen.add(clean);
    unique.push(clean);
    if (unique.length >= 20) break;
  }

  if (unique.length === 0) {
    throw new Error("Pilih minimal satu event webhook (mis. meeting.completed).");
  }
  return unique;
}

async function parseJsonObjectBody(req: NextRequest, maxBytes: number): Promise<Record<string, unknown> | null> {
  const rawBody = await readBodyWithLimit(req, maxBytes);
  if (rawBody.length === 0) return {};
  try {
    const parsed: unknown = JSON.parse(rawBody.toString("utf8"));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

export async function GET(req: NextRequest) {
  try {
    const userId = await getSessionUserId();
    if (!userId) return jsonNoStore({ error: "Unauthorized" }, 401);

    const rawDays = Number(req.nextUrl.searchParams.get("days"));
    const days = Number.isFinite(rawDays) && rawDays >= 1 ? Math.min(365, Math.floor(rawDays)) : 30;

    const [webhookRows, tokenRows, usage] = await Promise.all([
      prisma.webhookEndpoint.findMany({
        where: { userId },
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          url: true,
          eventsJson: true,
          enabled: true,
          createdAt: true,
        },
      }),
      prisma.apiToken.findMany({
        where: { userId },
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          name: true,
          scopes: true,
          lastUsedAt: true,
          createdAt: true,
        },
      }),
      getUsageSummary(userId, days),
    ]);

    const webhooks = webhookRows.map((w) => ({
      id: w.id,
      url: w.url,
      events: parseWebhookEvents(w.eventsJson),
      eventsJson: w.eventsJson,
      enabled: w.enabled,
      createdAt: w.createdAt.toISOString(),
    }));

    const tokens = tokenRows.map((t) => ({
      id: t.id,
      name: t.name,
      scopes: t.scopes,
      lastUsedAt: t.lastUsedAt ? t.lastUsedAt.toISOString() : null,
      createdAt: t.createdAt.toISOString(),
    }));

    return jsonNoStore({ webhooks, tokens, usage });
  } catch (err) {
    console.error("WEBHOOKS GET ERROR:", err);
    return jsonNoStore({ error: "Gagal memuat konfigurasi integrasi." }, 500);
  }
}

export async function POST(req: NextRequest) {
  try {
    const userId = await getSessionUserId();
    if (!userId) return jsonNoStore({ error: "Unauthorized" }, 401);

    const body = await parseJsonObjectBody(req, 64 * 1024);
    if (!body) return jsonNoStore({ error: "Body JSON tidak sah." }, 400);

    const action = typeof body.action === "string" ? body.action.trim() : "";

    if (action === "create_token") {
      const name = typeof body.name === "string" ? body.name.trim().slice(0, 80) : "";
      if (!name) {
        return jsonNoStore({ error: "Nama API token tidak boleh kosong." }, 400);
      }

      const existingCount = await prisma.apiToken.count({ where: { userId } });
      if (existingCount >= MAX_TOKENS_PER_USER) {
        return jsonNoStore({ error: `Maksimal ${MAX_TOKENS_PER_USER} API token per pengguna.` }, 400);
      }

      const scopes = normalizeScopes(body.scopes);
      const plainToken = `lck_${crypto.randomBytes(32).toString("base64url")}`;
      const tokenHash = crypto.createHash("sha256").update(plainToken).digest("hex");

      const created = await prisma.apiToken.create({
        data: {
          userId,
          name,
          tokenHash,
          scopes,
        },
        select: {
          id: true,
          name: true,
          scopes: true,
          lastUsedAt: true,
          createdAt: true,
        },
      });

      return jsonNoStore(
        {
          token: {
            id: created.id,
            name: created.name,
            scopes: created.scopes,
            lastUsedAt: null,
            createdAt: created.createdAt.toISOString(),
          },
          plainToken,
        },
        201,
      );
    }

    if (action === "create_webhook") {
      const existingCount = await prisma.webhookEndpoint.count({ where: { userId } });
      if (existingCount >= MAX_WEBHOOKS_PER_USER) {
        return jsonNoStore(
          { error: `Maksimal ${MAX_WEBHOOKS_PER_USER} endpoint webhook per pengguna.` },
          400,
        );
      }

      let safeUrl: string;
      let events: string[];
      try {
        safeUrl = await validateWebhookUrl(body.url);
        events = normalizeEvents(body.events);
      } catch (validationErr: unknown) {
        return jsonNoStore(
          {
            error:
              validationErr instanceof Error
                ? validationErr.message
                : "Konfigurasi webhook tidak valid.",
          },
          400,
        );
      }

      const signingSecret = `whsec_${crypto.randomBytes(24).toString("base64url")}`;
      const eventsJson = JSON.stringify(events);

      const created = await prisma.webhookEndpoint.create({
        data: {
          userId,
          url: safeUrl,
          secret: signingSecret,
          eventsJson,
          enabled: true,
        },
        select: {
          id: true,
          url: true,
          eventsJson: true,
          enabled: true,
          createdAt: true,
        },
      });

      return jsonNoStore(
        {
          webhook: {
            id: created.id,
            url: created.url,
            events,
            eventsJson: created.eventsJson,
            enabled: created.enabled,
            createdAt: created.createdAt.toISOString(),
          },
          signingSecret,
        },
        201,
      );
    }

    return jsonNoStore({ error: "Aksi tidak dikenal. Gunakan create_token atau create_webhook." }, 400);
  } catch (err: unknown) {
    if (err instanceof PayloadTooLargeError) {
      return jsonNoStore({ error: "Payload terlalu besar." }, 413);
    }
    console.error("WEBHOOKS POST ERROR:", err);
    return jsonNoStore({ error: "Gagal menyimpan token atau webhook." }, 500);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const userId = await getSessionUserId();
    if (!userId) return jsonNoStore({ error: "Unauthorized" }, 401);

    const body = await parseJsonObjectBody(req, 16 * 1024);
    if (!body) return jsonNoStore({ error: "Body JSON tidak sah." }, 400);

    const id = typeof body.id === "string" ? body.id.trim() : "";
    if (!isUuid(id)) {
      return jsonNoStore({ error: "ID webhook tidak valid." }, 400);
    }
    if (typeof body.enabled !== "boolean") {
      return jsonNoStore({ error: "Field 'enabled' harus bertipe boolean." }, 400);
    }

    const updated = await prisma.webhookEndpoint.updateMany({
      where: { id, userId },
      data: { enabled: body.enabled },
    });

    if (updated.count === 0) {
      return jsonNoStore({ error: "Webhook tidak ditemukan." }, 404);
    }

    const row = await prisma.webhookEndpoint.findFirst({
      where: { id, userId },
      select: {
        id: true,
        url: true,
        eventsJson: true,
        enabled: true,
        createdAt: true,
      },
    });
    if (!row) return jsonNoStore({ error: "Webhook tidak ditemukan." }, 404);

    return jsonNoStore({
      webhook: {
        id: row.id,
        url: row.url,
        events: parseWebhookEvents(row.eventsJson),
        eventsJson: row.eventsJson,
        enabled: row.enabled,
        createdAt: row.createdAt.toISOString(),
      },
    });
  } catch (err: unknown) {
    if (err instanceof PayloadTooLargeError) {
      return jsonNoStore({ error: "Payload terlalu besar." }, 413);
    }
    console.error("WEBHOOKS PATCH ERROR:", err);
    return jsonNoStore({ error: "Gagal memperbarui status webhook." }, 500);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const userId = await getSessionUserId();
    if (!userId) return jsonNoStore({ error: "Unauthorized" }, 401);

    const body = await parseJsonObjectBody(req, 16 * 1024);
    if (!body) return jsonNoStore({ error: "Body JSON tidak sah." }, 400);

    const rawId =
      typeof body.id === "string" && body.id.trim()
        ? body.id.trim()
        : req.nextUrl.searchParams.get("id")?.trim() || "";
    const rawType =
      typeof body.type === "string" && body.type.trim()
        ? body.type.trim().toLowerCase()
        : req.nextUrl.searchParams.get("type")?.trim().toLowerCase() || "";

    if (!isUuid(rawId)) {
      return jsonNoStore({ error: "ID item tidak valid." }, 400);
    }

    if (rawType === "token") {
      const res = await prisma.apiToken.deleteMany({ where: { id: rawId, userId } });
      if (res.count === 0) return jsonNoStore({ error: "API token tidak ditemukan." }, 404);
      return jsonNoStore({ deleted: true, id: rawId, type: "token" });
    }

    if (rawType === "webhook") {
      const res = await prisma.webhookEndpoint.deleteMany({ where: { id: rawId, userId } });
      if (res.count === 0) return jsonNoStore({ error: "Webhook tidak ditemukan." }, 404);
      return jsonNoStore({ deleted: true, id: rawId, type: "webhook" });
    }

    if (rawType && rawType !== "token" && rawType !== "webhook") {
      return jsonNoStore({ error: "Parameter 'type' harus 'webhook' atau 'token'." }, 400);
    }

    const wh = await prisma.webhookEndpoint.deleteMany({ where: { id: rawId, userId } });
    if (wh.count > 0) {
      return jsonNoStore({ deleted: true, id: rawId, type: "webhook" });
    }

    const tk = await prisma.apiToken.deleteMany({ where: { id: rawId, userId } });
    if (tk.count > 0) {
      return jsonNoStore({ deleted: true, id: rawId, type: "token" });
    }

    return jsonNoStore({ error: "Webhook atau API token tidak ditemukan." }, 404);
  } catch (err: unknown) {
    if (err instanceof PayloadTooLargeError) {
      return jsonNoStore({ error: "Payload terlalu besar." }, 413);
    }
    console.error("WEBHOOKS DELETE ERROR:", err);
    return jsonNoStore({ error: "Gagal menghapus item." }, 500);
  }
}
