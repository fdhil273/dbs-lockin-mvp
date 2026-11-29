# PM-03 — Komentar Tugas, @Mention & Log Aktivitas Proyek

## Ringkasan Perubahan

Menambahkan backend kolaborasi percakapan pada tugas proyek berupa komentar tugas (`TaskComment`), deteksi `@mention` anggota proyek otomatis dengan notifikasi in-app, serta pencatatan jejak aktivitas (`ActivityLog`) di seluruh mutasi tugas dan proyek.

---

## Perubahan File & Fitur

### 1. Komentar & `@mentions` (`app/actions/project.ts`)
- **`getTaskComments(taskId)`**:
  - Memvalidasi sesi pengguna (`getSessionUserId()`), format UUID `taskId`, dan otorisasi akses proyek (`assertProjectAccess`) atau kepemilikan tugas pribadi.
  - Mengembalikan riwayat komentar terurut kronologis (`createdAt: "asc"`) beserta informasi penulis (`id`, `name`, `email`, `avatar`).
- **`addTaskComment(taskId, body)`**:
  - Memvalidasi isi komentar (non-kosong, batas maksimal 4.000 karakter) dan hak akses (`assertProjectAccess` untuk tugas proyek, pemilik untuk tugas pribadi).
  - Memindai token `@email` maupun `@nama` (nama lengkap, kata pertama, atau bagian lokal email) terhadap pemilik serta seluruh anggota proyek (`ProjectMember`), lalu menyimpan ID penerima & token ke `mentionsJson`.
  - Mengirimkan `Notification` ke tiap anggota yang disebut (kecuali penulis komentar sendiri) dengan tautan langsung ke `/dashboard/project/[projectId]`.
  - Mencatat `ActivityLog` bertipe `TASK_COMMENTED` pada proyek.

### 2. Log Aktivitas Proyek (`app/actions/project.ts` & `app/actions/task.ts`)
- **`getProjectActivity(projectId, limit = 30)`**:
  - Mengambil aktivitas terbaru proyek (maksimal 100 entri) dengan verifikasi `assertProjectAccess`.
- **`getProjectById(projectId)`**:
  - Diperluas agar turut memuat 30 `activityLogs` terbaru (beserta profil aktor), `stages`, `milestones`, `rules`, `invites` (khusus `OWNER`), serta rincian tugas (`subtasks`, `checklistItems`, `blockedBy`/`blocking`, `_count.comments`, agregasi `timeEntries`, dan penggabungan tugas multi-proyek `TaskProjectLink`).
- **Pencatatan Otomatis pada Mutasi Tugas & Proyek**:
  - Mutasi di `app/actions/task.ts` (`createTask`, `editTask`, `toggleTaskStatus`, `moveTask`, `deleteTask`, `updateTaskWorkflowState`, `createSubtask`, `addChecklistItem`, `toggleChecklistItem`, `deleteChecklistItem`, `addTaskDependency`, `removeTaskDependency`, `linkTaskToProject`, `unlinkTaskFromProject`) serta mutasi di `app/actions/project.ts` (`createProject`, `updateProjectMeta`, tahapan, milestone, anggota, undangan, portal, aturan) kini menulis entri `ActivityLog`.

---

## Hasil Verifikasi

| Perintah | Kode Keluar | Ringkasan Output |
| --- | --- | --- |
| `npx eslint --max-warnings 0 lib/project-rules.ts app/actions/task.ts app/actions/project.ts app/actions/finance.ts app/api/time-entries/route.ts app/api/projects/[id]/stream/route.ts app/api/reminders/run/route.ts app/api/invites/[token]/route.ts` | `0` | 0 galat, 0 peringatan |
| `.\node_modules\.bin\tsc.cmd --noEmit` | `0` | Lolos pemeriksaan tipe TypeScript tanpa galat |
