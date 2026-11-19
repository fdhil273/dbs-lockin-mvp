# Kontribusi — LockIn (WAICY 2026)

Repo ini dipakai 4 orang. Supaya tidak saling menimpa, ikuti aturan singkat ini.

## Setup pertama

```bash
git clone https://github.com/fdhil273/lockin-waicy.git
cd lockin-waicy
npm install
cp .env.example .env      # isi kunci sendiri (lihat bawah)
npx prisma generate
npx prisma db push
npm run dev               # http://localhost:3001
```

## Yang TIDAK boleh masuk repo

| Jangan commit | Kenapa |
|---|---|
| `.env` | berisi `SESSION_SECRET`, `GEMINI_API_KEY`, `DEEPGRAM_API_KEY`, `DATABASE_URL` |
| `prisma/dev.db` | database lokal |
| `.next/`, `pack-next/`, `dist-exe/` | hasil build (ratusan MB) |
| `public/uploads/` | file unggahan pengguna |

Sudah ada di `.gitignore`. Kalau `git status` menampilkan file di daftar itu, **jangan** `git add -A` — tambahkan path-nya ke `.gitignore`.

## Alur kerja

1. Selalu mulai dari `main` terbaru:
   ```bash
   git checkout main && git pull
   ```
2. Buat branch sendiri, nama jelas:
   ```bash
   git checkout -b fix/scan-struk
   ```
   Awalan yang dipakai: `fix/`, `feat/`, `docs/`, `test/`.
3. Commit kecil dan jelas (satu perubahan = satu commit):
   ```bash
   git commit -m "fix(struk): nominal 0 kalau gambar kosong"
   ```
4. Push branch lalu buka Pull Request ke `main`:
   ```bash
   git push -u origin fix/scan-struk
   ```
5. Jangan push langsung ke `main` dan jangan `git push --force`.

## Format laporan bug

```
Judul     : Scan struk tidak mengisi kategori
Langkah   : 1) buka Keuangan 2) klik Scan struk 3) pilih foto struk
Harapan   : kategori & nominal terisi
Kenyataan : nominal 0, kategori "lain-lain"
Dampak    : transaksi harus diedit manual
Bukti     : ss-01.png (atau log)
```

Kalau menemukan **masalah keamanan** (bocor kunci, akses data user lain, XSS), jangan tulis di issue publik — kirim langsung ke pemilik repo.

## Perintah harian

| Perintah | Fungsi |
|---|---|
| `npm run dev` | server dev di port 3001 |
| `npx tsc --noEmit` | cek tipe tanpa build |
| `npx next build --webpack` | build produksi |
| `npx prisma studio` | lihat isi database |

## Struktur singkat

```
app/            halaman & API (Next.js App Router)
  actions/      server action (task, finance, note, project, ai)
  api/          endpoint: quick-add, triage, stt, meeting, pill/*
components/     UI bersama (TopBar, Sidebar, Toast, PillSetting)
electron/       shell desktop: main.js, preload.js, pill.html
lib/            prisma, ai-prompt, session
prisma/         schema.prisma
```
