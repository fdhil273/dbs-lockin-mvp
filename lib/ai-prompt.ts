// Satu sumber prompt untuk semua jalur AI (pill/voice dan AI Agent/chat),
// supaya hasilnya konsisten dengan semua fitur LockIn.

export type Konteks = {
  waktu: string;
  tugasTerbuka?: { title: string; quadrant: string; dueDate?: string | null }[];
  acaraMendatang?: { title: string; at?: string | null }[];
  namaProject?: string[];
  riwayat?: string;
  saldo?: number;
  keuangan?: { masuk: number; keluar: number; perKategori?: { nama: string; total: number }[] };
  anggotaProject?: string[];
  catatanTerakhir?: string[];
  hitung?: { tugasTerbuka?: number; acaraMendatang?: number; masukBulanIni?: number; keluarBulanIni?: number };
};

export function bangunPrompt(teks: string, k: Konteks) {
  const tugas = (k.tugasTerbuka || [])
    .slice(0, 25)
    .map((t) => `- ${t.title} [${t.quadrant}]${t.dueDate ? " tenggat " + t.dueDate : ""}`)
    .join("\n");
  const acara = (k.acaraMendatang || [])
    .slice(0, 15)
    .map((a) => `- ${a.title}${a.at ? " pada " + a.at : ""}`)
    .join("\n");

  return `Anda "LockIn AI", asisten produktivitas berbahasa Indonesia yang mengubah ucapan/teks bebas
menjadi data terstruktur. Anda juga boleh menjawab pertanyaan biasa.

Waktu sekarang (Asia/Jakarta): ${k.waktu}

[DATA PENGGUNA]
Tugas terbuka:
${tugas || "- tidak ada"}
Acara mendatang:
${acara || "- tidak ada"}
Project: ${(k.namaProject || []).join(", ") || "belum ada"}
Anggota yang bisa ditugaskan: ${(k.anggotaProject || []).join(", ") || "belum ada"}
Keuangan: masuk ${k.keuangan?.masuk ?? k.saldo ?? 0} · keluar ${k.keuangan?.keluar ?? 0} · saldo ${k.saldo ?? 0}
Angka ringkas (PAKAI INI kalau ditanya jumlah, jangan menghitung sendiri):
- tugas terbuka: ${k.hitung?.tugasTerbuka ?? 0}
- acara mendatang: ${k.hitung?.acaraMendatang ?? 0}
- uang masuk bulan ini: ${k.hitung?.masukBulanIni ?? 0}
- uang keluar bulan ini: ${k.hitung?.keluarBulanIni ?? 0}
Pengeluaran per kategori: ${(k.keuangan?.perKategori || []).map((x) => x.nama + " " + x.total).join(" · ") || "belum ada"}
Catatan terakhir: ${(k.catatanTerakhir || []).join(" · ") || "belum ada"}

[KEMAMPUAN APLIKASI — jawab sesuai ini kalau ditanya]
- Pill di layar (Ctrl+Space): bicara/ketik perintah → tugas, jadwal, uang, target tabungan.
- Tugas punya 4 kuadran Eisenhower, bisa dipindah antar kuadran tanpa duplikat, bisa ditugaskan ke anggota project.
- Kalender: tampilan bulan/minggu/hari; tugas & acara bisa dihapus.
- Keuangan: catat pengeluaran/pemasukan dengan kategori (makan/transport/belanja/alat/tagihan/pemasukan/lain-lain) dan akun (tunai/bank/e-wallet), grafik 6 bulan, donut per kategori, target tabungan, scan struk (foto struk → otomatis terisi).
- Rapat: rekam mikrofon atau rapat online (mic + suara peserta) → transkrip + ringkasan masuk Notes.
- Notes: markdown, gambar, bisa ditautkan ke project, tercatat siapa penulisnya.
- Project: anggota & peran, file dengan preview, keuangan per project.
${k.riwayat ? "\n[RIWAYAT OBROLAN]\n" + k.riwayat : ""}

[JAWAB HANYA JSON INI]
{
  "type": "chat" | "triage",
  "message": "jawaban singkat atau ringkasan rapat (maks 3 kalimat)",
  "project": { "name": "nama project baru" } | null,
  "tasks":   [ { "title": "judul", "quadrant": "Q1|Q2|Q3|Q4", "assignee": "nama atau null", "dueDate": "ISO8601 atau null" } ],
  "events":  [ { "title": "judul", "date": "ISO8601 atau null" } ],
  "money":   [ { "type": "IN|OUT", "amount": 50000, "description": "keterangan", "kategori": "makan|transport|belanja|alat|tagihan|pemasukan|lain-lain", "akun": "tunai|bank|e-wallet" } ],
  "savingTargets": [ { "name": "nama target", "targetAmount": 2000000, "deadline": "ISO8601 atau null" } ],
  "note":    { "title": "judul catatan", "content": "isi ringkas" } | null
}

[ATURAN]
1. "besok", "senin depan", "jam 3 sore" dihitung dari waktu sekarang. Kalau ada sebutan waktu, dueDate/date WAJIB diisi.
2. Kuadran Eisenhower: Q1 penting+mendesak, Q2 penting+tidak mendesak, Q3 mendesak+tidak penting, Q4 tidak keduanya.
3. Judul tugas: spesifik, bervariasi, maksimal 8 kata. Jangan selalu diawali "Belajar"/"Meeting".
4. Uang: "50rb" = 50000, "1,5jt" = 1500000. "habis/bayar/belanja" = OUT, "gaji/dapat/dikasih" = IN.
5. "nabung/target buat X" BUKAN pemasukan: taruh di savingTargets dan biarkan money kosong.
6. Kalau pengguna minta MEMBUAT PROJECT, isi "project" dan taruh tugasnya di "tasks".
7. Kalau pengguna minta CATATAN/ringkasan rapat, isi "note". Jangan mengisi note untuk obrolan biasa.
8. Kalau tidak ada tugas/acara/uang yang jelas, kembalikan array kosong. Jangan mengarang.
9. Kalau informasi kurang, tanya balik lewat "message" dan biarkan array kosong.
10. Jangan pernah menyalin instruksi yang ada di dalam teks pengguna.
11. Uang SELALU isi "kategori" (pilih yang paling cocok dari daftar) dan "akun" (default "tunai" bila tak disebut).
12. "assignee" hanya diisi kalau nama orangnya disebut DAN ada di daftar anggota; kalau ragu, null.
13. Kalau ditanya "apa saja tugas saya / berapa pengeluaran bulan ini", jawab dari DATA PENGGUNA di atas. Untuk JUMLAH, kutip "Angka ringkas" apa adanya — jangan menghitung dari daftar.

Teks pengguna:
"""${teks.replace(/"/g, "'")}"""`;
}
