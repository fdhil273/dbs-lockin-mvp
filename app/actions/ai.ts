"use server";

import { prisma } from "@/lib/prisma";
import { requireProjectEditor } from "@/lib/project-access";
import { getSessionUserId } from "@/lib/session";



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
      orderBy: { createdAt: 'desc' } 
    });

    const sessionsMap = new Map();
    chats.forEach(chat => {
      const sId = chat.sessionId || chat.id;
      if (!sessionsMap.has(sId)) {
        sessionsMap.set(sId, {
          id: sId,
          title: chat.title || chat.prompt.substring(0, 25) + "...",
          createdAt: chat.createdAt
        });
      }
    });
    return Array.from(sessionsMap.values());
  } catch (error) { return []; }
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
      orderBy: { createdAt: 'asc' } 
    });

    return chats.map(chat => {
      let parsedResponse;
      try { parsedResponse = JSON.parse(chat.response); } 
      catch (e) { parsedResponse = { message: chat.response }; }
      return { id: chat.id, prompt: chat.prompt, triageData: parsedResponse, createdAt: chat.createdAt };
    });
  } catch (error) { return []; }
}

// ==========================================
// 4. MENYIMPAN CHAT BARU
// ==========================================
export async function saveAiChat(prompt: string, responseJson: any, sessionId?: string) {
  try {
    const userId = await getUserId();
    if (!userId) throw new Error("Unauthorized");

    let activeSessionId = sessionId;
    let sessionTitle = prompt.substring(0, 25) + "...";
    
    // Pertahankan judul jika ini sesi lanjutan
    if (activeSessionId) {
        const existing = await prisma.aiChat.findFirst({
            where: { userId, OR: [{ sessionId: activeSessionId }, { id: activeSessionId }] }
        });
        if (existing && existing.title) sessionTitle = existing.title;
    } else {
        activeSessionId = crypto.randomUUID(); // Menggunakan bawaan Node.js, tanpa package external!
    }

    await prisma.aiChat.create({
      data: {
        userId, prompt, response: JSON.stringify(responseJson),
        sessionId: activeSessionId, title: sessionTitle
      }
    });
    return { success: true, sessionId: activeSessionId };
  } catch (error) { return { success: false }; }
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
      data: { title: newTitle }
    });
    return { success: true };
  } catch (error) { return { success: false }; }
}

export async function deleteSession(sessionId: string) {
  try {
    const userId = await getUserId();
    if (!userId) return { success: false };
    await prisma.aiChat.deleteMany({
      where: { userId, OR: [{ sessionId: sessionId }, { id: sessionId }] }
    });
    return { success: true };
  } catch (error) { return { success: false }; }
}

// ==========================================
// 6. MENYIMPAN HASIL AI KE TABEL TASK/EVENT
// ==========================================
export async function saveTriageResult(
  data: any,
  projectId: string | null,
  opsi: { simpanCatatan?: boolean; judulCatatan?: string } = {}
) {
  try {
    const userId = await getUserId();
    if (!userId) throw new Error("Unauthorized");
    const validProjectId = projectId && projectId.trim() !== "" ? projectId : null;
    // Dulu: projectId dari client langsung dipakai -> bisa menulis ke project orang lain.
    if (validProjectId) await requireProjectEditor(validProjectId);

    // Ringkasan hanya masuk Notes kalau diminta (tombol "Simpan ke Catatan").
    if (opsi.simpanCatatan && (data.message || data.summary)) {
      await prisma.note.create({ data: { title: opsi.judulCatatan || "Rekaman meeting", content: data.message || data.summary, aiSummary: data.message || data.summary, userId, projectId: validProjectId } });
    }
    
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
        const semua = [p.owner, ...p.members.map((m) => m.user)].filter(Boolean) as any[];
        anggota = semua.map((u) => ({ id: u.id, name: u.name || "Anggota" }));
      }
    }

    // Simpan Tugas beserta Tanggal & penanggung jawabnya (jika ada)
    if (data.tasks && Array.isArray(data.tasks)) {
      const taskPromises = data.tasks.map((task: any) => {
        const nama = task.assignee ? String(task.assignee).toLowerCase().trim() : "";
        const cocok = nama ? anggota.find((a) => a.name.toLowerCase().includes(nama) || nama.includes(a.name.toLowerCase())) : null;
        const parsedDate = task.dueDate ? new Date(task.dueDate) : null;
        return prisma.task.create({ data: {
          title: task.title,
          quadrant: task.quadrant || "Q4",
          status: "TODO",
          type: "TASK",
          note: task.assignee && !cocok ? `Ditugaskan kepada: ${task.assignee}` : null,
          dueDate: parsedDate,
          userId,
          projectId: validProjectId,
          assigneeId: cocok ? cocok.id : null,
        }});
      });
      await Promise.all(taskPromises);
    }
    
    // Simpan Jadwal/Event beserta Tanggalnya
    if (data.events && Array.isArray(data.events)) {
      const eventPromises = data.events.map((event: any) => {
        const parsedDate = event.date ? new Date(event.date) : null;
        return prisma.task.create({ data: { title: event.title, quadrant: "Q2", status: "TODO", type: "EVENT", dueDate: parsedDate, userId, projectId: validProjectId }});
      });
      await Promise.all(eventPromises);
    }
    
    // Simpan uang (kategori & akun ikut)
    if (data.money && Array.isArray(data.money)) {
      for (const m of data.money) {
        const nominal = Math.round(Number(m?.amount));
        if (!Number.isFinite(nominal) || nominal <= 0) continue;
        const type = m?.type === "IN" ? "IN" : "OUT";
        const kategori = ["makan", "transport", "belanja", "alat", "tagihan", "pemasukan", "lain-lain"].includes(String(m?.kategori))
          ? String(m.kategori) : type === "IN" ? "pemasukan" : "lain-lain";
        const akun = ["tunai", "bank", "e-wallet"].includes(String(m?.akun)) ? String(m.akun) : "tunai";
        await prisma.finance.create({
          data: { userId, type, amount: nominal, description: String(m?.description || "").slice(0, 200) || null, date: new Date(), kategori, akun, projectId: validProjectId },
        });
      }
    }

    // Simpan target tabungan
    if (data.savingTargets && Array.isArray(data.savingTargets)) {
      for (const s of data.savingTargets) {
        const target = Math.round(Number(s?.targetAmount));
        if (!s?.name || !Number.isFinite(target) || target <= 0) continue;
        await prisma.financeTarget.create({
          data: { userId, name: String(s.name).slice(0, 100), targetAmount: target, deadline: s.deadline ? new Date(s.deadline) : null },
        });
      }
    }

    return { success: true, message: "Tersimpan!" };
  } catch (error) { throw new Error("Gagal menyimpan ke DB"); }
}