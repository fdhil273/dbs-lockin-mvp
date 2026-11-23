# HANDOFF — LockIn (WAICY 2026)

> Dokumen ini **sumber kebenaran** untuk sesi/agen baru. Baca sampai habis sebelum menyentuh kode.
> Terakhir diperbarui: 23 Nov 2026.

---

## 1. Apa ini

**LockIn** — aplikasi desktop Windows: transkrip rapat & ucapan bebas → tugas (matriks Eisenhower) + jadwal, plus pill/island always-on-top (Ctrl+Space) berisi jadwal, tugas, kalender, musik + lirik, notifikasi, dan AI.

- Lomba: **WAICY 2026 — AI Showcase** (bukan track LLM).
- Submit: **29 Nov 2026 17:00 ET** = 30 Nov 05:00 WIB.
- Tim 4 orang. Deliverable lomba berbahasa **Inggris** (UI boleh Indonesia + subtitle).
- Rubrik: AI 50 (AI 25 + Technical 25) + Design & Impact 50. Gold butuh 80+.
- Bingkai cerita: *"Bicara apa saja — LockIn ubah jadi data rapi + visual, tanpa buka app."*

## 2. Lokasi & jalur penting

| Hal | Nilai |
|---|---|
| Repo (lomba) | `E:\WAICY_LockIn` (branch `main`) |
| Repo GitHub | `https://github.com/fdhil273/lockin-waicy` — **private**, kolaborator: `luqmanza-zenxen`, `R-Aziz-10`, `AsakageZ` (izin write) |
| Installer | `E:\WAICY_LockIn\dist-exe\LockIn-Setup.exe` (~126 MB) |
| Terpasang | `%LOCALAPPDATA%\LockIn\LockIn.exe` |
| Data app (userData) | `%APPDATA%\lockin-mvp\` → `pill-prefs.json`, `session.secret` |
| Capstone lama | `E:\DBS_Lockin\lockin-mvp` — **jangan disentuh** |
| Referensi UI ReyLand | `E:\UI-Reyland\*.png`, `E:\ss-reyland\` |
| Figma referensi | file key `g4W6ag4G3lxeS1SDlvkrQ8`, page `1:14`, panel musik `3:27` |

## 3. Stack

- **Next.js 16.4.6** (App Router) + React + Tailwind; build pakai `--webpack` (bukan turbopack).
- **Prisma** + Postgres **Supabase** (`DATABASE_URL` pooler, `DIRECT_URL` langsung). IPv6 rusak di hotspot iPhone → pakai `hostaddr=13.213.241.248` bila menggantung.
- **Electron** shell: `electron/main.js`, `preload.js`, `pill.html` (island).
- STT: **Deepgram nova-3** (`language=id&smart_format=true&punctuate=true`). LLM: **Gemini** `gemini-3.5-flash-lite` atau server lokal OpenAI-compatible.
- Dev/prod server: **port 3001**. `localhost:3000` tidak dipakai.

## 4. Peta kode (yang sering disentuh)

```
app/
  dashboard/{page,task,jadwal,notes,keuangan,settings,project/[id],ai-agent,pengaturan-ai}
  actions/{task,finance,note,project,ai,settings,auth,onboarding,notification,ai-settings}.ts
  api/{quick-add,triage,meeting,stt,island,pill/*,file/[...path],notes/img,ai/berkas,ai/uji,finance/struk,versi,prefs}
  login/, onboarding/
components/{TopBar,Sidebar,Toast,PillSetting,AiEngineSettings}.tsx
lib/{prisma,session,password,ai-prompt,ai-url,project-access}.ts
electron/{main.js,preload.js,pill.html,media.ps1,shot.js,login_probe.js}
prisma/schema.prisma
scripts/{prepare-standalone.js,lockin.nsi}
```

## 5. Status fitur

**Jalan:** tugas 4 kuadran + pindah kuadran (tanpa duplikat), penugasan per anggota project (form Jadwal, Task Matrix, halaman project), kalender bulan/minggu/hari, keuangan (kategori, akun, donut SVG, grafik 6 bulan, target tabungan, scan struk, pencatat "oleh <nama>"), notes (markdown, gambar, penulis), project (anggota/role, file, keuangan per project), rapat mic + rapat online (mic+loopback) → ringkasan ke Notes, pill (jadwal, tugas centang/hapus, kalender, tambah, notif, musik + lirik lrclib, kendali ⏮⏯⏭, 3 ukuran), onboarding 3 langkah, AI satu prompt (`lib/ai-prompt.ts`) untuk pill & AI Agent.

**Belum:** progress bar + label waktu lagu di pill, lirik 3 baris dengan baris aktif putih, ICS/Google Calendar, label pembicara (diarize), tema/warna aksen, `island` belum dipaksa zona `Asia/Jakarta`, `notification.link` belum dibatasi path internal, tanda tangan installer + auto-update.

## 6. Batasan & preferensi pemilik (WAJIB diikuti)

- Bahasa jawaban: **Indonesia**, ringkas, tanpa jargon; angka harus dari data asli.
- Pemilik = murid SMK kelas XI (SIJA/TJA), bukan guru. Suka kritik jujur/blunt.
- Untuk UI: **bersih tapi tidak kosong**; ukur kepadatan pakai angka (area/ink), bukan opini.
- **Jangan** menjalankan `npm audit fix --force` (menaikkan major Next/Prisma).
- **Jangan** cek/ubah API key — anggap masih hidup.
- Data DB: hapus/seed hanya dengan izin eksplisit.
- Sebelum mengubah berkas miliknya: jelaskan cara, tunggu izin, kecuali ia bilang "eksekusi".
- Produk unggulan = **AI**, jadi fitur AI diprioritaskan di atas kosmetik.
- Dashboard **jangan** banyak menyinggung finance (side feature); tata letak keuangan dipakai di tab Keuangan sendiri.

## 7. Bug yang sudah pernah kita lalui (jangan ulang)

| Gejala | Sebab | Perbaikan permanen |
|---|---|---|
| Dialog error tiap 5 dtk + musik mati | `execFile` dipakai tapi tak diimpor | `const { spawn, execFile } = require("child_process")` |
| Kotak abu di sekitar pill | `setBackgroundMaterial("acrylic")` di Windows 10 | panggil hanya bila `os.release()` build ≥ 22000 |
| Login diam di "Memeriksa..." / `UnrecognizedActionError` | installer hanya menimpa file → chunk `.next` lama tertinggal | `lockin.nsi` menghapus `resources\app\{.next,electron,public}` sebelum `File /r`; Electron `clearCache()` saat start; login menampilkan error |
| Pindah kuadran menghapus tugas lain | `deleteMany({ userId, title, type })` lintas project | blok hapus dibuang total |
| Tugas anggota project tak muncul | `getTasks` hanya `where: { userId }` | OR: tugas sendiri + project tempat jadi anggota/owner |
| "Nabung 2 juta" tercatat pemasukan | prompt kurang aturan | `savingTargets` + aturan eksplisit |
| Scan struk mengarang nominal | prompt longgar | kembalikan 0 + "lain-lain" bila gambar kosong |
| `.env` (SESSION_SECRET, kunci, DB) ikut terkirim di installer | `prepare-standalone.js` menyalin `.env` | SESSION_SECRET dikosongkan (acak per instalasi di `%APPDATA%\lockin-mvp\session.secret`), build **gagal** kalau masih ada; `public/uploads` tak dibungkus |
| Laporan "33 tugas" salah | query tanpa filter `userId` (semua akun) | selalu scoping `userId` |
| `path` Python gagal baca `/c/...` | Python native tak paham path MSYS | pakai `C:/Users/...` |
| Backslash di `.nsi` jadi bell | escape di skrip Python | tulis dengan `chr(92)` |

## 8. Keamanan: apa yang sudah & belum

Sudah: session HMAC + secret per instalasi, IDOR project ditutup (`requireProjectEditor`, `projectMemberIds`), `moveTask` aman, profil tak bocorkan hash password, ganti password wajib verifikasi lama, login seragam (anti-enumerasi), `/api/triage` & `/api/versi` wajib sesi, SSRF dibatasi (`lib/ai-url.ts`), Electron izin per-origin + system picker + penjaga navigasi, `innerHTML` pill di-escape, path traversal `/api/file`, magic bytes gambar, CSV formula injection, header keamanan di `next.config.ts`, Next 16.4.6 (critical 0, sisa 4 high DoS parsing).

Belum: **`.env` paket masih memuat `DATABASE_URL` + `GEMINI_API_KEY`** (keputusan belum diambil: Supabase demo terpisah vs SQLite lokal). Rencana: selesaikan sebelum submit.

## 9. Resep verifikasi (wajib dipakai, bukan opsional)

```bash
# 1. build + rilis
#    lihat skill: lockin-desktop-release

# 2. cek halaman butuh sesi
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:3001/api/versi      # harus 401

# 3. cookie palsu (uji sesi)
#    secret: %APPDATA%\lockin-mvp\session.secret ; uid dari tabel User
python  → lockin_session=<uid>.<base64url(HMAC-SHA256(secret, uid))>

# 4. uji login nyata
node_modules/.bin/electron electron/login_probe.js   # buat user uji ber-hash scrypt, hapus setelahnya

# 5. ukur pill (harus luber 0)
node_modules/.bin/electron electron/shot.js --open [--size kecil|sedang|besar]
```

## 10. Figma (MCP terpasang)

Server Figma MCP aktif. Pemakaian: `mcp__figma__get_metadata` untuk struktur, `mcp__figma__get_design_context` untuk CSS/ukuran (`excludeScreenshot: true` — model ini tak bisa lihat gambar).
Panel musik referensi: node `3:27` — panel `#000` border 2px `#414545` radius 76, tab aktif `#203d41`/`#4d797c`, play `#f6fafe` 90px, aksen `#3a95bf`, judul Inter SemiBold 36px. Sudah diterapkan (diskalakan ×0.475) di `electron/pill.html`.

## 11. Yang paling mungkin dikerjakan berikutnya (urutan saran)

1. Putuskan nasib `DATABASE_URL`/`GEMINI_API_KEY` di paket (demo DB terpisah / SQLite lokal).
2. Progress bar + label waktu + lirik 3 baris di pill (data `posisi`/`durasi` sudah tersedia dari `media.ps1`).
3. Video demo 3 menit (pill → rapat → Notes → tugas) + naskah Inggris.
4. Polish halaman project & dashboard (kurangi elemen yang tak dipakai juri).
5. Tanda tangan installer / SHA-256 di halaman unduh.
