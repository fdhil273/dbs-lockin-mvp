import { NextRequest, NextResponse } from "next/server";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { prisma } from "@/lib/prisma";
import { getSessionUserId } from "@/lib/session";
import { periksaBaseUrl } from "@/lib/ai-url";
import { bangunPrompt } from "@/lib/ai-prompt";
import { invalidateTaskCaches, parseJakartaDate } from "@/lib/date-local";

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY || "");

// Pilih mesin sesuai setelan user: API Gemini atau server lokal (OpenAI-compatible).
async function jalankanAi(userId: string, prompt: string): Promise<string> {
  const u = await prisma.user.findUnique({
    where: { id: userId },
    select: { aiProvider: true, aiBaseUrl: true, aiModel: true },
  });

  if (u?.aiProvider === "lokal") {
    let base: string;
    try {
      base = periksaBaseUrl(u.aiBaseUrl || "http://127.0.0.1:8080", { izinkanLokal: true });
    } catch (e: any) {
      throw new Error(String(e?.message || "Alamat server AI tidak sah."));
    }
    const r = await fetch(base + "/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(45000),
      body: JSON.stringify({
        model: u.aiModel || "local",
        temperature: 0.2,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: "Balas hanya JSON valid, tanpa penjelasan." },
          { role: "user", content: prompt },
        ],
      }),
    });
    if (!r.ok) throw new Error("AI lokal HTTP " + r.status);
    const j = await r.json();
    return j?.choices?.[0]?.message?.content || "{}";
  }

  const model = genAI.getGenerativeModel({
    model: "gemini-3.5-flash-lite",
    generationConfig: { responseMimeType: "application/json" },
  });
  const result = await model.generateContent(prompt);
  return result.response.text();
}

// Satu pintu: teks bebas (hasil bicara) -> tugas/jadwal/catatan di DB.
export async function POST(req: NextRequest) {
  try {
    const userId = await getSessionUserId();
    if (!userId) return NextResponse.json({ error: "belum login" }, { status: 401 });

    const { transcript } = await req.json();
    const text = typeof transcript === "string" ? transcript.trim() : "";
    if (!text) return NextResponse.json({ error: "teks kosong" }, { status: 400 });

    // Konteks nyata: tugas terbuka, acara, project, saldo — supaya AI nyambung
    // dengan isi aplikasi, bukan cuma dengan pesan terakhir.
    const [tugas, projectRows, masuk, keluar, perKategori, anggota, catatan] = await Promise.all([
      prisma.task.findMany({
        where: { userId },
        orderBy: { createdAt: "desc" },
        take: 40,
        select: { title: true, type: true, quadrant: true, status: true, dueDate: true },
      }),
      prisma.project.findMany({ where: { ownerId: userId }, select: { name: true }, take: 10 }),
      prisma.finance.aggregate({ where: { userId, type: "IN" }, _sum: { amount: true } }),
      prisma.finance.aggregate({ where: { userId, type: "OUT" }, _sum: { amount: true } }),
      prisma.finance.groupBy({ by: ["kategori"], where: { userId, type: "OUT" }, _sum: { amount: true }, orderBy: { _sum: { amount: "desc" } }, take: 5 }),
      prisma.user.findMany({ where: { id: { not: userId } }, select: { name: true }, take: 10 }),
      prisma.note.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 3, select: { title: true } }),
    ]);

    const saldo = (masuk._sum.amount || 0) - (keluar._sum.amount || 0);
    const awalBulan = new Date();
    awalBulan.setDate(1);
    awalBulan.setHours(0, 0, 0, 0);
    const [masukB, keluarB, tugasTerbukaN, acaraN] = await Promise.all([
      prisma.finance.aggregate({ where: { userId, type: "IN", date: { gte: awalBulan } }, _sum: { amount: true } }),
      prisma.finance.aggregate({ where: { userId, type: "OUT", date: { gte: awalBulan } }, _sum: { amount: true } }),
      prisma.task.count({ where: { userId, type: "TASK", status: { not: "DONE" } } }),
      prisma.task.count({ where: { userId, type: "EVENT", dueDate: { gte: new Date() } } }),
    ]);
    const bulanIni = (jenis: "IN" | "OUT") => (jenis === "IN" ? masukB._sum.amount : keluarB._sum.amount) || 0;
    const prompt = bangunPrompt(text, {
      waktu: new Date().toLocaleString("id-ID", { timeZone: "Asia/Jakarta" }),
      tugasTerbuka: tugas
        .filter((x) => x.type !== "EVENT" && x.status !== "DONE")
        .map((x) => ({
          title: x.title,
          quadrant: x.quadrant,
          dueDate: x.dueDate ? x.dueDate.toISOString().slice(0, 10) : null,
        })),
      acaraMendatang: tugas
        .filter((x) => x.type === "EVENT" && x.dueDate)
        .map((x) => ({ title: x.title, at: x.dueDate!.toISOString().slice(0, 16).replace("T", " ") })),
      namaProject: projectRows.map((x) => x.name),
      saldo,
      keuangan: {
        masuk: masuk._sum.amount || 0,
        keluar: keluar._sum.amount || 0,
        perKategori: perKategori
          .filter((r: any) => r.kategori)
          .map((r: any) => ({ nama: r.kategori, total: r._sum.amount || 0 })),
      },
      hitung: {
        tugasTerbuka: tugasTerbukaN,
        acaraMendatang: acaraN,
        masukBulanIni: bulanIni("IN"),
        keluarBulanIni: bulanIni("OUT"),
      },
      anggotaProject: anggota.map((u) => u.name || "Anggota"),
      catatanTerakhir: catatan.map((n) => n.title),
    });

    const raw = await jalankanAi(userId, prompt);
    let data: any = {};
    try {
      const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
      data = JSON.parse(cleaned);
    } catch {
      return NextResponse.json({ error: "AI tak bisa diurai" }, { status: 502 });
    }

    // Cadangan cepat: kalau AI mengembalikan kosong padahal teks jelas menyebut
    // waktu/acara, sistem sendiri yang membuat jadwal (tanpa memanggil AI lagi).
    const adaWaktu = /\b(besok|lusa|hari ini|senin|selasa|rabu|kamis|jumat|sabtu|minggu|jam|pukul|tanggal)\b/i.test(text);
    const kosong = !(
      data.tasks?.length || data.events?.length || data.money?.length || data.savingTargets?.length
    );
    if (kosong && adaWaktu) {
      const ANGKA: Record<string, number> = {
        satu: 1, dua: 2, tiga: 3, empat: 4, lima: 5, enam: 6, tujuh: 7,
        delapan: 8, sembilan: 9, sepuluh: 10, sebelas: 11, dua_belas: 12, duabelas: 12,
      };
      const d = new Date();
      if (/lusa/i.test(text)) d.setDate(d.getDate() + 2);
      else if (/besok/i.test(text)) d.setDate(d.getDate() + 1);

      const jamAngka = /(?:jam|pukul)\s*(\d{1,2})/i.exec(text);
      let jam = jamAngka ? Number(jamAngka[1]) : null;
      if (jam === null) {
        const jamKata = /(?:jam|pukul)\s+([a-z]+)/i.exec(text);
        if (jamKata) jam = ANGKA[jamKata[1].toLowerCase()] ?? null;
      }
      if (jam !== null && jam >= 0 && jam <= 23) {
        if (/sore|malam|petang/i.test(text) && jam < 12) jam += 12;
        d.setHours(jam, 0, 0, 0);
      } else {
        d.setHours(9, 0, 0, 0);
      }

      const judul = text
        .replace(
          /\b(aku|saya|ada|jadwal|agenda|untuk|mengikuti|ikut|besok|lusa|hari ini|nanti|jam|pukul|pagi|siang|sore|malam|senin|selasa|rabu|kamis|jumat|sabtu|minggu|satu|dua|tiga|empat|lima|enam|tujuh|delapan|sembilan|sepuluh|sebelas|duabelas)\b/gi,
          " ",
        )
        .replace(/\b\d{1,2}\b/g, " ")
        .replace(/\s+/g, " ")
        .replace(/^[\s,.:-]+|[\s,.:-]+$/g, "")
        .trim()
        .slice(0, 90);

      data.events = [{ title: judul || text.slice(0, 60), date: d.toISOString() }];
      data.message = (data.message || "") + " (dibuat otomatis dari kalimat)";
      console.log("QUICK-ADD: cadangan waktu dipakai ->", judul);
    }

    const created: { type: string; title: string }[] = [];
    const touchedDates: Date[] = [];
    let touchedTasks = false;
    const tasks = Array.isArray(data.tasks) ? data.tasks.slice(0, 10) : [];
    const events = Array.isArray(data.events) ? data.events.slice(0, 10) : [];

    for (const t of tasks) {
      const title = String(t?.title || "").slice(0, 200);
      if (!title) continue;
      const quadrant = ["Q1", "Q2", "Q3", "Q4"].includes(t?.quadrant) ? t.quadrant : "Q4";
      const due = t?.dueDate ? parseJakartaDate(t.dueDate) : null;
      await prisma.task.create({
        data: {
          title,
          quadrant,
          status: "TODO",
          type: "TASK",
          dueDate: due,
          userId,
        },
      });
      if (due) touchedDates.push(due);
      touchedTasks = true;
      created.push({ type: "tugas", title });
    }

    for (const ev of events) {
      const title = String(ev?.title || "").slice(0, 200);
      if (!title) continue;
      const when = ev?.date ? parseJakartaDate(ev.date) : null;
      await prisma.task.create({
        data: {
          title,
          quadrant: "Q2",
          status: "TODO",
          type: "EVENT",
          dueDate: when,
          userId,
        },
      });
      if (when) touchedDates.push(when);
      touchedTasks = true;
      created.push({ type: "jadwal", title });
    }

    await prisma.aiChat.create({
      data: { userId, prompt: text, response: JSON.stringify(data), title: text.slice(0, 25) },
    });

    // Catatan: hanya dibuat kalau pengguna memang minta catatan.
    if (data.note && (data.note.title || data.note.content)) {
      await prisma.note.create({
        data: {
          userId,
          title: String(data.note.title || "Catatan").slice(0, 120),
          content: String(data.note.content || "").slice(0, 5000),
          aiSummary: String(data.note.content || "").slice(0, 500),
        },
      });
      created.push({ type: "catatan", title: String(data.note.title || "Catatan") });
    }

    // Uang: "aku habis 50rb buat makan" -> satu baris Finance
    const money = Array.isArray(data.money) ? data.money.slice(0, 10) : [];
    for (const m of money) {
      const nominal = Math.round(Number(m?.amount));
      if (!Number.isFinite(nominal) || nominal <= 0) continue;
      const type = m?.type === "IN" ? "IN" : "OUT";
      const desc = String(m?.description || "").slice(0, 200) || null;
      const kategori = ["makan", "transport", "belanja", "alat", "tagihan", "pemasukan", "lain-lain"].includes(String(m?.kategori))
        ? String(m.kategori)
        : type === "IN" ? "pemasukan" : "lain-lain";
      const akun = ["tunai", "bank", "e-wallet"].includes(String(m?.akun)) ? String(m.akun) : "tunai";
      await prisma.finance.create({ data: { userId, type, amount: nominal, description: desc, date: new Date(), kategori, akun } });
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

    if (touchedTasks) {
      await invalidateTaskCaches(userId, ...touchedDates);
    }

    return NextResponse.json({ message: data.message || "", created });
  } catch (e: any) {
    console.error("QUICK-ADD ERROR:", e);
    const m = String(e?.message || e);
    let pesan = "gagal memproses";
    if (m.includes("AI lokal")) pesan = "AI lokal tidak menjawab. Nyalakan servernya (Setting → Mesin AI → Uji mesin).";
    else if (m.includes("fetch failed") || m.includes("ENOTFOUND") || m.includes("ECONNREFUSED")) pesan = "Tak bisa menghubungi mesin AI. Periksa internet atau alamat server lokal.";
    else if (m.includes("API key") || m.includes("401") || m.includes("403")) pesan = "Kunci AI ditolak. Periksa GEMINI_API_KEY di Setting.";
    else if (m.includes("timeout") || m.includes("aborted")) pesan = "Mesin AI terlalu lama menjawab. Coba lagi atau pakai mesin lain.";
    return NextResponse.json({ error: pesan }, { status: 503 });
  }
}
