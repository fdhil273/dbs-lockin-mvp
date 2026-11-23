# LockIn — Complete Technical Handover

> Dibuat di akhir sesi panjang. Semua nama file/fungsi/nilai ditulis apa adanya.
> Bagian yang tak lagi bisa dipastikan dari konteks ditandai `[CEK FILE LOKAL / GIT DIFF]`.

Repo: `E:\WAICY_LockIn` · branch `main` · remote `https://github.com/fdhil273/lockin-waicy` (private)
Kolaborator (izin write): `luqmanza-zenxen`, `R-Aziz-10`, `AsakageZ`
Installer: `dist-exe\LockIn-Setup.exe` (±126 MB) · install ke `%LOCALAPPDATA%\LockIn`
Data app (userData): `%APPDATA%\lockin-mvp\` → `pill-prefs.json`, `session.secret`

---

### 1. Ide Dasar, Alur & Fitur Inti

- **Konsep utama & masalah yang diselesaikan:** LockIn mengubah ucapan/teks bebas (dan transkrip rapat) menjadi data terstruktur — tugas (matriks Eisenhower), jadwal, keuangan, catatan — tanpa membuka aplikasi. Wujud produk: app desktop Electron dengan **pill/island always-on-top** di atas layar, plus web app Next.js sebagai inti.
- **User flow utama:**
  1. Buka app → `login` (cookie `lockin_session=<userId>.<hmac>`) → user baru diarahkan `/onboarding` (3 langkah: mesin AI → peran → panduan).
  2. Tekan `Ctrl+Space` (fallback `Control+Alt+L`) → pill membuka panel: jam + tanggal, strip 7 hari, daftar tugas hari itu.
  3. Tombol mic → `MediaRecorder` → `/api/stt` (Deepgram `nova-3`, `language=id`) → teks → `/api/quick-add` → Gemini/`aiBaseUrl` lokal → Prisma → Task/Event/Finance/FinanceTarget/Note.
  4. Rapat: rekam mic atau "rapat online" (mic + suara sistem via AudioContext) → transkrip per 6 detik → `/api/meeting` (ringkasan AI) → Notes.
  5. Web dashboard: `/dashboard` (hari ini + satu baris keuangan kecil), `/dashboard/task` (matriks Q1–Q4), `/dashboard/jadwal` (mode bulan/minggu/hari), `/dashboard/keuangan`, `/dashboard/notes`, `/dashboard/project/[id]`, `/dashboard/ai-agent`, `/dashboard/settings`, `/dashboard/pengaturan-ai`, `/dashboard/notifikasi`.
- **Fitur yang sudah dikunci:**
  - Pill: kalender strip + daftar tugas (centang/hapus), tombol Kalender/Buat/Notif/Rapat/Setelan, notifikasi tertunda, indikator musik + lirik (lrclib.net), gelombang merah saat rekam / biru saat musik, 3 ukuran.
  - Penugasan per anggota project (`Task.assigneeId`), terlihat di kartu Task Matrix, kalender (bulan/minggu/hari), dan halaman project.
  - Keuangan: kategori + akun, donut chart SVG, grafik 6 bulan, target tabungan, edit transaksi, scan struk, pelacakan pencatat (`Finance.user` → "oleh <nama>").
  - Notes: markdown, gambar (`/api/notes/img` → `/api/file/notes/<uuid>.<ext>`), badge project, nama penulis.
  - AI: satu sumber prompt `lib/ai-prompt.ts` (`bangunPrompt`), "angka ringkas" dihitung `COUNT` dari DB.

---

### 2. Tech Stack & Arsitektur

- **Stack:** Next.js **16.4.6** (App Router, `next build --webpack`), TypeScript, React, Tailwind (token di `tailwind.theme.json`), Prisma + PostgreSQL (Supabase pooler), Electron (shell desktop), NSIS 3.0.4.1 (`scripts/lockin.nsi`), Deepgram `nova-3` (STT), Gemini `gemini-3.5-flash-lite` (default) atau OpenAI-compatible lokal.
- **Struktur folder (aktual):**
```
E:\WAICY_LockIn
├─ app/
│  ├─ actions/  ai.ts ai-settings.ts attachment.ts auth.ts finance.ts note.ts
│  │            notification.ts onboarding.ts project.ts settings.ts task.ts
│  ├─ api/      ai/ file/ finance/ island/ meeting/ notes/ pill/ prefs/
│  │            projects/ quick-add/ stt/ triage/ versi/
│  ├─ dashboard/ ai-agent/ jadwal/ keuangan/ notes/ notifikasi/ pengaturan-ai/
│  │            project/[id]/ settings/ task/ layout.tsx page.tsx
│  ├─ login/  onboarding/  register/  layout.tsx  page.tsx
├─ components/  AiEngineSettings.tsx AnimatedMockup.tsx ElectronGuard.tsx
│              PillSetting.tsx Sidebar.tsx Toast.tsx TopBar.tsx
├─ electron/    main.js preload.js pill.html media.ps1 foreground.ps1
│              assets/  shot.js  login_probe.js  *(main.js.old, pill.html.old, pill.html.bak3 = arsip, tidak dipakai)*
├─ lib/         ai-prompt.ts ai-url.ts password.ts prisma.ts project-access.ts
│              session.ts supabase.ts
├─ prisma/      schema.prisma
├─ scripts/     prepare-standalone.js  lockin.nsi
├─ public/      logo_Lockin.png  uploads/ (runtime, tidak ikut paket)
├─ docs/  sync/  dist-exe/  pack-next/ (build artefak, di-.gitignore)
├─ next.config.ts  tailwind.theme.json  package.json
```
- **Alur data:** Browser/Electron → Next server (127.0.0.1:3001) → Prisma → Supabase Postgres. Electron `main.js` menjalankan `server.js` standalone sebagai child process (`ELECTRON_RUN_AS_NODE=1`) dan memberi `SESSION_SECRET` per-instalasi. Pill adalah `BrowserWindow` transparan yang memuat `electron/pill.html` dan bicara lewat `preload.js` → `ipcMain` → `http://127.0.0.1:3001/api/pill/*` dengan cookie sesi disuntikkan (`apiJalan()`).

---

### 3. Kontrak Data & Interface (Wajib Exact)

**Prisma models (nama field kunci):**
- `User`: `id, name, email, password, birthDate, avatar, persona, aiProvider, aiBaseUrl, aiModel, pillAktif, role, assignedTasks`
- `Project`: `id, name, ownerId, tasks, members, notes, attachments`
- `ProjectMember`: `projectId, userId, role` (`EDITOR` | `VIEWER`); owner tidak disimpan di sini
- `Task`: `id, title, quadrant ("Q1".."Q4"), type ("TASK"|"EVENT"), status ("TODO"|"DONE"), dueDate, endDate, note, completedAt, userId, projectId, assigneeId` (`@@index([assigneeId])`, relasi `assignee` onDelete `SetNull`)
- `Finance`: `id, type ("IN"|"OUT"), amount (Int), description, date, kategori, akun, userId, projectId`
- `FinanceTarget`: `id, name, targetAmount, deadline, userId` `[CEK FILE LOKAL untuk sisa field]`
- `Note`: `id, title, content, aiSummary, userId, projectId`
- `Notification`: `id, title, body, link, userId, createdAt`
- `Attachment`, `AiChat` — `[CEK FILE LOKAL / GIT DIFF]`

**Endpoint API:**
| Endpoint | Input | Output |
|---|---|---|
| `POST /api/quick-add` | `{ "transcript": string }` | `{ message, created: [{type,title}], ... }`; 401 tanpa sesi; 400 `{"error":"teks kosong"}` |
| `POST /api/triage` | `{ transcript, sessionId }` | hasil triage JSON; **401 wajib sesi** |
| `POST /api/meeting` | `{ transcript }` | `{ message/summary }` |
| `POST /api/stt` | audio body | transkrip; hanya `DEEPGRAM_API_KEY` |
| `GET /api/island` | – | `{ todayTasks, todayEvents, overdue, week[], notif }` |
| `POST /api/pill/create` | `{title,type,quadrant,when}` | `{ ok }` |
| `GET /api/pill/month?ym=YYYY-MM` | bulan 1–12 divalidasi | `{ "<YYYY-MM-DD>": { tugas:[], acara:[] } }` |
| `PATCH /api/pill/task` | `{ id, status: "DONE"\|"TODO" }` | `{ ok }` (status asing → 400) |
| `DELETE /api/pill/task?id=` | – | `{ ok }` |
| `GET /api/file/[...path]` | – | file; traversal ditolak via `path.relative` |
| `POST /api/notes/img` | body gambar, `content-type` | `{ url: "/api/file/notes/<nama>" }` |
| `POST /api/ai/berkas` | berkas ≤8 MB | hasil AI |
| `POST /api/ai/uji` | `{provider, baseUrl, model}` | `{ ok, pesan }` |
| `PATCH/GET /api/prefs` | `{ pillAktif }` | prefs user |
| `GET /api/versi` | – | `{ build, buildIdMs }`; **401 tanpa sesi** |
| `GET /api/projects/[id]/export` | – | CSV (sel `= + - @` diberi awalan `'`) |
| `POST /api/projects/[id]/upload` | formData | `projectId` **dipaksa dari URL** |

**Server actions (signature final):**
- `createTask(title, quadrant, dueDateStr?, projectId?, type="TASK", endDateStr?, note?, assigneeId?)`
- `editTask(id, title, quadrant, dueDateStr?, projectId?, type="TASK", endDateStr?, note?, assigneeId?)`
- `getTasks()` → semua tugas pribadi **+** tugas project tempat user anggota/owner
- `moveTask(id, quadrant)`, `toggleTaskStatus(id, currentStatus)`, `deleteTask(id)`, `getProjectMembers(projectId)`
- `addFinance(type, amount, description, dateStr, projectId?, kategori?, akun?)`
- `editFinance(id, {type?, amount?, description?, dateStr?, projectId?, kategori?, akun?})`
- `saveTriageResult(data, projectId, opsi)` — simpan Note/Task/Event/**Finance**/FinanceTarget, `assignee` nama → `assigneeId` anggota project
- `updateUserProfile({ name, birthDate, password?, currentPassword? })` — ganti password wajib `currentPassword`
- `bangunPrompt(teks, konteks)` dengan `konteks = { waktu, tugasTerbuka[], acaraMendatang[], namaProject[], riwayat?, saldo?, keuangan{masuk,keluar,perKategori[]}, anggotaProject[], catatanTerakhir[], hitung{tugasTerbuka,acaraMendatang,masukBulanIni,keluarBulanIni} }`

**Enum yang dipakai (harus sama di prompt & validasi):**
- `kategori`: `makan | transport | belanja | alat | tagihan | pemasukan | lain-lain`
- `akun`: `tunai | bank | e-wallet`

---

### 4. Status File Saat Ini

**Sudah selesai & jalan**
- `electron/main.js` — window pill & main, hotkey, `startServer()`, `sessionSecret()`, `pasangPenjaga(win)`, izin per-origin, `setDisplayMediaRequestHandler` → `useSystemPicker: true`, IPC `pill:open/toggle/state/create/month/ask/task/meeting/notif/sembunyi/quit/media`, `cekPillAktif()` 20 s, `cekFullscreen()` 5 s, `clearCache()` saat start.
- `electron/pill.html` — panel Figma-style (lihat §6), `esc()` untuk semua `innerHTML`, tombol media ⏮ ⏯ ⏭, overlay buat/bulan/notif/rapat/setelan.
- `electron/preload.js` — jembatan `window.lockin.*` (data/toggle/create/month/ask/task/meeting/notif/sembunyikan/quit/prefs/setPrefs/onPrefs/onState/speak/istirahat/hover/media).
- `electron/media.ps1` — now-playing Windows; `electron/foreground.ps1` — deteksi fullscreen.
- `app/api/*` (semua di tabel §3), `app/actions/*` (§3), `lib/*`.
- `prisma/schema.prisma` — semua model di §3.
- `scripts/prepare-standalone.js`, `scripts/lockin.nsi` — pipeline rilis + penjaga kebocoran.
- `components/TopBar.tsx` (notif kanan atas + avatar), `components/PillSetting.tsx`, `components/Sidebar.tsx`, `components/Toast.tsx`, `components/AiEngineSettings.tsx`.

**Sedang dikerjakan / belum lengkap**
- `electron/pill.html` — **belum** ada progress bar lagu + label waktu + blok lirik 3 baris (data `posisi`/`durasi` sudah tersedia dari `media.ps1`). `[lanjutan langsung di §7]`
- `electron/shot.js` — pengukuran `luber` masih memakai ukuran jendela lama (440×248); `--size` belum benar-benar mengubah jendela. `[CEK FILE LOKAL]`
- `app/api/island/route.ts` — `setHours(0,0,0,0)` masih zona server (belum dipaksa `Asia/Jakarta`); notifikasi telat sudah dedup per `task:<id>`.
- `lib/session.ts` — belum ada `sessionVersion` (revoke sesi). Belum dibuat.

**Belum dibuat**
- `sessionVersion Int @default(0)` di `User` + rotasi saat logout/ganti password.
- Batasi `Notification.link` ke path internal (`/dashboard/...` atau `task:<uuid>`).
- Progress bar & lirik 3-baris di pill; panel setelan musik (sumber, sembunyikan lirik, offset sudah ada `inLirik`).
- Tanda tangan installer + mekanisme update; SHA-256 di halaman unduh.
- ICS / Google Calendar export.

---

### 5. Riwayat Patch, Bugfix & Workaround (ANTI-REGRESI)

- **`scripts/prepare-standalone.js` (+ `resources/app/.env`):** `.env` ikut terbungkus → `SESSION_SECRET` + kunci AI + `DATABASE_URL` terdistribusi. → Penyebab: `fs.copyFileSync(env, out/.env)` tanpa filter. → Solusi: baris difilter, `SESSION_SECRET=""` ditulis ulang, `fs.rmSync(out/public/uploads)`, dan skrip **`process.exit(1)`** bila `.env` hasil masih memuat SESSION_SECRET atau `public/uploads` ada. → **Pantangan:** jangan pernah menghapus blok penjaga ini; jangan menyalin `.env` apa adanya.
- **`electron/main.js` — `sessionSecret()`:** dulu app membaca `.env` dari `resources/app`. → Sekarang `randomBytes(32).toString("hex")` disimpan di `path.join(app.getPath("userData"), "session.secret")` (mode `0o600`) dan diberikan ke server lewat env `SESSION_SECRET`. → **Pantangan:** jangan kembalikan SESSION_SECRET ke paket; jangan ganti nama file `session.secret` (sesi lama akan mati).
- **`scripts/lockin.nsi` — installer hanya menimpa file:** sisa chunk `.next` lama tertinggal → browser memanggil `Server Action "<hash>" was not found` → login diam di "Memeriksa...". → Solusi: tiga baris `RMDir /r` untuk `resources\app\.next`, `electron`, `public` **sebelum** `File /r`. → **Pantangan:** jangan hapus baris RMDir; kalau mengedit `.nsi` dari Python **wajib** `chr(92)` untuk backslash (`"\app"` berubah jadi karakter BEL dan makensis gagal).
- **`electron/main.js` — `setBackgroundMaterial("acrylic")`:** di Windows 10 memunculkan kotak abu-abu di sekitar pill. → Solusi: hanya dipanggil bila `Number(os.release().split(".")[2]) >= 22000`; host ini `10.0.19045`. → **Pantangan:** jangan panggil tanpa guard.
- **`electron/main.js` — `execFile is not defined`:** dialog error tiap 5 detik dan musik mati. → Penyebab: hanya `{ spawn }` diimpor. → Sudah `const { spawn, execFile } = require("child_process")`. → **Pantangan:** jangan ubah baris impor itu.
- **`app/actions/task.ts` — `moveTask`:** dulu `deleteMany({ userId, title, type, id: { not: id } })` menghapus tugas berjudul sama **lintas project**. → Blok dihapus; kini hanya `prisma.task.update({ where: { id }, data: { quadrant } })`. → **Pantangan:** jangan hidupkan dedup berbasis judul lagi.
- **`app/actions/task.ts` — `getTasks`:** `where: { userId }` membuat tugas anggota lain tak terlihat. → Sekarang `OR: [{ userId }, { projectId: { in: projectIds } }, { project: { ownerId: userId } }]` dengan `projectMember.findMany`. → **Pantangan:** jangan kembalikan ke filter `userId` tunggal.
- **`app/actions/settings.ts` — `getUserProfile`:** mengembalikan seluruh row (termasuk hash `password`). → `select` eksplisit tanpa `password`, tetap menyertakan `role` (dipakai `Sidebar.tsx`). → **Pantangan:** jangan tambah `password` ke select.
- **`app/actions/settings.ts` — ganti password:** tanpa verifikasi password lama. → Wajib `currentPassword` + `verifyPassword`; UI `app/dashboard/settings/page.tsx` punya field "Password lama" dan ikut mengirim `currentPassword`. → **Pantangan:** jangan hapus field itu dari payload.
- **`app/actions/ai.ts` / `finance.ts` / `note.ts` / `task.ts` — IDOR `projectId`:** nilai client dipakai langsung. → Semua jalur tulis memakai `requireProjectEditor(projectId)` (`lib/project-access.ts`, memvalidasi uuid + keanggotaan); `getProjectMembers` memanggil `assertProjectAccess`; `editNote` menolak melepas catatan project kecuali `assertProjectOwner`. → **Pantangan:** jangan tambahkan jalur tulis baru tanpa `requireProjectEditor`.
- **`app/api/triage/route.ts`:** bisa dipanggil tanpa login (bakar kuota). → `if (!userId) return NextResponse.json({ error: "belum login" }, { status: 401 })`; prompt memakai `bangunPrompt` (sebelumnya prompt sendiri yang ketinggalan fitur). → **Pantangan:** jangan hapus guard 401.
- **`app/login/page.tsx`:** kegagalan Server Action membuat tombol berhenti di "Memeriksa...". → `try/catch` + pesan "Aplikasi memuat versi lama. Tutup LockIn lalu buka lagi." bila error cocok `/Server Action|not found/i`. → **Pantangan:** jangan hapus `finally`-style reset `setIsLoading(false)`.
- **`lib/ai-url.ts` (baru) — SSRF:** `aiBaseUrl` hanya dicek prefiks `http`. → `periksaBaseUrl(raw, {izinkanLokal})` tolak skema non-http(s), kredensial di URL, CGNAT `100.64/10`, `10/8`, `172.16–31`, `192.168/16`, `169.254` (metadata), `fc00::/7`, `fe80::/10`, `.local`, `.internal`; loopback hanya bila `izinkanLokal: true`. Dipakai di `ai-settings.ts`, `ai/uji`, `meeting`, `quick-add`. → **Pantangan:** jangan `fetch(baseUrl)` langsung tanpa helper ini.
- **`electron/pill.html` — XSS:** judul/notifikasi/transkrip masuk `innerHTML` mentah. → `const esc = s => String(s).replace(/[&<>"']/g, …)` dan 7 titik interpolasi dibungkus `esc(...)`. → **Pantangan:** jangan interpolasi data server tanpa `esc()`.
- **`app/api/file/[...path]/route.ts`:** `full.startsWith(ROOT)` lolos untuk folder bersaudara. → diganti `path.relative(ROOT, full)` + tolak `.startsWith("..")`/absolute.
- **`app/api/pill/task/route.ts`:** status asing diam-diam jadi `TODO`; TOCTOU. → status divalidasi 400; `prisma.task.updateMany({ where: { id, userId }, data: { status } })`.
- **`app/api/projects/[id]/export/route.ts`:** CSV formula injection. → `cegahFormula()` beri awalan `'` untuk sel berawalan `= + - @`.
- **`app/login` pesan enumerasi:** "Akun tidak ditemukan" vs "Password salah". → seragam `"Email atau password salah."`.
- **`electron/main.js` — izin & navigasi:** dulu `media/audioCapture/display-capture` untuk semua origin, tanpa `setWindowOpenHandler`. → `ORIGIN_KITA = ["http://127.0.0.1:3001","file://"]`, `pasangPenjaga(win)` (tolak jendela baru, tolak `will-navigate` luar origin), `pill:open` divalidasi `/^\/[a-z0-9\/_-]*$/i`.
- **`electron/pill.html` — font kekecilan:** keluhan tester. → 19 ukuran font dinaikkan + window `UKURAN` baru + panel Figma; terukur `luber: 0`.
- **Tooling uji:** `electron/login_probe.js` (login nyata via Electron, butuh user uji ber-hash scrypt yang **harus dihapus** setelahnya) dan `electron/shot.js` (ukur `luber`, tangkap PNG). Keduanya **dikecualikan** dari paket.

---

### 6. Detail Kecil Kritis ("Gotchas" & Konfigurasi)

**Key `.env` (nama saja):** `SESSION_SECRET`, `DATABASE_URL`, `DIRECT_URL`, `GEMINI_API_KEY`, `DEEPGRAM_API_KEY`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` `[CEK FILE LOKAL untuk daftar pasti]`. `.env.example` berisi placeholder; `.gitignore` punya `!.env.example`.

**Aturan/edge case**
- Cookie: `lockin_session=<userId>.<base64url(HMAC-SHA256(SESSION_SECRET, userId))>`; `httpOnly`, `sameSite: "lax"`, `secure` bila `NODE_ENV=production` (aman hanya karena Chromium mempercayai loopback). Cookie lama `lockin_user_id` dihapus saat `setSession`.
- Port dev/prod: **3001** (3000 tidak dipakai). Server anak dijalankan dengan `PORT=3001`, `HOSTNAME=127.0.0.1`, `NODE_OPTIONS=--dns-result-order=ipv4first`, `ELECTRON_RUN_AS_NODE=1`, `SESSION_SECRET=sessionSecret()`.
- DB: Supabase pooler; hotspot iPhone dengan IPv6 rusak membuat query menggantung 8–17 s → pakai `hostaddr="13.213.241.248"` eksplisit bila perlu. Selalu `count` **dengan `userId`**; `count(*)` tanpa scope pernah menghasilkan angka salah (33 vs 7).
- Prompt AI: `SESI` riwayat 8 pesan terakhir; jumlah selalu dari blok "Angka ringkas" (`COUNT` DB), bukan dihitung model.
- `next.config.ts`: `output: "standalone"`, `experimental.serverActions.bodySizeLimit: "10mb"`, `headers()` menambah `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`.
- Jangan jalankan `npm audit fix --force` (menaikkan major Next/Prisma).
- Masker WPS/Windows: file `.pptx`/`.docx` yang sedang dibuka ter-write-lock → tulis nama baru.

**Potongan wajib verbatim**
```js
// electron/main.js
const UKURAN = {
  kecil: [430, 240],
  sedang: [480, 276],
  besar: [570, 334],
};
```
```js
// electron/main.js — anak server
env: {
  ...process.env,
  PORT: "3001",
  HOSTNAME: "127.0.0.1",
  NODE_OPTIONS: "--dns-result-order=ipv4first",
  ELECTRON_RUN_AS_NODE: "1",
  SESSION_SECRET: sessionSecret(),
},
```
```nsis
; scripts/lockin.nsi — WAJIB sebelum File /r
RMDir /r "$INSTDIR\resources\app\.next"
RMDir /r "$INSTDIR\resources\app\electron"
RMDir /r "$INSTDIR\resources\app\public"
```
```js
// electron/main.js — hanya Windows 11
const build = Number((require("os").release().split(".")[2] || "0"));
if (build >= 22000) pillWindow.setBackgroundMaterial("acrylic");
```
```ts
// lib/session.ts
function secret() {
  const s = process.env.SESSION_SECRET;
  if (!s) throw new Error("SESSION_SECRET belum diisi di .env");
  return s;
}
```

**Token visual pill (dari Figma node `3:27`, diskalakan ×0.475):** `--fg-bg:#000`, `--fg-line:#414545`, `--fg-card:#121212`, `--fg-cardline:#343434`, `--fg-act:#203d41`, `--fg-actline:#4d797c`, `--fg-acc:#3a95bf`, `--fg-rad:26px`; border panel 2 px; shadow `0 8px 20px rgba(0,0,0,.28)`; baris tugas 12.5 px; hari 13 px.

---

### 7. Langkah Selanjutnya (Immediate Next Step)

Tambahkan **progress bar lagu + label waktu + blok lirik 3 baris** di `electron/pill.html` memakai data `posisi`/`durasi`/lirik yang sudah dikirim `media.ps1` + lrclib, mengikuti proporsi Figma (track `#7a7a7a` 4 px, isi `#3a95bf`, waktu 12 px `#cfcfcf`, lirik aktif 18 px putih), lalu buktikan dengan `node_modules/.bin/electron electron/shot.js --open` bahwa `luber: 0`, build (`npx next build --webpack` → `node scripts/prepare-standalone.js` → `makensis`) dan pasang ulang.
