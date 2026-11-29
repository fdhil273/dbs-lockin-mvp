# PM-09 — Mesin Aturan Otomasi LockIn, Dual-Axis, Subtugas & Tugas Berulang

## Ringkasan Perubahan

Membangun mesin otomasi `ProjectRule` yang aman dari *infinite loop*, memperluas server action tugas agar mendukung alur Dual-Axis (`workflowState` + `quadrant`), subtugas, checklist, ketergantungan antar tugas, multi-homing lintas proyek, serta penjadwalan ulang otomatis untuk tugas berulang (`DAILY`, `WEEKLY`, `MONTHLY`).

---

## Perubahan File & Fitur

### 1. Mesin Aturan Proyek (`lib/project-rules.ts`)
- Mengekspor `evaluateProjectRules({ projectId, userId, trigger, taskId, quadrant, workflowState })`.
- Memuat seluruh `ProjectRule` aktif (`enabled: true`) pada `projectId` yang sesuai dengan `triggerType` dan kondisi opsional di `configJson`.
- Mendukung empat aksi otomasi:
  - `SET_QUADRANT_Q1`: memindahkan kuadran tugas ke `Q1` bila belum `Q1`.
  - `MOVE_TO_REVIEW`: memindahkan tugas ke `workflowState: "IN_REVIEW"` dan menjaga `status: "TODO"`.
  - `NOTIFY_OWNER`: mengirim `Notification` ke pemilik proyek via `@/lib/notify`.
  - `COMPLETE_PARENT`: memeriksa seluruh subtugas saudara (`subtasks`); jika semua telah `DONE`, otomatis memindahkan tugas induk ke `DONE` atau `IN_REVIEW` (sesuai `configJson.targetState`) dan mengevaluasi aturan turunan secara aman.
- **Perlindungan Loop Tak Terbatas**: membatasi kedalaman rekursi (`MAX_RULE_DEPTH = 3`), melacak kombinasi `${rule.id}:${taskId}` via `Set` `visited`, serta melewati pembaruan jika target sudah berada pada state tujuan.

### 2. Aksi Tugas Dual-Axis & Recurrence (`app/actions/task.ts`)
- Mempertahankan seluruh tanda tangan fungsi lama (`getProjects`, `getTasks`, `createTask`, `editTask`, `moveTask`, `toggleTaskStatus`, `deleteTask`, `getProjectMembers`) agar pemanggil eksisting seperti `app/dashboard/jadwal/page.tsx` dan `app/dashboard/task/page.tsx` tetap berjalan tanpa perubahan.
- Memperluas `createTask` dan `editTask` dengan payload opsional ke-9/ke-10 (`workflowState`, `stageId`, `milestoneId`, `parentId`, `startDate`, `recurrenceRule`, `estimatedMinutes`, `customFieldsJson`) dengan validasi kepemilikan tahap/milestone/induk dalam proyek dan sinkronisasi penuh `status` (`DONE` <-> `TODO`).
- **Tugas Berulang Otomatis**: saat tugas beralih menjadi `"DONE"` (lewat `toggleTaskStatus`, `updateTaskWorkflowState`, maupun `editTask`), jika `recurrenceRule` bernilai `DAILY`, `WEEKLY`, atau `MONTHLY`, tugas berikutnya dibuat otomatis dengan tanggal tergeser `+1 hari` / `+7 hari` / `+1 bulan`.
- **Aksi Baru** (terlindung `getSessionUserId()`, `isUuid()`, dan `assertProjectEditor`):
  - `updateTaskWorkflowState(taskId, workflowState, stageId?)`
  - `createSubtask(parentId, title, assigneeId?)`
  - `addChecklistItem(taskId, title)`, `toggleChecklistItem(itemId)`, `deleteChecklistItem(itemId)`
  - `addTaskDependency(blockingTaskId, blockedTaskId)` (dilengkapi deteksi siklus graf BFS agar tidak terjadi ketergantungan melingkar) dan `removeTaskDependency(id)`
  - `linkTaskToProject(taskId, projectId)` dan `unlinkTaskFromProject(taskId, projectId)` untuk *multi-homing* tugas lintas proyek.

### 3. CRUD Stages, Milestones & Rules (`app/actions/project.ts`)
- Menambahkan aksi CRUD terotorisasi untuk tahapan papan kustom (`createProjectStage`, `updateProjectStage`, `deleteProjectStage`), tonggak pencapaian (`createProjectMilestone`, `updateProjectMilestone`, `deleteProjectMilestone`), dan aturan otomasi (`createProjectRule`, `toggleProjectRule`, `deleteProjectRule`).

---

## Hasil Verifikasi

| Perintah | Kode Keluar | Ringkasan Output |
| --- | --- | --- |
| `npx eslint --max-warnings 0 lib/project-rules.ts app/actions/task.ts app/actions/project.ts app/actions/finance.ts app/api/time-entries/route.ts app/api/projects/[id]/stream/route.ts app/api/reminders/run/route.ts app/api/invites/[token]/route.ts` | `0` | 0 galat, 0 peringatan |
| `.\node_modules\.bin\tsc.cmd --noEmit` | `0` | Lolos pemeriksaan tipe TypeScript tanpa galat |
