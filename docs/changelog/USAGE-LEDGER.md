# USAGE-LEDGER — Pondasi Buku Besar Pemakaian AI, STT & Ekspor

## Ringkasan Perubahan

Menambahkan modul `lib/usage-ledger.ts` beserta tabel `UsageLedger` di `prisma/schema.prisma` untuk mencatat pemakaian layanan AI/STT/ekspor secara transparan tanpa memblokir alur pengguna (tanpa paywall).

---

## Komponen yang Ditambahkan

### 1. Model Prisma `UsageLedger` (`prisma/schema.prisma`)
- Kolom: `id`, `userId`, `user` (`onDelete: Cascade`), `category`, `provider`, `units`, `isLocalExempt Boolean @default(false)`, `metaJson String?`, `createdAt DateTime @default(now())`.
- Indeks:
  - `@@index([userId, createdAt])`
  - `@@index([userId, category])`

### 2. Modul `lib/usage-ledger.ts`
- **Tipe yang diekspor**:
  - `UsageCategory`: `"STT_SECONDS" | "AI_CHAT" | "MEETING_SUMMARY" | "DOC_EXPORT" | "LIVE_QA"`
  - `RecordUsageParams`, `UsageCategoryTotals`, `UsageRecentEntry`, `UsageSummary`
- **`recordUsage(params)`**:
  - Tidak pernah melempar galat (*fail-safe*): menangkap pengecualian dan hanya mencatat peringatan via `console.warn` agar pencatatan pemakaian tidak pernah mengganggu aksi utama pengguna.
  - Menormalisasi `provider` (trim + huruf kecil) dan menandai `isLocalExempt = (provider === "lokal")` secara otomatis.
  - Menjaga `units` sebagai bilangan bulat non-negatif dan melakukan serialisasi aman pada `meta` menjadi `metaJson`.
  - Tidak melakukan pemblokiran kuota/paywall.
- **`getUsageSummary(userId, days = 30)`**:
  - Mengambil ringkasan pemakaian dalam rentang bergulir (default 30 hari, dibatasi aman 1–365 hari).
  - Menjalankan agregasi `prisma.usageLedger.groupBy` dan pengambilan 20 entri terbaru (`recent`) secara paralel lewat `Promise.all`.
  - Mengembalikan total gabungan (`totalUnits`), pemisahan `cloudUnits` vs `localExemptUnits`, ringkasan per kategori (`byCategory` yang selalu memuat seluruh 5 `UsageCategory`), dan daftar 20 entri terakhir dengan `meta` terurai.

---

## Hasil Verifikasi

| Perintah | Kode Keluar | Ringkasan Output |
| --- | --- | --- |
| `npx prisma validate` | `0` | Skema valid |
| `npx prisma db push` (tanpa `--accept-data-loss`) | `0` | Database sinkron dengan skema Prisma |
| `npx prisma generate` | `0` | Prisma Client v5.22.0 berhasil dihasilkan |
| `npx eslint --max-warnings 0 lib/usage-ledger.ts` | `0` | 0 galat, 0 peringatan |
| `.\node_modules\.bin\tsc.cmd --noEmit` | `0` | Lolos pemeriksaan TypeScript tanpa galat |
