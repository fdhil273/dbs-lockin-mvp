# PM-06 — Tampilan Linimasa (Timeline / Gantt) & Milestone Proyek

## Ringkasan Perubahan

Menambahkan tampilan Linimasa / Gantt horizontal (`ProjectTimelineView`) beserta manajemen penanda Milestone (`ProjectMilestone`) dan visualisasi ketergantungan tugas pada halaman detail proyek (`app/dashboard/project/[id]/page.tsx`) dengan dukungan penuh mode terang & gelap (`dark:`) serta dwibahasa EN/ID (`useAppPrefs`).

---

## Perubahan File & Fitur

### 1. Komponen Linimasa & Gantt (`components/ProjectTimelineView.tsx`)
- **Pemetaan Rentang Tanggal Otomatis**:
  - Memetakan setiap tugas terjadwal melintasi sumbu tanggal menggunakan `startDate`, `dueDate`, dan `endDate`, lengkap dengan garis vertikal penanda **Hari Ini** serta warna batang berbasis kuadran (`Q1`–`Q4`) atau status selesai (`DONE`).
  - Menyediakan bagian **Tugas Tanpa Tanggal** agar tugas yang belum dijadwalkan tetap terlihat dan dapat diklik untuk mengatur tanggal pada `TaskDetailDrawer`.
- **Penanda Milestone (`ProjectMilestone`)**:
  - Menampilkan track penanda Milestone berbentuk belah ketupat pada bagian atas linimasa sesuai `dueDate`, beserta chip ringkasan Milestone dengan aksi tandai selesai/buka (`updateProjectMilestone`) dan hapus (`deleteProjectMilestone`) bagi editor/pemilik.
  - Menyediakan tombol cepat **Tambah Milestone** dengan modal pembuatan (`createProjectMilestone`) yang mendukung penutupan tombol `Escape` dan klik backdrop.
- **Lencana Ketergantungan (`blockedBy` / `blocking`)**:
  - Menampilkan indikator jumlah pemblokir dan tugas yang diblokir di tiap baris tugas pada Gantt, serta membuka `TaskDetailDrawer` saat baris atau batang diklik untuk meninjau maupun mengubah relasi ketergantungan.

### 2. Integrasi Tab Linimasa (`app/dashboard/project/[id]/page.tsx`)
- Menambahkan tab **Linimasa (Timeline)** pada bilah pengalih tampilan proyek, meneruskan data `tasks`, `milestones`, dan callback pembaruan agar setiap perubahan milestone atau jadwal tugas langsung tersinkronisasi di semua tampilan.

---

## Hasil Verifikasi

| Perintah | Kode Keluar | Ringkasan Output |
| --- | --- | --- |
| `npx eslint --max-warnings 0 components/ProjectKanbanBoard.tsx components/ProjectTableView.tsx components/ProjectTimelineView.tsx components/TaskDetailDrawer.tsx "app/dashboard/project/[id]/page.tsx" app/dashboard/task/page.tsx` | `0` | 0 galat, 0 peringatan |
| `.\node_modules\.bin\tsc.cmd --noEmit` | `0` | Lolos pemeriksaan tipe TypeScript tanpa galat |
