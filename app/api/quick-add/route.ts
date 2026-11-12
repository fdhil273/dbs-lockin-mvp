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
  "events": [ { "title": "judul", "date": "ISO8601 atau null" } ],
  "money": [ { "type": "IN|OUT", "amount": 50000, "description": "makan" } ],
  "savingTargets": [ { "name": "laptop baru", "targetAmount": 2000000, "deadline": "ISO8601 atau null" } ]
}
Aturan: "besok"/"senin" dihitung dari waktu sekarang. Kalau tidak ada tugas/acara/uang, kembalikan array kosong.
Uang: "50rb" = 50000, "1,5jt" = 1500000. "habis/belanja/bayar" = OUT, "gaji/dapat/dikasih" = IN.
PENTING: "nabung/menabung/target/infaq buat X" BUKAN uang masuk. Itu savingTargets, dan money harus kosong.
PENTING: kalau ada jam/sebutan waktu (mis. "jam delapan pagi", "besok sore"), WAJIB isi dueDate/date, jangan null.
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

    // Uang: "aku habis 50rb buat makan" -> satu baris Finance
    const money = Array.isArray(data.money) ? data.money.slice(0, 10) : [];
    for (const m of money) {
      const nominal = Math.round(Number(m?.amount));
      if (!Number.isFinite(nominal) || nominal <= 0) continue;
      const type = m?.type === "IN" ? "IN" : "OUT";
      const desc = String(m?.description || "").slice(0, 200) || null;
      await prisma.finance.create({ data: { userId, type, amount: nominal, description: desc, date: new Date() } });
      created.push({ type: type === "IN" ? "uang masuk" : "uang keluar", title: `${nominal}${desc ? " · " + desc : ""}` });
    }

    // Target tabungan: "aku mau nabung 2 juta buat laptop"
    const tgs = Array.isArray(data.savingTargets) ? data.savingTargets.slice(0, 5) : [];
    for (const t of tgs) {
      const nominal = Math.round(Number(t?.targetAmount));
      const name = String(t?.name || "").trim().slice(0, 100);
      if (!name || !Number.isFinite(nominal) || nominal <= 0) continue;
      const dl = t?.deadline ? new Date(t.deadline) : null;
      await prisma.financeTarget.create({
        data: { userId, name, targetAmount: nominal, deadline: dl && !isNaN(dl.getTime()) ? dl : null },
      });
      created.push({ type: "target tabungan", title: `${name} · ${nominal}` });
    }

    return NextResponse.json({ message: data.message || "", created });
  } catch (e) {
    console.error("QUICK-ADD ERROR:", e);
    return NextResponse.json({ error: "gagal memproses" }, { status: 500 });
  }
}
