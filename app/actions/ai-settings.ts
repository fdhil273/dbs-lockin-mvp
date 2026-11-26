"use server";

import { prisma } from "@/lib/prisma";
import { getSessionUserId } from "@/lib/session";
import { revalidatePath } from "next/cache";
import { fetchAiAman, validasiAlamatAi } from "@/lib/ai-url";

export type AiSettings = { provider: string; baseUrl: string; model: string };

export async function getAiSettings(): Promise<AiSettings> {
  try {
    const userId = await getSessionUserId();
    if (!userId) return { provider: "gemini", baseUrl: "http://127.0.0.1:8080", model: "local" };
    const u = await prisma.user.findUnique({
      where: { id: userId },
      select: { aiProvider: true, aiBaseUrl: true, aiModel: true },
    });
    return {
      provider: u?.aiProvider || "gemini",
      baseUrl: u?.aiBaseUrl || "http://127.0.0.1:8080",
      model: u?.aiModel || "local",
    };
  } catch {
    return { provider: "gemini", baseUrl: "http://127.0.0.1:8080", model: "local" };
  }
}

export async function saveAiSettings(input: AiSettings) {
  const userId = await getSessionUserId();
  if (!userId) return { success: false, error: "belum login" };

  const provider = input.provider === "lokal" ? "lokal" : "gemini";
  const baseUrl = (input.baseUrl || "http://127.0.0.1:8080").trim().replace(/\/+$/, "");
  const model = (input.model || "local").trim().slice(0, 120) || "local";

  let aman = baseUrl;
  if (provider === "lokal") {
    try {
      aman = await validasiAlamatAi(baseUrl, { izinkanLokal: true });
    } catch (e: unknown) {
      return { success: false, error: e instanceof Error ? e.message : "Alamat server AI tidak sah." };
    }
  }

  try {
    await prisma.user.update({
      where: { id: userId },
      data: { aiProvider: provider, aiBaseUrl: aman, aiModel: model },
    });
    revalidatePath("/dashboard/pengaturan-ai");
    return { success: true };
  } catch {
    return { success: false, error: "Gagal menyimpan pengaturan AI." };
  }
}

/** Uji cepat: apakah server AI lokal menjawab. */
export async function testLocalAi() {
  const userId = await getSessionUserId();
  if (!userId) return { ok: false, error: "belum login" };

  const s = await getAiSettings();
  let safeBase: string;
  try {
    safeBase = await validasiAlamatAi(s.baseUrl || "http://127.0.0.1:8080", { izinkanLokal: true });
  } catch (e: unknown) {
    return { ok: false, error: e instanceof Error ? e.message : "Alamat server AI tidak sah." };
  }

  try {
    const r = await fetchAiAman(safeBase, "/v1/models", {}, { izinkanLokal: true, timeoutMs: 4000 });
    if (!r.ok) return { ok: false, error: "HTTP " + r.status };
    const j = (await r.json()) as { data?: Array<{ id?: string; name?: string }>; models?: Array<{ id?: string; name?: string }> };
    const names = (j?.data || j?.models || []).map((m) => m.id || m.name).slice(0, 3);
    return { ok: true, models: names };
  } catch (e: unknown) {
    const isTimeout = e instanceof Error && (e.name === "AbortError" || e.name === "TimeoutError");
    return {
      ok: false,
      error: isTimeout ? "timeout 4 detik" : "Server lokal tidak dapat dihubungi.",
    };
  }
}
