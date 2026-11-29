# Indeks Utama Catatan Perubahan (Changelog) LockIn

Dokumen ini merupakan indeks lengkap seluruh catatan perubahan (*changelog*) fitur, arsitektur, dan pengerasan keamanan yang telah diimplementasikan pada **LockIn** (`E:\WAICY_LockIn`).

Total catatan perubahan terdaftar: **24 dokumen**.

---

## 1. Meeting AI & Notulen (`M-01` – `M-12`)

| Kode | Berkas | Ringkasan Perubahan |
| --- | --- | --- |
| **M-01** | [`M-01-map-reduce-summary.md`](./M-01-map-reduce-summary.md) | Menghapus pemotongan 12.000 karakter di `app/api/meeting/route.ts` dan menggantinya dengan alur ringkasan **Map-Reduce** otomatis untuk transkrip rapat panjang (30+ menit). |
| **M-02** | [`M-02-realtime-stt.md`](./M-02-realtime-stt.md) | Konfigurasi streaming WebSocket Deepgram aman via *ephemeral token grant* (`GET /api/stt?mode=ws-config`) dan optimasi potongan transkrip cepat (*interim chunks*) di `POST /api/stt`. |
| **M-03** | [`M-03-speaker-rename-edit.md`](./M-03-speaker-rename-edit.md) | CRUD penuh notulen tunggal (`app/api/meeting/[id]/route.ts`), penamaan ulang pembicara (*speaker labels*), penyuntingan transkrip/ringkasan, sorotan momen + tangkapan layar slide, berbagi publik, dan ekspor multi-format. |
| **M-04** | [`M-04-meeting-project-routing.md`](./M-04-meeting-project-routing.md) | Routing rapat ke proyek tertentu (`projectId`) dengan validasi `assertProjectEditor`, injeksi anggota proyek ke prompt AI, dan resolusi penugasan otomatis (`assigneeId`). |
| **M-05** | [`M-05-upload-and-multi-export.md`](./M-05-upload-and-multi-export.md) | Unggah berkas audio/video rapat secara *drag-and-drop* di ruang kerja AI Agent serta menu ekspor multi-format terpadu (Markdown, SRT, VTT, PDF, dan Google Docs 1-klik) pada `NotulenPlayer`. |
| **M-06** | [`M-06-live-bookmarks-screenshots.md`](./M-06-live-bookmarks-screenshots.md) | Penanda momen langsung (*Live Bookmarks*) selama perekaman rapat, penambahan sorotan pada cap waktu pemutaran, serta pratinjau *lightbox* tangkapan layar slide di `NotulenPlayer`. |
| **M-07** | [`M-07-in-meeting-live-qa.md`](./M-07-in-meeting-live-qa.md) | Laci **Tanya AI Tengah Rapat** (*In-Meeting Live Q&A / Meeting Cheat Mode*) via `POST /api/meeting/live-qa` beserta percepatan streaming transkrip langsung (`M-02`). |
| **M-08** | [`M-08-mom-styles-occupancy.md`](./M-08-mom-styles-occupancy.md) | Pilihan gaya *Minutes of Meeting* (`formal`, `executive`, `standup`, `lecture`, `brief`) serta kalkulasi porsi bicara pembicara (*Speaker Occupancy*) secara deterministik. |
| **M-09** | [`M-09-meeting-db-storage.md`](./M-09-meeting-db-storage.md) | Sinkronisasi persisten seluruh notulen rapat dan metadatanya ke tabel PostgreSQL `Meeting` sambil mempertahankan kompatibilitas penyimpanan JSON dan berkas audio lokal. |
| **M-10** | [`M-10-local-whisper-stt.md`](./M-10-local-whisper-stt.md) | Dukungan **BYO Local Whisper STT** (`sttProvider === "lokal"`) dengan validasi SSRF (`fetchAiAman`), pemetaan `verbose_json`, *fallback* otomatis ke Deepgram/Gemini, dan pencatatan `STT_SECONDS`. |
| **M-11** | [`M-11-cross-meeting-rag-share.md`](./M-11-cross-meeting-rag-share.md) | Pencarian konteks lintas rapat (*Cross-Meeting RAG*) pada orkestrasi prompt AI, halaman berbagi publik notulen (`/share/meeting/[token]`), serta portal klien proyek (`/share/project/[token]`). |
| **M-12** | [`M-12-mcp-webhooks.md`](./M-12-mcp-webhooks.md) | Server **MCP** Streamable HTTP JSON-RPC 2.0 (`/api/mcp`), pengirim webhook keluar bertanda tangan HMAC-SHA256 anti-SSRF (`lib/webhooks.ts`), dan manajemen API token/webhook (`/api/webhooks`). |

---

## 2. Manajemen Proyek & Produktivitas (`PM-01` – `PM-10`)

| Kode | Berkas | Ringkasan Perubahan |
| --- | --- | --- |
| **PM-01** | [`PM-01-dual-axis-schema.md`](./PM-01-dual-axis-schema.md) | Perluasan skema Prisma Dual-Axis (`workflowState` + `quadrant`), tabel `Meeting`, `TimeEntry`, `TaskComment`, `ProjectRule`, `ActivityLog`, `Webhook`, `ApiToken`, dan `UsageLedger` yang 100% *backward-compatible*. |
| **PM-02** | [`PM-02-multi-view-kanban-table.md`](./PM-02-multi-view-kanban-table.md) | Antarmuka multi-tampilan proyek (Papan Kanban Dual-Axis, Tabel sortir/filter, `TaskDetailDrawer` dengan subtugas, checklist, dependensi, komentar, timer) serta perbaikan UI/UX dark mode & modal. |
| **PM-03** | [`PM-03-comments-mentions-activity.md`](./PM-03-comments-mentions-activity.md) | Backend kolaborasi komentar tugas (`TaskComment`), deteksi `@mention` anggota proyek dengan notifikasi *in-app*, serta pencatatan jejak aktivitas proyek (`ActivityLog`). |
| **PM-04** | [`PM-04-unified-gcal-oauth.md`](./PM-04-unified-gcal-oauth.md) | Penyatuan Google Calendar OAuth 2-arah pada web & desktop, ekspor Markdown ke Google Docs (`drive.file`), dan perbaikan keamanan OAuth, AES-256-GCM, header cache token, serta batas baca feed `.ics`. |
| **PM-05** | [`PM-05-time-blocking-focus-timer.md`](./PM-05-time-blocking-focus-timer.md) | Grid waktu kalender *drag-and-drop* (*Time-Blocking*), Focus Timer live di web, serta panel pengaturan STT Lokal, MCP, Webhooks, buku besar pemakaian, dan Google Calendar 2-arah. |
| **PM-06** | [`PM-06-timeline-gantt-milestones.md`](./PM-06-timeline-gantt-milestones.md) | Tampilan Linimasa / Gantt horizontal (`ProjectTimelineView`) dengan garis Hari Ini, manajemen penanda Milestone (`ProjectMilestone`), dan lencana ketergantungan tugas (`blockedBy`/`blocking`). |
| **PM-07** | [`PM-07-project-budget-profitability.md`](./PM-07-project-budget-profitability.md) | API pencatatan waktu kerja (`/api/time-entries`) dengan timer aktif maupun manual serta kalkulasi anggaran, biaya tenaga kerja, dan profitabilitas proyek. |
| **PM-08** | [`PM-08-invites-portal-reminders.md`](./PM-08-invites-portal-reminders.md) | Sistem undangan proyek berbasis token kriptografis (`/api/invites/[token]`), portal publik proyek, dan endpoint eksekusi pengingat jatuh tempo otomatis (`/api/reminders/run`). |
| **PM-09** | [`PM-09-lockin-rules-recurrence.md`](./PM-09-lockin-rules-recurrence.md) | Mesin otomasi `ProjectRule` anti-*infinite loop*, dukungan Dual-Axis, subtugas, *checklist*, ketergantungan antar tugas, *multi-homing* lintas proyek, dan tugas berulang (`DAILY`/`WEEKLY`/`MONTHLY`). |
| **PM-10** | [`PM-10-realtime-sse-search.md`](./PM-10-realtime-sse-search.md) | Endpoint terpadu proyek (`/api/projects/[id]/stream`) untuk pembaruan *real-time* berbasis Server-Sent Events (SSE) dan pencarian/penyaringan tugas proyek terfilter. |

---

## 3. Buku Besar Pemakaian & Desktop Dynamic Island v2

| Kode | Berkas | Ringkasan Perubahan |
| --- | --- | --- |
| **USAGE-LEDGER** | [`USAGE-LEDGER.md`](./USAGE-LEDGER.md) | Modul `lib/usage-ledger.ts` dan tabel `UsageLedger` untuk pencatatan transparan pemakaian AI, STT, dan ekspor (termasuk penandaan `isLocalExempt` bagi penyedia lokal). |
| **ISLAND-V2** | [`ISLAND-V2-meeting-focus-hardening.md`](./ISLAND-V2-meeting-focus-hardening.md) | Dynamic Island v2 (Project/MoM Style selector, Tandai Momen, Tangkap Slide `1280x720`, Tanya AI Live Q&A, Focus Timer sync `/api/time-entries`), pengerasan keamanan origin Electron (`isSameAppOrigin` & `isExactPillUrl`), penghapusan batas 12k + Local Whisper SSRF-safe di `local-store.js`, serta perbaikan `uiux-div` (`isIslandBusy`, `I18N.id.navMusik`, lokalisasi `ovGcal`). |
