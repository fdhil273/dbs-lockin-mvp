# PM-08 — Undangan Berbasis Token, Portal Klien & Pengingat Jatuh Tempo

## Ringkasan Perubahan

Mengimplementasikan sistem undangan proyek berbasis token kriptografis untuk pengguna baru maupun yang sudah terdaftar, pengaturan tautan portal publik proyek, serta endpoint eksekusi pengingat jatuh tempo otomatis dengan deduplikasi harian.

---

## Perubahan File & Fitur

### 1. Undangan Proyek & Portal Klien (`app/actions/project.ts`)
- **`createProjectInvite(projectId, email, role)`**:
  - Khusus `OWNER` (`assertProjectOwner`).
  - Memvalidasi format email, mencegah undangan ke pemilik sendiri atau anggota aktif, membatalkan undangan `PENDING` lama untuk email yang sama, dan menghasilkan token acak kriptografis 32-byte (`base64url`) yang berlaku selama 7 hari.
  - Tetap berhasil meskipun alamat email belum terdaftar di LockIn; jika user sudah memiliki akun, otomatis mengirimkan `Notification` in-app beserta tautan `/invites/[token]`.
- **`toggleProjectSharePortal(projectId, enabled)`**:
  - Khusus `OWNER` (`assertProjectOwner`). Mengaktifkan/menonaktifkan akses portal publik (`shareEnabled`) dan membuat `shareToken` acak 24-byte jika belum ada, lalu mengembalikan `shareUrl = /share/project/${shareToken}`.
- **`removeMemberFromProject`** & **`getProjectMembers`**:
  - Menyediakan ekspor `removeMemberFromProject` (alias kompatibel untuk `removeMember`) dan `getProjectMembers` pada `app/actions/project.ts` tanpa mengubah kontrak fungsi lama.

### 2. Endpoint Klaim Undangan (`app/api/invites/[token]/route.ts`)
- **`GET /api/invites/[token]`**:
  - Mengembalikan pratinjau non-sensitif (`projectName`, `projectColor`, `role`, `status`, `expiresAt`) dengan deteksi status kedaluwarsa, tanpa membocorkan alamat email saat tidak terautentikasi.
- **`POST /api/invites/[token]`**:
  - Memerlukan sesi login (`401`), memvalidasi token masih `PENDING` dan belum melewati `expiresAt` (`409` / `410`).
  - Menerapkan pemeriksaan keamanan ketat: mencocokkan `user.email.toLowerCase() === invite.email.toLowerCase()` dan menolak dengan status `403` jika akun login berbeda dari penerima undangan.
  - Menjalankan transaksi atomik untuk menandai undangan `"ACCEPTED"`, menjalankan `projectMember.upsert`, mencatat `ActivityLog` (`INVITE_ACCEPTED`), serta memberi notifikasi kepada pemilik proyek.

### 3. Endpoint Pengingat Jatuh Tempo (`app/api/reminders/run/route.ts`)
- Mendukung `GET` dan `POST` terautentikasi (`401`).
- Memeriksa tugas dan acara yang belum `DONE` (baik terlambat maupun jatuh tempo dalam 24 jam ke depan) untuk pengguna, lalu membuat `Notification` dengan deduplikasi harian per pengguna berdasarkan `getJakartaDayBounds()` (serta penguncian *in-flight* per user untuk mencegah duplikasi saat panggilan paralel).
- Mengembalikan `{ createdCount }`.

---

## Hasil Verifikasi

| Perintah | Kode Keluar | Ringkasan Output |
| --- | --- | --- |
| `npx eslint --max-warnings 0 lib/project-rules.ts app/actions/task.ts app/actions/project.ts app/actions/finance.ts app/api/time-entries/route.ts app/api/projects/[id]/stream/route.ts app/api/reminders/run/route.ts app/api/invites/[token]/route.ts` | `0` | 0 galat, 0 peringatan |
| `.\node_modules\.bin\tsc.cmd --noEmit` | `0` | Lolos pemeriksaan tipe TypeScript tanpa galat |
