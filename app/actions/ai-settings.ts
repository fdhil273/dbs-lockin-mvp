"use server";

import { prisma } from "@/lib/prisma";
import { getSessionUserId } from "@/lib/session";
import { revalidatePath } from "next/cache";

export type AiSettings = { provider: string; baseUrl: string; model: string };

export async function getAiSettings(): Promise<AiSettings> {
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
}

export async function saveAiSettings(input: AiSettings) {
  const userId = await getSessionUserId();
  if (!userId) return { success: false, error: "belum login" };

  const provider = input.provider === "lokal" ? "lokal" : "gemini";
  const baseUrl = (input.baseUrl || "http://127.0.0.1:8080").trim().replace(/\/+$/, "");
  const model = (input.model || "local").trim();

  if (provider === "lokal" && !/^https?:\/\//.test(baseUrl)) {
    return { success: false, error: "alamat lokal harus diawali http:// atau https://" };
  }

  await prisma.user.update({
    where: { id: userId },
    data: { aiProvider: provider, aiBaseUrl: baseUrl, aiModel: model },
  });
  revalidatePath("/dashboard/pengaturan-ai");
  return { success: true };
}

/** Uji cepat: apakah server AI lokal menjawab. */
export async function testLocalAi() {
  const s = await getAiSettings();
  const url = (s.baseUrl || "http://127.0.0.1:8080") + "/v1/models";
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 4000);
    const r = await fetch(url, { signal: ctrl.signal });
    clearTimeout(t);
    if (!r.ok) return { ok: false, error: "HTTP " + r.status };
    const j = await r.json();
    const names = (j?.data || j?.models || []).map((m: any) => m.id || m.name).slice(0, 3);
    return { ok: true, models: names };
  } catch (e: any) {
    return { ok: false, error: e?.name === "AbortError" ? "timeout 4 detik" : String(e?.message || e) };
  }
}
