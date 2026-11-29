# PM-02 — Tampilan Multi-View (Kanban, Tabel, Matriks) & Panel Detail Tugas

## Ringkasan Perubahan

Mengimplementasikan antarmuka multi-tampilan manajemen proyek bergaya Dual-Axis (Kuadran Eisenhower + Status Workflow / Tahap Kustom) beserta panel detail tugas (`TaskDetailDrawer`) yang mendukung mode terang & gelap (`dark:`), dwibahasa EN/ID (`useAppPrefs`), aksesibilitas papan ketik (`Escape` & penutupan backdrop), serta perbaikan menyeluruh temuan `uiux-div` pada halaman detail proyek dan matriks tugas.

---

## Perubahan File & Fitur

### 1. Papan Kanban Dual-Axis (`components/ProjectKanbanBoard.tsx`)
- Mendukung pengelompokan berdasarkan **Status Workflow** (`TODO`, `IN_PROGRESS`, `WAITING`, `IN_REVIEW`, `DONE`) maupun **Tahap Kustom Project** (`ProjectStage[]`) saat tersedia, lengkap dengan pembuat tahap kustom cepat (`createProjectStage`).
- Drag-and-drop HTML5 antarkolom dengan pembaruan optimistik yang memanggil `updateTaskWorkflowState(taskId, newState, newStageId?)`.
- Setiap kartu menampilkan judul, lencana kuadran (`Q1`–`Q4`), chip penanggung jawab, tenggat waktu (disorot bila terlambat), progres subtugas/checklist (`selesai/total`), jumlah komentar, lencana pengulangan, dan membuka `TaskDetailDrawer` saat diklik.

### 2. Tampilan Tabel Sortir & Filter (`components/ProjectTableView.tsx`)
- Tabel multi-kolom (`Judul Tugas`, `Project` opsional, `Status`, `Kuadran`, `Penanggung Jawab`, `Milestone`, `Tenggat`, `Subtugas`, `Berulang`) dengan sortir naik/turun pada setiap kepala kolom.
- Bar filter terstruktur (`search`, `workflowState`, `quadrant`, `assignee`) dengan tombol reset.
- Dropdown inline untuk mengubah `workflowState` (`updateTaskWorkflowState`) dan `quadrant` (`moveTask`) langsung dari baris tabel, serta klik baris untuk membuka `TaskDetailDrawer`.

### 3. Panel Detail Tugas (`components/TaskDetailDrawer.tsx`)
- Slide-over drawer (`role="dialog" aria-modal="true"`, tutup via `Escape` dan klik backdrop) dengan:
  - Editor properti lengkap (`workflowState`, `quadrant`, `recurrenceRule`, `estimatedMinutes`, `milestoneId`, `stageId`, `assigneeId`, `startDate`, `dueDate`, `note`).
  - **Subtugas** (`createSubtask`, `toggleTaskStatus`) dan **Checklist** (`addChecklistItem`, `toggleChecklistItem`, `deleteChecklistItem`) dengan bilah progres.
  - **Ketergantungan Tugas** (`addTaskDependency`, `removeTaskDependency`) antar tugas seproyek lengkap dengan pesan galat deteksi siklus.
  - **Timer Fokus & Log Waktu (`PM-05`)**: Mulai/hentikan timer langsung atau catat menit manual melalui `/api/time-entries`.
  - **Komentar & `@Mention` (`PM-03`)**: Memuat `getTaskComments`, chip `@anggota` yang dapat diklik untuk menyisipkan mention cepat, dan pengiriman via `addTaskComment`.

### 4. Halaman Detail Proyek (`app/dashboard/project/[id]/page.tsx`) & Perbaikan `uiux-div`
- Menambahkan tab pengalih tampilan: **Ringkasan | Kanban | Tabel | Linimasa | Keuangan & Anggaran | Aturan & Aktivitas**.
- **Tab Keuangan & Anggaran (`PM-07`)**: Integrasi `getProjectProfitability` untuk menampilkan anggaran, tarif per jam (dapat diubah via `updateProjectMeta`), pemasukan, pengeluaran, jam kerja, biaya tenaga kerja, sisa anggaran, laba bersih, serta entri transaksi terbaru.
- **Tab Aturan & Aktivitas (`PM-03`, `PM-09`)**: Daftar `ProjectRule` (buat, aktif/nonaktifkan, hapus) berdampingan dengan linimasa `ActivityLog`.
- **Undangan & Portal Klien (`PM-08`)**: Mendukung undangan email belum terdaftar (`createProjectInvite`) beserta tautan salin `/invites/${token}`, serta tombol toggle **Portal Klien Publik** khusus pemilik (`toggleProjectSharePortal`, tautan `/share/project/${token}`).
- **Sinkronisasi Real-Time SSE (`PM-10`)**: Berlangganan `EventSource("/api/projects/" + projectId + "/stream")` dengan pembersihan otomatis saat unmount untuk memuat ulang data pada event `"update"`.
- **Perbaikan `uiux-div`**:
  - Kontras hover Dark Mode pada tombol `Up to Drive` (`dark:hover:bg-emerald-900/60`), `Tambah Catatan` (`dark:hover:bg-amber-900/40`), `Keluar dari Project` (`dark:hover:bg-red-950/50`), serta permukaan/border eksplisit `dark:` di seluruh halaman dan modal.
  - Pemisahan flag `localUploading` vs `driveUploading` dan penjagaan `handleDrop` dari unggahan serentak.
  - Pesan galat ditampilkan di dalam modal Tautkan/Buat Dokumen/Undangan (bukan tertutup backdrop).
  - Penanganan `try/catch/finally` pada pemuatan detail proyek dengan antarmuka tombol **Coba Lagi**.
  - Penutupan `Escape` + klik backdrop pada semua modal, `focus-within:opacity-100` dan `aria-label` pada tombol aksi ikon, serta dialog konfirmasi `Up to Drive` dengan pilihan `keepLocal`.

### 5. Halaman Matriks Tugas (`app/dashboard/task/page.tsx`)
- Menambahkan pengalih tampilan **Matriks Eisenhower (`Q1`–`Q4`) | Kanban (`workflowState`) | Tabel**, bar filter terstruktur (`search`, `projectId`, `workflowState`, chip `quadrant`), dan klik tugas untuk membuka `TaskDetailDrawer` sambil mempertahankan drag-and-drop 4 kuadran.

---

## Hasil Verifikasi

| Perintah | Kode Keluar | Ringkasan Output |
| --- | --- | --- |
| `npx eslint --max-warnings 0 components/ProjectKanbanBoard.tsx components/ProjectTableView.tsx components/ProjectTimelineView.tsx components/TaskDetailDrawer.tsx "app/dashboard/project/[id]/page.tsx" app/dashboard/task/page.tsx` | `0` | 0 galat, 0 peringatan |
| `.\node_modules\.bin\tsc.cmd --noEmit` | `0` | Lolos pemeriksaan tipe TypeScript tanpa galat |
