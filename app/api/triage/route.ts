import { prisma } from "@/lib/prisma";
import { bangunPrompt } from "@/lib/ai-prompt";
import { NextRequest, NextResponse } from 'next/server';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { cookies } from 'next/headers';
import { saveAiChat } from '@/app/actions/ai';
import { getSessionUserId } from "@/lib/session";


const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY || "");

// Dulu fungsi ini memakai prisma.user.findFirst() → konteks & simpanan chat
// bisa nyasar ke akun orang lain. Sekarang ikut cookie session.
async function getActiveUserId() {
  try {
    return getSessionUserId();
  } catch (e) { return null; }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { transcript, sessionId } = body;

    if (!transcript) return NextResponse.json({ error: "Transkrip kosong" }, { status: 400 });

    const userId = await getActiveUserId();
    // Dulu anonim bisa membakar kuota Gemini lewat endpoint ini.
    if (!userId) return NextResponse.json({ error: "belum login" }, { status: 401 });
    
    // 1. Konteks lengkap dari DB (tugas, project, keuangan, anggota, catatan)
    let prompt = "";
    if (userId) {
      try {
        const [tugas, projectRows, masuk, keluar, masukB, keluarB, tugasTerbukaN, acaraN, perKategori, anggota, catatan] = await Promise.all([
          prisma.task.findMany({
            where: { userId },
            orderBy: { createdAt: "desc" },
            take: 40,
            select: { title: true, type: true, quadrant: true, status: true, dueDate: true },
          }),
          prisma.project.findMany({ where: { ownerId: userId }, select: { name: true }, take: 10 }),
          prisma.finance.aggregate({ where: { userId, type: "IN" }, _sum: { amount: true } }),
          prisma.finance.aggregate({ where: { userId, type: "OUT" }, _sum: { amount: true } }),
          prisma.finance.aggregate({ where: { userId, type: "IN", date: { gte: (() => { const d = new Date(); d.setDate(1); d.setHours(0, 0, 0, 0); return d; })() } }, _sum: { amount: true } }),
          prisma.finance.aggregate({ where: { userId, type: "OUT", date: { gte: (() => { const d = new Date(); d.setDate(1); d.setHours(0, 0, 0, 0); return d; })() } }, _sum: { amount: true } }),
          prisma.task.count({ where: { userId, type: "TASK", status: { not: "DONE" } } }),
          prisma.task.count({ where: { userId, type: "EVENT", dueDate: { gte: new Date() } } }),
          prisma.finance.groupBy({ by: ["kategori"], where: { userId, type: "OUT" }, _sum: { amount: true }, orderBy: { _sum: { amount: "desc" } }, take: 5 }),
          prisma.user.findMany({ where: { id: { not: userId } }, select: { name: true }, take: 10 }),
          prisma.note.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 3, select: { title: true } }),
        ]);

        // 2. Riwayat percakapan sesi ini (biar nyambung)
        let riwayat = "";
        if (sessionId) {
          const pastChats = await prisma.aiChat.findMany({
            where: { userId, OR: [{ sessionId }, { id: sessionId }] },
            orderBy: { createdAt: "desc" },
            take: 8,
          });
          if (pastChats.length) {
            riwayat = pastChats.slice().reverse().map((c) => `User: ${c.prompt}\nAI: ${c.response}`).join("\n\n");
          }
        }

        prompt = bangunPrompt(transcript, {
          waktu: new Date().toLocaleString("id-ID", { timeZone: "Asia/Jakarta" }),
          tugasTerbuka: tugas
            .filter((x) => x.type !== "EVENT" && x.status !== "DONE")
            .map((x) => ({ title: x.title, quadrant: x.quadrant, dueDate: x.dueDate ? x.dueDate.toISOString().slice(0, 10) : null })),
          acaraMendatang: tugas
            .filter((x) => x.type === "EVENT" && x.dueDate)
            .map((x) => ({ title: x.title, at: x.dueDate!.toISOString().slice(0, 16).replace("T", " ") })),
          namaProject: projectRows.map((x) => x.name),
          saldo: (masuk._sum.amount || 0) - (keluar._sum.amount || 0),
          keuangan: {
            masuk: masuk._sum.amount || 0,
            keluar: keluar._sum.amount || 0,
            perKategori: perKategori.filter((r: any) => r.kategori).map((r: any) => ({ nama: r.kategori, total: r._sum.amount || 0 })),
          },
          hitung: {
            tugasTerbuka: tugasTerbukaN,
            acaraMendatang: acaraN,
            masukBulanIni: masukB._sum.amount || 0,
            keluarBulanIni: keluarB._sum.amount || 0,
          },
          anggotaProject: anggota.map((u) => u.name || "Anggota"),
          catatanTerakhir: catatan.map((n) => n.title),
          riwayat,
        });
      } catch (e) {
        console.warn("Konteks DB gagal, pakai prompt minimal");
      }
    }
    if (!prompt) {
      prompt = bangunPrompt(transcript, { waktu: new Date().toLocaleString("id-ID", { timeZone: "Asia/Jakarta" }) });
    }
    const model = genAI.getGenerativeModel({ model: "gemini-3.5-flash-lite", generationConfig: { responseMimeType: "application/json" } });
    const result = await model.generateContent(prompt);
    const triageData = JSON.parse(result.response.text());

    // 3b. Kalau AI mengusulkan project baru, buat sekarang.
    let projectId: string | null = null;
    const namaProject = (triageData as any)?.project?.name;
    if (userId && typeof namaProject === "string" && namaProject.trim()) {
      const proj = await prisma.project.create({
        data: { name: namaProject.trim().slice(0, 80), ownerId: userId },
      });
      projectId = proj.id;
      (triageData as any).project = { id: proj.id, name: proj.name };
    }

    // 4. Simpan ke Database
    let returnedSessionId = sessionId;
    try {
      if (userId) {
        const saved = await saveAiChat(transcript, triageData, sessionId);
        if (saved.success && saved.sessionId) returnedSessionId = saved.sessionId;
      }
    } catch (saveError) { console.error("Gagal simpan DB"); }

    return NextResponse.json({ ...triageData, sessionId: returnedSessionId }, { status: 200 });

  } catch (error) {
    console.error("API Error:", error);
    return NextResponse.json({ error: "Gagal memproses AI" }, { status: 500 });
  }
}