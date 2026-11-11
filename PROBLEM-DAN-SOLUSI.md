# LockIn MVP — Problem & Solusi

Tanggal diagnosa: 24 September 2026
Lokasi project: `E:\DBS_Lockin\lockin-mvp`
Commit terakhir: `c774125 feat: final touches on ai agent with edit and regenerate buttons`
Status: **TIDAK BERJALAN** — aplikasi tidak bisa login/load dashboard karena database sudah tidak ada.

---

## Ringkasan

| Komponen | Status |
|---|---|
| Kode aplikasi (TypeScript) | OK — `npx tsc --noEmit` exit 0, tanpa error |
| Git repo | OK — bersih, tidak ada perubahan tertunda |
| Node / npm | OK — node v24.18.1, npm 11.14.1 |
| Dependency | OK — `node_modules` lengkap |
| Database Supabase | **MATI** — project sudah tidak terdaftar |
| Konfigurasi env | **RUSAK** — `.env.local` menimpa `.env` dengan URL mati |
| Build production | **GAGAL** — tidak bisa akses Google Fonts |

Akar masalah: project Supabase dengan ref `hwvtccogxfdlpqhfnnsh` sudah dihapus/nonaktif.
Bukan password salah, bukan firewall, bukan bug kode.

---

## Problem 1 — Project Supabase sudah tidak ada (AKAR MASALAH)

### Gejala
Login gagal, dashboard error. Log dev terakhir (`lockin-mvp/.next/dev/logs/next-development.log`):

```
LOGIN ERROR: PrismaClientInitializationError:
Can't reach database server at `db.hwvtccogxfdlpqhfnnsh.supabase.co:5432`
Please make sure your database server is running at `db.hwvtccogxfdlpqhfnnsh.supabase.co:5432`.
```

### Bukti

DNS untuk hostname project sudah hilang (NXDOMAIN):

```
db.hwvtccogxfdlpqhfnnsh.supabase.co     -> Status=3 (NXDOMAIN, tidak ada record)
hwvtccogxfdlpqhfnnsh.supabase.co        -> ENOTFOUND
api.supabase.com                        -> HTTP 200 (internet normal)
```

TCP ke Supabase pooler jalan normal, jadi masalahnya bukan jaringan:

```
aws-0-ap-southeast-1.pooler.supabase.com:5432  -> TCP_OPEN
52.74.252.201:6543                             -> TCP_OPEN
```

Tapi server Postgres-nya sendiri menolak dengan pesan eksplisit:

```
E= T=CXX000 M=(ENOTFOUND) tenant/user postgres.hwvtccogxfdlpqhfnnsh not found S=FATAL
```

Pesan `tenant/user ... not found` = Supabase tidak punya project dengan ref itu lagi.
Penyebab umum: project free-tier lama tidak dipakai lalu di-pause permanen/dihapus.

### Solusi

1. Buat project Supabase baru di https://supabase.com/dashboard (pilih region **Southeast Asia (Singapore)** agar latensi rendah).

2. Ambil dua connection string dari **Project Settings > Database > Connection string**:

   - **Transaction pooler (port 6543)** → untuk `DATABASE_URL`
     ```
     postgresql://postgres.<ref-baru>:<password>@aws-0-ap-southeast-1.pooler.supabase.com:6543/postgres?pgbouncer=true&connection_limit=1
     ```
   - **Session pooler / Direct (port 5432)** → untuk `DIRECT_URL`
     ```
     postgresql://postgres.<ref-baru>:<password>@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres
     ```

   Catatan: hostname `db.<ref>.supabase.co` sudah tidak disediakan Supabase untuk project baru. Gunakan hostname pooler.

3. Tulis ulang file `.env` di `E:\DBS_Lockin\lockin-mvp\.env`:

   ```
   NEXT_PUBLIC_SUPABASE_URL="https://<ref-baru>.supabase.co"
   NEXT_PUBLIC_SUPABASE_ANON_KEY="<anon key baru>"
   DATABASE_URL="postgresql://postgres.<ref-baru>:<password>@aws-0-ap-southeast-1.pooler.supabase.com:6543/postgres?pgbouncer=true&connection_limit=1"
   DIRECT_URL="postgresql://postgres.<ref-baru>:<password>@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres"
   OPENROUTER_API_KEY="<tetap, masih valid>"
   GEMINI_API_KEY="<tetap, masih valid>"
   NEXT_PUBLIC_DEEPGRAM_API_KEY="<tetap, masih valid>"
   ```

4. **Hapus** `.env.local` (lihat Problem 2).

5. Push schema Prisma ke database baru:

   ```bash
   cd /e/DBS_Lockin/lockin-mvp
   npx prisma generate
   npx prisma db push
   ```

6. Verifikasi koneksi sebelum menjalankan app:

   ```bash
   cd /e/DBS_Lockin/lockin-mvp
   node --env-file=.env -e "import('@prisma/client').then(async ({PrismaClient})=>{const p=new PrismaClient();console.log('users =',await p.user.count());await p.\$disconnect()})"
   ```

   Kalau muncul `users = 0` berarti koneksi sudah sehat (data kosong karena DB baru).

7. Jalankan app:

   ```bash
   npm run dev
   ```

8. Registrasi ulang akun, lalu isi ulang data project/task/note.

**Data lama tidak bisa dikembalikan** kecuali ada backup terpisah (dump SQL, atau backup harian Supabase — hanya tersedia di plan berbayar).

---

## Problem 2 — `.env.local` menimpa `.env` dengan URL database yang mati

### Gejala
`.env` sudah memakai URL pooler yang benar, tapi aplikasi tetap mencoba hostname lama.

### Bukti
Next.js memuat `.env` lalu `.env.local`, dan file yang dimuat terakhir menang. Kedua file punya kunci yang sama tapi isi berbeda:

```
Kunci                .env                      .env.local                 Hasil
DATABASE_URL         aws-0-...pooler:6543      db.<ref>.supabase.co:5432  DIFF  <- .env.local menang
DIRECT_URL           aws-0-...pooler:5432      aws-0-...pooler:5432       SAMA
NEXT_PUBLIC_*        sama                      sama                       SAMA
OPENROUTER_API_KEY   sama                      sama                       SAMA
GEMINI_API_KEY       sama                      sama                       SAMA
```

`.env.local` masih menunjuk `db.hwvtccogxfdlpqhfnnsh.supabase.co:5432`, hostname yang DNS-nya sudah tidak ada.

### Solusi
Hapus `.env.local` dan jadikan `.env` satu-satunya sumber konfigurasi:

```bash
cd /e/DBS_Lockin/lockin-mvp
rm .env.local
```

Kalau ingin tetap memakai `.env.local` untuk override lokal, pastikan nilainya sama dengan `.env`.
Jangan biarkan dua file mendefinisikan `DATABASE_URL` dengan nilai berbeda — sumber kebingungan.

---

## Problem 3 — Build production gagal: Google Fonts tidak bisa diakses

### Gejala
```
> Build error occurred
Error: Turbopack build failed with 2 errors:
Error: next/font: error:
Failed to fetch Geist from Google Fonts.
If you are offline or behind a proxy, self-host the font with next/font/local,
or set HTTP_PROXY/HTTPS_PROXY so Next.js can reach fonts.googleapis.com.
```
Penyebabnya `app/layout.tsx` yang memakai `next/font/google` (Geist dan Geist Mono).

### Bukti
Dari mesin ini, sebagian domain tidak bisa dijangkau:

```
fonts.googleapis.com      -> UND_ERR_CONNECT_TIMEOUT
fonts.gstatic.com         -> UND_ERR_CONNECT_TIMEOUT
github.com                -> UND_ERR_CONNECT_TIMEOUT
registry.npmjs.org        -> UND_ERR_CONNECT_TIMEOUT
supabase.com              -> HTTP 200
api.supabase.com          -> HTTP 200
```

Jadi akses keluar dibatasi/di-proxy, dan `fonts.googleapis.com` termasuk yang diblokir.
Ini tidak memengaruhi `npm run dev` (font di-fetch saat build, bukan saat dev), tapi memblokir `npm run build`.

### Solusi

Pilih salah satu:

**Opsi A — self-host font (paling stabil, tidak butuh internet):**

1. Unduh font Geist + Geist Mono dari https://vercel.com/font di mesin yang punya akses internet.
2. Taruh file `.woff2` di `lockin-mvp/app/fonts/`.
3. Ganti di `app/layout.tsx`:

   ```tsx
   import localFont from 'next/font/local';

   const geistSans = localFont({
     src: './fonts/GeistVF.woff2',
     variable: '--font-geist-sans',
   });
   const geistMono = localFont({
     src: './fonts/GeistMonoVF.woff2',
     variable: '--font-geist-mono',
   });
   ```

**Opsi B — pakai proxy:**

```bash
export HTTPS_PROXY=http://<host>:<port>
export HTTP_PROXY=http://<host>:<port>
npm run build
```

**Opsi C — lepas `next/font/google`** dan pakai font sistem:

```tsx
// app/layout.tsx
// hapus import { Geist, Geist_Mono } from 'next/font/google'
// hapus const geistSans / geistMono
<body className="antialiased">
```

**Catatan penting:** di `AGENTS.md` ada peringatan bahwa versi Next.js di project ini (16.3.0) punya breaking changes dan dokumentasinya ada di `node_modules/next/dist/docs/`. Baca dokumen itu sebelum mengubah `layout.tsx`.

---

## Yang sudah diverifikasi sehat

Tidak perlu diperbaiki:

- `npx tsc --noEmit` → exit 0, tidak ada error TypeScript.
- `git status` → bersih, semua commit tersimpan, HEAD di `c774125`.
- `node_modules/.prisma/client` → sudah ter-generate (`query_engine-windows.dll.node` ada).
- Prisma schema valid dan lengkap (`prisma/schema.prisma`, model: User, Project, ProjectMember, Task, Note, AiChat).
- API key pihak ketiga (OpenRouter, Gemini, Deepgram) masih terisi dan identik di kedua file env.
- Tidak ada proses dev server nyangkut di port 3000.

---

## Urutan perbaikan yang disarankan

1. Buat project Supabase baru → ambil connection string pooler (Problem 1, langkah 1-2).
2. Tulis ulang `.env` dengan kredensial baru (Problem 1, langkah 3).
3. Hapus `.env.local` (Problem 2).
4. `npx prisma generate && npx prisma db push` (Problem 1, langkah 5).
5. Verifikasi koneksi DB lewat script cek (Problem 1, langkah 6).
6. `npm run dev` → registrasi akun baru → uji login dan dashboard.
7. Kalau butuh `npm run build`, selesaikan Problem 3 dulu.

---

## Pencegahan

- **Jangan biarkan `.env.local` dan `.env` punya kunci yang sama dengan nilai berbeda.** Pilih satu file saja.
- Simpan backup skema + data secara berkala:
  ```bash
  npx prisma db pull      # sinkronkan schema
  pg_dump "<DATABASE_URL>" > backup-$(date +%Y%m%d).sql
  ```
- Jangan biarkan project Supabase free-tier menganggur lama — risiko di-pause lalu dihapus.
- Tambahkan `.env` dan `.env.local` ke `.gitignore` (sudah ada, jangan dihapus).
