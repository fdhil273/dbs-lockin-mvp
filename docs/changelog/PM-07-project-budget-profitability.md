# PM-07 — Anggaran Proyek, Time Tracking & Profitabilitas

## Ringkasan Perubahan

Menghadirkan API pencatatan waktu kerja (*time entries* dengan timer aktif maupun input manual) serta kalkulasi anggaran dan profitabilitas proyek secara menyeluruh dengan menggabungkan arus kas `Finance` dan biaya tenaga kerja dari `TimeEntry`.

---

## Perubahan File & Fitur

### 1. Kalkulasi Profitabilitas Proyek (`app/actions/finance.ts`)
- Seluruh aksi keuangan eksisting (`getFinances`, `getFinanceProjects`, `getFinanceTargets`, `addFinance`, `editFinance`, `deleteFinance`, `setFinanceTarget`, `deleteFinanceTarget`) dipertahankan 100% kompatibel mundur (dengan perbaikan tipe eksplisit pada `editFinance` menggantikan `any`).
- **`getProjectProfitability(projectId)`**:
  - Memverifikasi sesi pengguna, validitas UUID `projectId`, dan otorisasi `assertProjectAccess(projectId)`.
  - Membaca `budgetAmount` dan `hourlyRate` dari `Project`.
  - Mengagregasi seluruh entri `Finance` (`IN` dan `OUT`) yang tertaut ke `projectId` untuk menghitung `totalIncome`, `totalExpense`, dan `netCashflow`.
  - Mengagregasi total `durationSec` dari `TimeEntry` milik proyek untuk menghitung `loggedHours`, `laborCost = Math.round(loggedHours * project.hourlyRate)`, `budgetRemaining = project.budgetAmount - totalExpense - laborCost`, serta `netProfit = netCashflow - laborCost`.
  - Mengembalikan daftar 50 transaksi `Finance` terbaru proyek (`recentItems`).

### 2. Endpoint Pelacakan Waktu (`app/api/time-entries/route.ts`)
- Memerlukan autentikasi sesi (`401` jika belum login) serta memverifikasi kepemilikan tugas maupun keanggotaan proyek (`assertProjectAccess`) jika `taskId` atau `projectId` diberikan.
- **`GET /api/time-entries`**:
  - Menghitung `todayFocusSec` dan `weekFocusSec` berdasarkan batas hari/pekan zona waktu `Asia/Jakarta` (termasuk irisan timer yang sedang berjalan), mengembalikan `activeTimer`, `activeElapsedSec`, dan 50 `recentEntries` (mendukung filter opsional `?projectId=...` atau `?taskId=...`).
- **`POST /api/time-entries`**:
  - Mendukung mode timer aktif (`{ action: "start", taskId?, projectId?, note? }`) dengan menutup otomatis timer aktif sebelumnya dalam transaksi Prisma agar tidak terjadi timer ganda.
  - Mendukung pencatatan manual (`{ durationSec, taskId?, projectId?, note? }`) dengan validasi durasi `1 detik` hingga `7 hari`, serta mencatat `ActivityLog` jika terkait proyek.
- **`PATCH /api/time-entries`**:
  - Menghentikan timer berjalan (`endedAt: null`), menghitung `durationSec` otomatis, menyimpan pembaruan catatan opsional, dan menulis `ActivityLog` pada proyek terkait.
- **`DELETE /api/time-entries`**:
  - Menghapus entri milik pengguna berdasarkan `id` (query parameter atau body JSON).

### 3. Pembaruan Meta Anggaran Proyek (`app/actions/project.ts`)
- **`updateProjectMeta(projectId, meta)`**:
  - Memungkinkan pembaruan `name`, `description`, `status`, `color`, `budgetAmount`, `hourlyRate`, maupun status arsip (`archive`) dengan validasi batas input dan hak akses `assertProjectEditor`.

---

## Hasil Verifikasi

| Perintah | Kode Keluar | Ringkasan Output |
| --- | --- | --- |
| `npx eslint --max-warnings 0 lib/project-rules.ts app/actions/task.ts app/actions/project.ts app/actions/finance.ts app/api/time-entries/route.ts app/api/projects/[id]/stream/route.ts app/api/reminders/run/route.ts app/api/invites/[token]/route.ts` | `0` | 0 galat, 0 peringatan |
| `.\node_modules\.bin\tsc.cmd --noEmit` | `0` | Lolos pemeriksaan tipe TypeScript tanpa galat |
