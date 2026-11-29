# PM-01 — Skema Dual-Axis Manajemen Proyek, Rapat Persisten & Integrasi

## Ringkasan Perubahan

Memperluas `prisma/schema.prisma` secara **100% kompatibel mundur (backward-compatible)** agar seluruh baris produksi yang sudah ada di Supabase PostgreSQL tetap aman tanpa kehilangan data. Seluruh kolom baru pada tabel eksisting (`User`, `Project`, `Task`) bersifat opsional (`?`) atau memiliki nilai `@default(...)`, serta kolom `Task.status` tetap dipertahankan.

---

## Perubahan pada Model Eksisting

### 1. `User`
- **Kolom baru**:
  - `sttProvider String @default("deepgram")` (`"deepgram" | "gemini" | "lokal"`)
  - `sttBaseUrl String?` (endpoint server Whisper lokal BYO, mis. `http://127.0.0.1:8081`)
  - `sttModel String? @default("whisper-1")`
- **Relasi baru**:
  - `meetings Meeting[]`
  - `taskComments TaskComment[]`
  - `activityLogs ActivityLog[]`
  - `timeEntries TimeEntry[]`
  - `usageLedgers UsageLedger[]`
  - `webhooks WebhookEndpoint[]`
  - `apiTokens ApiToken[]`
  - `invitesSent ProjectInvite[] @relation("ProjectInviter")`

### 2. `Project`
- **Kolom baru**:
  - `description String?`
  - `status String @default("ACTIVE")` (`ACTIVE | ON_HOLD | COMPLETED | ARCHIVED`)
  - `color String @default("#2563EB")`
  - `archivedAt DateTime?`
  - `budgetAmount Int @default(0)`
  - `hourlyRate Int @default(0)`
  - `shareToken String? @unique`
  - `shareEnabled Boolean @default(false)`
- **Relasi baru**:
  - `stages ProjectStage[]`
  - `milestones ProjectMilestone[]`
  - `meetings Meeting[]`
  - `activityLogs ActivityLog[]`
  - `invites ProjectInvite[]`
  - `rules ProjectRule[]`
  - `linkedTasks TaskProjectLink[]`
  - `timeEntries TimeEntry[]`

### 3. `Task`
- **Kolom eksisting dipertahankan**: `status String @default("TODO")` tidak diubah.
- **Kolom & relasi baru**:
  - `workflowState String @default("TODO")` (`TODO | IN_PROGRESS | WAITING | IN_REVIEW | DONE`)
  - `stageId String?` + relasi `stage ProjectStage?` (`onDelete: SetNull`)
  - `milestoneId String?` + relasi `milestone ProjectMilestone?` (`onDelete: SetNull`)
  - `parentId String?` + relasi rekursif `parent Task?` / `subtasks Task[]` (`"TaskSubtasks"`, `onDelete: Cascade`)
  - `startDate DateTime?`
  - `recurrenceRule String?` (`NONE | DAILY | WEEKLY | MONTHLY`)
  - `estimatedMinutes Int @default(0)`
  - `position Int @default(0)`
  - `customFieldsJson String?`
  - Relasi tambahan: `checklistItems TaskChecklistItem[]`, `comments TaskComment[]`, `blockedBy TaskDependency[] @relation("BlockedTask")`, `blocking TaskDependency[] @relation("BlockingTask")`, `timeEntries TimeEntry[]`, `extraProjects TaskProjectLink[]`
- **Indeks baru**:
  - `@@index([projectId, workflowState])`
  - `@@index([parentId])`
  - `@@index([stageId])`

---

## Model Baru yang Ditambahkan (14 Model)

| Model | Fungsi Utama | Indeks / Unik |
| --- | --- | --- |
| `ProjectStage` | Kolom/tahap papan proyek kustom (`name`, `color`, `order`, `isDone`) | `@@index([projectId, order])` |
| `ProjectMilestone` | Tonggak pencapaian proyek (`title`, `description`, `dueDate`, `status`) | `@@index([projectId, dueDate])` |
| `TaskChecklistItem` | Daftar periksa (checklist) internal tugas (`title`, `done`, `order`) | `@@index([taskId, order])` |
| `TaskDependency` | Relasi ketergantungan antar tugas (`blockingTaskId`, `blockedTaskId`) | `@@unique([blockingTaskId, blockedTaskId])` |
| `TaskProjectLink` | Tautan multi-proyek untuk satu tugas | `@@unique([taskId, projectId])` |
| `TaskComment` | Komentar tugas & mention (`body`, `mentionsJson`) | `@@index([taskId, createdAt])` |
| `ActivityLog` | Jejak aktivitas proyek & tugas (`action`, `detail`, `taskId`) | `@@index([projectId, createdAt])` |
| `TimeEntry` | Pelacakan waktu kerja per user/proyek/tugas (`startedAt`, `endedAt`, `durationSec`, `note`) | `@@index([userId, startedAt])`, `@@index([projectId, startedAt])` |
| `ProjectInvite` | Undangan anggota proyek berbasis token (`email`, `role`, `token`, `status`, `expiresAt`) | `@unique(token)`, `@@index([projectId, email])` |
| `ProjectRule` | Aturan otomasi proyek (`name`, `triggerType`, `actionType`, `configJson`, `enabled`) | `@@index([projectId, enabled])` |
| `Meeting` | Penyimpanan rapat & transkrip persisten (`summaryMarkdown`, `momStyle`, `transcriptText`, `segmentsJson`, `speakerLabelsJson`, `highlightsJson`, `occupancyJson`, audio & share link) | `@unique(shareToken)`, `@@index([userId, createdAt])`, `@@index([projectId, createdAt])` |
| `UsageLedger` | Buku besar pemakaian fitur AI/STT/ekspor (`category`, `provider`, `units`, `isLocalExempt`, `metaJson`) | `@@index([userId, createdAt])`, `@@index([userId, category])` |
| `WebhookEndpoint` | Endpoint webhook keluar per pengguna (`url`, `secret`, `eventsJson`, `enabled`) | `@@index([userId, enabled])` |
| `ApiToken` | Token akses API personal (`name`, `tokenHash`, `scopes`, `lastUsedAt`) | `@unique(tokenHash)`, `@@index([userId])` |

---

## Catatan Penerapan ke Supabase PostgreSQL

Saat menjalankan `npx prisma db push` pertama kali tanpa `--accept-data-loss`, Prisma 5 mengeluarkan peringatan standar untuk `CREATE UNIQUE INDEX "Project_shareToken_key" ON "Project"("shareToken")` karena constraint unik ditambahkan pada tabel `Project` yang sudah berisi baris data (meskipun kolom `shareToken` baru dan nullable, di mana nilai `NULL` dianggap unik di PostgreSQL).

Untuk menjamin nol kehilangan data tanpa memakai `--accept-data-loss`:
1. Seluruh skrip SQL diperiksa melalui `npx prisma migrate diff --from-schema-datasource prisma/schema.prisma --to-schema-datamodel prisma/schema.prisma --script` dan dipastikan **100% aditif** (hanya `ADD COLUMN`, `CREATE TABLE`, `CREATE [UNIQUE] INDEX`, dan `ADD CONSTRAINT FOREIGN KEY`; tanpa `DROP` atau ubah kolom lama).
2. DDL aditif tersebut diterapkan lewat `npx prisma db execute`, lalu diverifikasi ulang dengan `npx prisma db push` tanpa `--accept-data-loss`.

---

## Hasil Verifikasi

| Perintah | Kode Keluar | Ringkasan Output |
| --- | --- | --- |
| `npx prisma validate` | `0` | `The schema at prisma\schema.prisma is valid` |
| `npx prisma db push` (tanpa `--accept-data-loss`) | `0` | `The database is already in sync with the Prisma schema.` + generate Prisma Client v5.22.0 |
| `npx prisma generate` | `0` | `Generated Prisma Client (v5.22.0) to .\node_modules\@prisma\client` |
| `.\node_modules\.bin\tsc.cmd --noEmit` | `0` | Lolos tanpa galat tipe |
