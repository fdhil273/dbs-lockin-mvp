# M-04 — Routing Rapat ke Proyek & Penugasan Anggota Otomatis

## Ringkasan Perubahan

Menambahkan dukungan `projectId` opsional pada alur pemrosesan rapat (`app/api/meeting/route.ts`) serta penyuntingan rapat (`app/api/meeting/[id]/route.ts`) agar hasil rapat, catatan, jadwal, dan tindak lanjut tugas dapat langsung dirutekan ke proyek tertentu beserta resolusi `assigneeId` anggota proyek.

---

## Rincian Implementasi

1. **Validasi Akses Proyek (`app/api/meeting/route.ts`)**:
   - Menerima `projectId` opsional baik lewat `FormData` maupun body JSON.
   - Memvalidasi format UUID menggunakan `isUuid(projectId)` (`400` jika tidak valid) dan memeriksa hak editor/pemilik melalui `assertProjectEditor(projectId)` (`403`/`404` jika ditolak atau tidak ditemukan).
2. **Injeksi Konteks Anggota ke Prompt AI**:
   - Memuat daftar pemilik dan anggota proyek (`id`, `name`, `email`) dari PostgreSQL.
   - Menyisipkan daftar kandidat penanggung jawab proyek ke prompt *single-pass*, *Map*, dan *Reduce* agar AI hanya mengisi `assigneeName` / `assigneeEmail` apabila sesuai dengan anggota proyek.
3. **Resolusi `assigneeId` & Penautan Proyek**:
   - Helper `resolveProjectAssignee` mencocokkan `assigneeEmail` terlebih dahulu (case-insensitive), lalu nama lengkap atau kecocokan parsial nama/prefix email anggota proyek.
   - Setiap `Task`, `EVENT`, `Note`, dan `Meeting` yang dibuat otomatis ditautkan ke `projectId`, serta `Task` menyimpan `assigneeId` (atau catatan penanggung jawab jika belum cocok).
   - Memanggil `invalidateTaskCachesForUsers` untuk seluruh anggota proyek agar dashboard/pill anggota langsung sinkron.
4. **Pembaruan Tautan Proyek di `PATCH /api/meeting/[id]`**:
   - Mendukung pemindahan atau pelepasan `projectId` dengan pemeriksaan `assertProjectEditor` dan sinkronisasi ke `Meeting`, JSON lokal, serta `Note` tertaut.

---

## Hasil Verifikasi

| Pemeriksaan | Hasil |
| --- | --- |
| `npx eslint --max-warnings 0 lib/stt.ts lib/meeting-store.ts app/api/stt/route.ts app/api/meeting/route.ts "app/api/meeting/[id]/route.ts" app/api/meeting/live-qa/route.ts` | Exit `0` (0 galat, 0 peringatan) |
| `.\node_modules\.bin\tsc.cmd --noEmit` | Exit `0` |
| `npm run check:secrets` | Exit `0` |
