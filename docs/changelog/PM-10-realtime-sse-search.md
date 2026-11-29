# PM-10 — Stream Real-Time SSE & Pencarian Proyek Terfilter

## Ringkasan Perubahan

Menambahkan route handler proyek terpadu di `app/api/projects/[id]/stream/route.ts` yang melayani baik pembaruan *real-time* berbasis Server-Sent Events (SSE) maupun pencarian/penyaringan tugas proyek (termasuk tugas *multi-homing* dari `TaskProjectLink`).

---

## Perubahan File & Fitur

### 1. Endpoint Stream & Search Proyek (`app/api/projects/[id]/stream/route.ts`)
- **Keamanan & Otorisasi**:
  - Memeriksa autentikasi pengguna (`401` jika belum login), validasi UUID `id` (`400`), dan keanggotaan proyek melalui `assertProjectAccess(id)` (`403` / `404`).
- **Mode Pencarian (`?mode=search`)**:
  - Mendukung parameter query `q` (pencarian *case-insensitive* pada `title` dan `note`, dibatasi 120 karakter), `state` (`TODO | IN_PROGRESS | WAITING | IN_REVIEW | DONE`), `quadrant` (`Q1 | Q2 | Q3 | Q4`), `stageId`, serta `assigneeId`.
  - Mengembalikan tugas utama proyek (`projectId`) maupun tugas tertaut (`extraProjects` via `TaskProjectLink`) lengkap dengan relasi `assignee`, `stage`, `milestone`, `subtasks`, dan `_count` komentar/checklist dengan header `Cache-Control: no-store`.
- **Mode Real-Time SSE (Default GET / `Accept: text/event-stream`)**:
  - Mengirim event awal `ready` berisi `projectId` dan `serverTime`.
  - Melakukan polling delta ringan setiap 5 detik untuk `ActivityLog` baru dan perubahan `Task` sejak pengecekan terakhir, lalu memancarkan event `update` jika ada perubahan dan event `heartbeat` berkala.
  - Menghentikan interval secara bersih ketika `request.signal` mengalami `abort` atau `ReadableStream.cancel()` dipanggil, serta membatasi jendela koneksi maksimal 120 detik dengan mengirim event `reconnect` agar `EventSource` klien tersambung ulang dengan mulus.

### 2. Dukungan Pencarian & Multi-Homing pada Server Actions (`app/actions/task.ts` & `app/actions/project.ts`)
- Memastikan `getTasks()` dan `getProjectById()` menyertakan tugas yang tertaut via `TaskProjectLink` tanpa duplikasi agar hasil pencarian dan tampilan proyek selalu sinkron dengan mode SSE/search.

---

## Hasil Verifikasi

| Perintah | Kode Keluar | Ringkasan Output |
| --- | --- | --- |
| `npx eslint --max-warnings 0 lib/project-rules.ts app/actions/task.ts app/actions/project.ts app/actions/finance.ts app/api/time-entries/route.ts app/api/projects/[id]/stream/route.ts app/api/reminders/run/route.ts app/api/invites/[token]/route.ts` | `0` | 0 galat, 0 peringatan |
| `.\node_modules\.bin\tsc.cmd --noEmit` | `0` | Lolos pemeriksaan tipe TypeScript tanpa galat |
