import { NextRequest, NextResponse } from "next/server";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { prisma } from "@/lib/prisma";
import { getSessionUserId } from "@/lib/session";

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY || "");

// Satu pintu: teks bebas (hasil bicara) -> tugas/jadwal/catatan di DB.
export async function POST(req: NextRequest) {
  try {
    const userId = await getSessionUserId();
    if (!userId) return NextResponse.json({ error: "belum login" }, { status: 401 });

    const { transcript } = await req.json();
    const text = typeof transcript === "string" ? transcript.trim() : "";
    if (!text) return NextResponse.json({ error: "teks kosong" }, { status: 400 });

    const model = genAI.getGenerativeModel({
      model: "gemini-3.5-flash-lite",
      generationConfig: { responseMimeType: "application/json" },
    });

    const prompt = `Anda asisten yang mengubah ucapan santai orang Indonesia menjadi data terstruktur.
Waktu sekarang: ${new Date().toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })}

Balas HANYA JSON:
{
  "message": "ringkasan 1 kalimat",
  "tasks": [ { "title": "judul singkat", "quadrant": "Q1|Q2|Q3|Q4", "dueDate": "ISO8601 atau null" } ],
  "events": [ { "title": "judul", "date": "ISO8601 atau null" } ]
}
Aturan: "besok"/"senin" dihitung dari waktu sekarang. Kalau tidak ada tugas maupun acara, kembalikan array kosong.
Teks: "${text.replace(/"/g, "'")}"`;

    const result = await model.generateContent(prompt);
    let data: any = {};
    try {
      data = JSON.parse(result.response.text());
    } catch {
      return NextResponse.json({ error: "AI tak bisa diurai" }, { status: 502 });
    }

    const created: { type: string; title: string }[] = [];
    const tasks = Array.isArray(data.tasks) ? data.tasks.slice(0, 10) : [];
    const events = Array.isArray(data.events) ? data.events.slice(0, 10) : [];

    for (const t of tasks) {
      const title = String(t?.title || "").slice(0, 200);
      if (!title) continue;
      const quadrant = ["Q1", "Q2", "Q3", "Q4"].includes(t?.quadrant) ? t.quadrant : "Q4";
      const due = t?.dueDate ? new Date(t.dueDate) : null;
      await prisma.task.create({
        data: {
          title,
          quadrant,
          status: "TODO",
          type: "TASK",
          dueDate: due && !isNaN(due.getTime()) ? due : null,
          userId,
        },
      });
      created.push({ type: "tugas", title });
    }

    for (const ev of events) {
      const title = String(ev?.title || "").slice(0, 200);
      if (!title) continue;
      const when = ev?.date ? new Date(ev.date) : null;
      await prisma.task.create({
        data: {
          title,
          quadrant: "Q2",
          status: "TODO",
          type: "EVENT",
          dueDate: when && !isNaN(when.getTime()) ? when : null,
          userId,
        },
      });
      created.push({ type: "jadwal", title });
    }

    await prisma.aiChat.create({
      data: { userId, prompt: text, response: JSON.stringify(data), title: text.slice(0, 25) },
    });

    return NextResponse.json({ message: data.message || "", created });
  } catch (e) {
    console.error("QUICK-ADD ERROR:", e);
    return NextResponse.json({ error: "gagal memproses" }, { status: 500 });
  }
}
