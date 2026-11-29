# M-09 — Penyimpanan Persisten Rapat ke PostgreSQL & Kompatibilitas Audio

## Ringkasan Perubahan

Memperluas `lib/meeting-store.ts`, `app/api/meeting/route.ts`, dan `app/api/meeting/[id]/route.ts` agar setiap notulen rapat beserta seluruh metadata (pembicara, sorotan, porsi bicara, gaya MoM, proyek terkait, dan status berbagi) tersinkronisasi secara persisten ke tabel PostgreSQL `Meeting` sekaligus tetap mempertahankan penyimpanan JSON dan audio lokal.

---

## Rincian Implementasi

1. **Perluasan Tipe `NotulenRecord` (`lib/meeting-store.ts`)**:
   - Menambahkan field opsional yang kompatibel mundur: `speakerLabels`, `highlights`, `occupancy`, `momStyle`, `projectId`, `noteId`, `language`, `shareToken`, dan `shareEnabled`, beserta validator/parser aman di `parseNotulenRecord`.
   - Mengekspor `toPublicNotulenRecord` untuk membersihkan `ownerId` sebelum dikirim ke klien API.
2. **Sinkronisasi Upsert PostgreSQL (`syncMeetingToDb` & `saveNotulenRecord`)**:
   - `syncMeetingToDb` melakukan `prisma.meeting.upsert` untuk menyimpan `summaryMarkdown`, `momStyle`, `transcriptText`, `segmentsJson`, `speakerLabelsJson`, `highlightsJson`, `occupancyJson`, `audioPath` (`/api/file/meetings/...`, kompatibel dengan URL cloud di masa mendatang), `audioMime`, `durationSec`, `language`, `sourceTitle`, `shareToken`, dan `shareEnabled`.
   - `saveNotulenRecord` tetap menulis berkas `<id>.json` secara atomik (`writeFile` → `rename`) dan memanggil `syncMeetingToDb` ketika `ownerId` tersedia.
3. **Pembacaan Fallback dari DB (`getNotulenRecordFromDb` & `getNotulenRecord`)**:
   - Jika berkas JSON lokal tidak tersedia di disk, `getNotulenRecord` otomatis membaca dan memetakan baris `Meeting` dari PostgreSQL sehingga riwayat notulen tetap dapat dibuka lintas lingkungan.
4. **Daftar & Penghapusan Terpadu (`GET /api/meeting`, `DELETE /api/meeting/[id]`, dan `app/api/meeting/live-qa/route.ts`)**:
   - Menambahkan `GET /api/meeting` untuk mengambil daftar rapat milik pengguna atau per proyek dari tabel `Meeting`.
   - `DELETE /api/meeting/[id]` menghapus baris `Meeting` di database sekaligus berkas lokal (`.json`, audio, dan gambar sorotan) melalui `deleteLocalMeetingFiles`.
   - Menambahkan endpoint `POST /api/meeting/live-qa` (`M-07`) yang membaca riwayat `Meeting` & `Note` terbaru sebagai konteks tanya jawab langsung saat rapat berlangsung serta mencatat `LIVE_QA` ke `UsageLedger`, dan memicu `dispatchWebhookEvent(..., "meeting.completed", ...)` secara non-blocking pada `POST /api/meeting`.

---

## Hasil Verifikasi

| Pemeriksaan | Hasil |
| --- | --- |
| `npx eslint --max-warnings 0 lib/stt.ts lib/meeting-store.ts app/api/stt/route.ts app/api/meeting/route.ts "app/api/meeting/[id]/route.ts" app/api/meeting/live-qa/route.ts` | Exit `0` (0 galat, 0 peringatan) |
| `.\node_modules\.bin\tsc.cmd --noEmit` | Exit `0` |
| `npm run check:secrets` | Exit `0` |
