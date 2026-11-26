"use server";

import { revalidatePath } from "next/cache";
import { invalidateTaskCaches, parseJakartaDate } from "@/lib/date-local";
import { prisma } from "@/lib/prisma";
import { requireProjectEditor } from "@/lib/project-access";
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
  const d = parseJakartaDate(raw);
  return d && !Number.isNaN(d.getTime()) ? d : null;
}

// ==========================================
// 1. MENDAPATKAN USER ID DARI SESSION LOGIN
// ==========================================
const getUserId = async () => getSessionUserId();

// ==========================================
// 2. MENGAMBIL DAFTAR SESI UNTUK SIDEBAR
// ==========================================
export async function getSidebarSessions() {
  try {
    const userId = await getUserId();
    if (!userId) return [];

    const chats = await prisma.aiChat.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
    });

    const sessionsMap = new Map();
    chats.forEach((chat) => {
      const sId = chat.sessionId || chat.id;
      if (!sessionsMap.has(sId)) {
        sessionsMap.set(sId, {
          id: sId,
          title: chat.title || chat.prompt.substring(0, 25) + "...",
          createdAt: chat.createdAt,
        });
      }
    });
    return Array.from(sessionsMap.values());
  } catch {
    return [];
  }
}

// ==========================================
// 3. MENGAMBIL OBROLAN DALAM SATU SESI
// ==========================================
export async function getSessionChats(sessionId: string) {
  try {
    const userId = await getUserId();
    if (!userId) return [];

    const chats = await prisma.aiChat.findMany({
      where: { userId, OR: [{ sessionId: sessionId }, { id: sessionId }] },
      orderBy: { createdAt: "asc" },
    });

    return chats.map((chat) => {
      let parsedResponse;
      try {
        parsedResponse = JSON.parse(chat.response);
      } catch {
        parsedResponse = { message: chat.response };
      }
      return {
        id: chat.id,
        prompt: chat.prompt,
        triageData: parsedResponse,
        createdAt: chat.createdAt,
      };
    });
  } catch {
    return [];
  }
}

// ==========================================
// 4. MENYIMPAN CHAT BARU
// ==========================================
export async function saveAiChat(prompt: string, responseJson: unknown, sessionId?: string) {
  try {
    const userId = await getUserId();
    if (!userId) throw new Error("Unauthorized");

    let activeSessionId = sessionId;
    let sessionTitle = prompt.substring(0, 25) + "...";

    // Pertahankan judul jika ini sesi lanjutan
    if (activeSessionId) {
      const existing = await prisma.aiChat.findFirst({
        where: { userId, OR: [{ sessionId: activeSessionId }, { id: activeSessionId }] },
      });
      if (existing && existing.title) sessionTitle = existing.title;
    } else {
      activeSessionId = crypto.randomUUID();
    }

    await prisma.aiChat.create({
      data: {
        userId,
        prompt,
        response: JSON.stringify(responseJson),
        sessionId: activeSessionId,
        title: sessionTitle,
      },
    });
    return { success: true, sessionId: activeSessionId };
  } catch {
    return { success: false };
  }
}

// ==========================================
// 5. CRUD SIDEBAR (RENAME & DELETE)
// ==========================================
export async function renameSession(sessionId: string, newTitle: string) {
  try {
    const userId = await getUserId();
    if (!userId) return { success: false };
    await prisma.aiChat.updateMany({
      where: { userId, OR: [{ sessionId: sessionId }, { id: sessionId }] },
      data: { title: newTitle },
    });
    return { success: true };
  } catch {
    return { success: false };
  }
}

export async function deleteSession(sessionId: string) {
  try {
    const userId = await getUserId();
    if (!userId) return { success: false };
    await prisma.aiChat.deleteMany({
      where: { userId, OR: [{ sessionId: sessionId }, { id: sessionId }] },
    });
    return { success: true };
  } catch {
    return { success: false };
  }
}

// ==========================================
// 6. MENYIMPAN HASIL AI KE TABEL TASK/EVENT/FINANCE/NOTE
// ==========================================
export async function saveTriageResult(
  data: any,
  projectId: string | null,
  opsi: { simpanCatatan?: boolean; judulCatatan?: string } = {},
) {
  try {
    const userId = await getUserId();
    if (!userId) throw new Error("Unauthorized");
    if (!data || typeof data !== "object") throw new Error("Data tidak sah");

    const validProjectId = projectId && projectId.trim() !== "" ? projectId.trim() : null;
    // Dulu: projectId dari client langsung dipakai -> bisa menulis ke project orang lain.
    if (validProjectId) await requireProjectEditor(validProjectId);

    // Daftar anggota project: dipakai untuk menerjemahkan nama -> id penanggung jawab.
    let anggota: { id: string; name: string }[] = [];
    if (validProjectId) {
      const p = await prisma.project.findUnique({
        where: { id: validProjectId },
        select: {
          owner: { select: { id: true, name: true } },
          members: { select: { user: { select: { id: true, name: true } } } },
        },
      });
      if (p) {
        const semua = [p.owner, ...p.members.map((m) => m.user)].filter(Boolean) as Array<{
          id: string;
          name: string | null;
        }>;
        anggota = semua.map((u) => ({ id: u.id, name: u.name || "Anggota" }));
      }
    }

    const touchedDates: Date[] = [];
    let wroteTasks = false;
    let wroteNotes = false;
    let wroteFinance = false;

    await prisma.$transaction(async (tx) => {
      // Ringkasan hanya masuk Notes kalau diminta (tombol "Simpan ke Catatan").
      if (opsi.simpanCatatan && (data.message || data.summary)) {
        const noteBody = String(data.message || data.summary).slice(0, 10000);
        await tx.note.create({
          data: {
            title: String(opsi.judulCatatan || "Rekaman meeting").trim().slice(0, 120),
            content: noteBody,
            aiSummary: noteBody.slice(0, 1000),
            userId,
            projectId: validProjectId,
          },
        });
        wroteNotes = true;
      }

      // Simpan Tugas beserta Tanggal & penanggung jawabnya (jika ada)
      if (Array.isArray(data.tasks)) {
        for (const task of data.tasks.slice(0, 20)) {
          if (!task || typeof task !== "object") continue;
          const title = String(task.title || "").trim().slice(0, 200);
          if (!title) continue;
          const quadrant = VALID_QUADRANTS.has(String(task.quadrant || ""))
            ? String(task.quadrant)
            : "Q4";
          const nama = task.assignee ? String(task.assignee).toLowerCase().trim() : "";
          const cocok = nama
            ? anggota.find(
                (a) =>
                  a.name.toLowerCase().includes(nama) || nama.includes(a.name.toLowerCase()),
              )
            : null;
          const parsedDate = parseValidDate(task.dueDate);

          await tx.task.create({
            data: {
              title,
              quadrant,
              status: "TODO",
              type: "TASK",
              note: task.assignee && !cocok ? `Ditugaskan kepada: ${String(task.assignee).slice(0, 100)}` : null,
              dueDate: parsedDate,
              userId,
              projectId: validProjectId,
              assigneeId: cocok ? cocok.id : null,
            },
          });
          if (parsedDate) touchedDates.push(parsedDate);
          wroteTasks = true;
        }
      }

      // Simpan Jadwal/Event beserta Tanggalnya
      if (Array.isArray(data.events)) {
        for (const event of data.events.slice(0, 20)) {
          if (!event || typeof event !== "object") continue;
          const title = String(event.title || "").trim().slice(0, 200);
          if (!title) continue;
          const parsedDate = parseValidDate(event.date ?? event.dueDate);

          await tx.task.create({
            data: {
              title,
              quadrant: "Q2",
              status: "TODO",
              type: "EVENT",
              dueDate: parsedDate,
              userId,
              projectId: validProjectId,
            },
          });
          if (parsedDate) touchedDates.push(parsedDate);
          wroteTasks = true;
        }
      }

      // Simpan uang (kategori & akun ikut)
      if (Array.isArray(data.money)) {
        for (const m of data.money.slice(0, 20)) {
          if (!m || typeof m !== "object") continue;
          const nominal = Math.round(Number(m.amount));
          if (!Number.isFinite(nominal) || nominal <= 0) continue;
          const type = m.type === "IN" ? "IN" : "OUT";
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
              description: String(m.description || "").trim().slice(0, 200) || null,
              date: new Date(),
              kategori,
              akun,
              projectId: validProjectId,
            },
          });
          wroteFinance = true;
        }
      }

      // Simpan target tabungan
      if (Array.isArray(data.savingTargets)) {
        for (const s of data.savingTargets.slice(0, 10)) {
          if (!s || typeof s !== "object") continue;
          const target = Math.round(Number(s.targetAmount));
          const name = String(s.name || "").trim().slice(0, 100);
          if (!name || !Number.isFinite(target) || target <= 0) continue;
          const deadline = parseValidDate(s.deadline);
          await tx.financeTarget.create({
            data: {
              userId,
              name,
              targetAmount: target,
              deadline,
            },
          });
          wroteFinance = true;
        }
      }
    });

    if (wroteTasks) {
      await invalidateTaskCaches(userId, ...touchedDates);
      const otherMemberIds = [
        ...new Set(anggota.map((a) => a.id).filter((id) => id !== userId)),
      ];
      if (otherMemberIds.length > 0) {
        await Promise.all(
          otherMemberIds.map((uid) => invalidateTaskCaches(uid, ...touchedDates)),
        );
      }
      revalidatePath("/dashboard/task");
      revalidatePath("/dashboard/jadwal");
    }
    if (wroteNotes) revalidatePath("/dashboard/notes");
    if (wroteFinance) revalidatePath("/dashboard/keuangan");

    return { success: true, message: "Tersimpan!" };
  } catch {
    throw new Error("Gagal menyimpan ke DB");
  }
}
