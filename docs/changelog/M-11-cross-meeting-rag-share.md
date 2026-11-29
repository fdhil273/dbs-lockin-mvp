# M-11 & PM-08 — Cross-Meeting RAG Search, Halaman Publik Rapat & Portal Proyek Klien

## Ringkasan Perubahan

Menambahkan pencarian konteks lintas rapat (*Cross-Meeting RAG*) pada orkestrasi prompt AI, halaman web publik baca-saja untuk notulen rapat yang dibagikan (`/share/meeting/[token]`), serta portal klien/tamu baca-saja untuk proyek yang dibagikan (`/share/project/[token]`).

---

## Rincian Implementasi

### 1. Pencarian Konteks Lintas Rapat & Catatan (`lib/ai-prompt.ts`)
- Menambahkan tipe `KonteksMeetingSnippet`, `LoadAiUserContextOpts`, dan field opsional `rapatRelevan` pada `Konteks`.
- Menambahkan fungsi ter-ekspor `searchRelevantMeetingContext(userId, queryHint?, opts?)` yang melakukan tokenisasi kata kunci (dengan penyaringan *stopword* bilingual ID/EN, pembersihan marker `<!-- lockin-meeting:... -->`, dan penghapusan data URL gambar) serta mencari di seluruh catatan `Meeting` dan `Note` yang dapat diakses pengguna (`userId` pemilik atau anggota/pemilik proyek terkait).
- Memberikan skor relevansi berbobot (`title` > `summaryMarkdown` / `aiSummary` > `transcriptText` / `content`, ditambah bonus cakupan multi-token dan kesegaran waktu), melakukan deduplikasi antara `Meeting` dan `Note` yang tertaut, mengekstrak cuplikan konteks di sekitar kecocokan kata kunci, dan membatasi anggaran token (maksimal 5 entri dan total ≤ 1.800 karakter).
- Memperbarui `loadAiUserContext` dengan parameter kedua yang **100% kompatibel mundur** (`optsOrQueryHint?: LoadAiUserContextOpts | string`, `queryHintArg?: string`) sehingga seluruh pemanggil lama (`app/api/triage/route.ts` dan `app/api/quick-add/route.ts`) tetap berjalan normal tanpa perubahan.
- Menyuntikkan bagian `Relevant historical meetings & notes` ke dalam `bangunPrompt` dengan sanitasi pemisah kutipan (`"""` → `'''`).

### 2. Halaman Web Publik Notulen Rapat (`app/share/meeting/[token]/page.tsx`)
- Server Component dinamis (`force-dynamic`) yang membaca `prisma.meeting.findFirst({ where: { shareToken: token, shareEnabled: true } })` dan memanggil `notFound()` apabila token tidak valid, tidak ditemukan, atau tautan berbagi dimatikan.
- Menampilkan judul rapat, tanggal/jam (`Asia/Jakarta`), durasi, badge gaya MoM (`formal`, `executive`, `standup`, `lecture`, `brief`), nama proyek terkait, serta tombol **Print / Save PDF** berbasis klien (`window.print()` via `next/script` tanpa `dangerouslySetInnerHTML`).
- Menampilkan bilah persentase **Speaker Occupancy** (diurai aman dari `occupancyJson` + `speakerLabelsJson`, dengan fallback hitung otomatis `computeSpeakerOccupancy` bila kosong).
- Merender ringkasan `summaryMarkdown` secara aman ke elemen React murni (heading, paragraf, daftar berbutir/bernomor, kutipan, kode, garis pemisah) tanpa `dangerouslySetInnerHTML`.
- Menampilkan daftar **Highlights & Key Moments** berstempel waktu serta transkrip lengkap berstempel waktu dengan badge nama pembicara yang telah diganti (*speaker labels*).
- Mendukung tema Terang & Gelap serta tata letak ramah cetak (*print CSS*) tanpa mengekspos data privat pengguna.

### 3. Portal Proyek Klien/Tamu Publik (`app/share/project/[token]/page.tsx`)
- Server Component dinamis (`force-dynamic`) yang membaca `prisma.project.findFirst({ where: { shareToken: token, shareEnabled: true } })` dengan proyeksi ketat hanya pada field non-sensitif (`name`, `description`, `status`, `color`, `owner.name`, `milestones`, `stages`, dan `tasks` terbatas pada `id`, `title`, `workflowState`, `status`, `quadrant`, `dueDate`, `endDate`, `milestoneId`, `stageId`, serta `assignee.name`), dan memanggil `notFound()` bila tidak ditemukan atau nonaktif.
- Menampilkan status proyek, bilah progres keseluruhan (`DONE / total`), ringkasan tahapan (*stages*), daftar pencapaian (*milestones*) beserta progresnya, dan daftar tugas responsif (tabel desktop & kartu mobile).
- Tidak mengekspos alamat email anggota, catatan keuangan (`Finance`, `budgetAmount`, `hourlyRate`), maupun berkas lampiran privat proyek.

---

## Hasil Verifikasi

- `npx eslint --max-warnings 0 lib/ai-prompt.ts "app/share/meeting/[token]/page.tsx" "app/share/project/[token]/page.tsx"` → keluar `0` (0 galat, 0 peringatan).
- `.\node_modules\.bin\tsc.cmd --noEmit` → keluar `0` (lolos pengecekan tipe TypeScript penuh).
- Uji unit terisolasi terhadap `searchRelevantMeetingContext`, `loadAiUserContext`, dan `bangunPrompt` → lolos.
