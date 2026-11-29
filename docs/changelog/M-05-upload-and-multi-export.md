# M-05 — Unggah Audio/Video Seret-dan-Lepas & Ekspor Notulen Multi-Format

## Ringkasan Perubahan

Menghadirkan alur unggah rekaman rapat audio/video secara langsung (*drag-and-drop* maupun pemilih berkas) di ruang kerja AI Agent (`app/dashboard/ai-agent/page.tsx`) serta menu ekspor multi-format terpadu di pemutar notulen (`components/NotulenPlayer.tsx`), mencakup Markdown, subtitle SRT/VTT, cetak PDF, dan ekspor 1-klik ke Google Docs.

---

## Rincian Implementasi

1. **Unggah Rekaman Audio/Video (`app/dashboard/ai-agent/page.tsx`)**:
   - Menambahkan zona *drag-and-drop* di halaman selamat datang, modal unggah audio/video yang dapat dibuka dari menu akses cepat (`+`), serta deteksi otomatis berkas audio/video saat dilepas ke area utama ruang kerja.
   - Mendukung format `.mp3`, `.wav`, `.m4a`, `.mp4`, `.webm`, dan `.ogg` (batas maksimal `100 MB` sesuai `/api/meeting`).
   - Mengirim `FormData` langsung ke `POST /api/meeting` lengkap dengan pilihan **Target Proyek (`projectId`)** (`M-04`) dan **Gaya Ringkasan MoM (`momStyle`: `formal | executive | standup | lecture | brief`)** (`M-08`).
   - Menampilkan indikator progres unggah & transkripsi/ringkasan, pesan galat yang jelas bila gagal, kartu ringkasan hasil, serta tautan langsung menuju notulen tersimpan (`/dashboard/notes?meetingId=...`).
   - Modal unggah mendukung penutupan via tombol `Escape` maupun klik pada latar (*backdrop*) dan aksesibilitas penuh (`role="dialog"`, `aria-modal="true"`, `aria-label`).

2. **Menu Ekspor Multi-Format & Berbagi Publik (`components/NotulenPlayer.tsx`)**:
   - Menambahkan tombol dropdown **Ekspor** dengan penutupan otomatis saat klik di luar menu atau menekan `Escape`, menawarkan:
     - **Unduh Markdown (`.md`)** melalui `GET /api/meeting/[id]?export=md`
     - **Unduh Subtitle SRT (`.srt`)** melalui `GET /api/meeting/[id]?export=srt`
     - **Unduh WebVTT (`.vtt`)** melalui `GET /api/meeting/[id]?export=vtt`
     - **Cetak / Simpan PDF** melalui `window.print()`
     - **1-Klik Ekspor ke Google Docs** melalui `POST /api/meeting/[id]` (`{ action: "export_gdocs" }`) dengan status memuat (*loading*), spanduk galat jika Google Workspace belum terhubung, serta tautan langsung untuk membuka Google Doc yang baru dibuat.
   - Menambahkan dukungan **Berbagi Halaman Publik Notulen (`M-11`)** via `PATCH /api/meeting/[id]` (`shareEnabled`) lengkap dengan tombol salin tautan `${origin}/share/meeting/${shareToken}`.
   - Menambahkan dukungan penamaan ulang pembicara (`M-03`), mode sunting ringkasan & transkrip inline (`M-03`), serta visualisasi **Porsi Bicara Pembicara (`M-08`)** dalam tema Terang & Gelap (`dark:`) dan dwibahasa ID/EN (`useAppPrefs()`).

---

## Hasil Verifikasi

| Pemeriksaan | Hasil |
| --- | --- |
| `npx eslint --max-warnings 0 components/NotulenPlayer.tsx app/dashboard/ai-agent/page.tsx` | Exit `0` (0 galat, 0 peringatan) |
| `.\node_modules\.bin\tsc.cmd --noEmit` | Exit `0` |
