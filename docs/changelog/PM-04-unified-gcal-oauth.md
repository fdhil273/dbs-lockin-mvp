# PM-04 — Penyatuan Google Calendar OAuth 2-Arah, Ekspor Google Docs & Perbaikan Keamanan OAuth/AES-GCM

## Ringkasan Perubahan

Memperbarui integrasi Google Workspace OAuth dan Google Calendar pada web & desktop agar mendukung sinkronisasi kalender 2 arah secara terpadu (`PM-04`), menambahkan helper ekspor Markdown ke Google Docs (`drive.file`), serta menutup seluruh temuan keamanan OAuth, enkripsi AES-256-GCM, header cache token, isolasi cache multi-tenant, dan batas ukuran baca feed `.ics` dari audit `cyber-div`.

---

## Rincian Perubahan per Berkas

### 1. `lib/google-workspace.ts`
- **Cakupan OAuth 2-Arah (`calendar.events`)**:
  - Menambahkan `CALENDAR_EVENTS_SCOPE` (`https://www.googleapis.com/auth/calendar.events`) ke `GOOGLE_WORKSPACE_SCOPES` bersama `openid`, `email`, `profile`, dan `https://www.googleapis.com/auth/drive.file`.
  - Menambahkan helper `hasCalendarScope(scopes)` dengan pencocokan token scope persis (menolak scope read-only seperti `calendar.events.readonly`).
- **Perbaikan AES-256-GCM & Cache Derived Key (`cyber-div` Medium #4)**:
  - Menambahkan `{ authTagLength: 16 }` pada `createCipheriv` dan `createDecipheriv("aes-256-gcm", ...)` serta validasi tegas `iv.length === 12 && tag.length === 16` di `decryptSecret`.
  - Meng-cache kunci turunan 32-byte hasil `crypto.scryptSync` di memori modul berdasarkan kunci `${rawSecret}|lockin-google-workspace-v1` agar event loop tidak terblokir di setiap enkripsi/dekripsi.
  - Mempertahankan pemisahan kunci (`GOOGLE_TOKEN_SECRET` diprioritaskan jika terisi, dengan fallback `SESSION_SECRET`).
- **Helper Pengikatan Sesi & Cookie CSRF OAuth (`cyber-div` High #1)**:
  - `createOAuthStateAndUrl` kini menghasilkan dan mengembalikan `nonce` acak 16-byte yang juga terenkripsi di `state`.
  - `verifyOAuthState` mewajibkan keberadaan `nonce` pada payload `state`.
  - Menambahkan `GOOGLE_OAUTH_NONCE_COOKIE` (`lockin_google_oauth_nonce`), `constantTimeEqualStrings`, `createOAuthNonceCookieValue`, `verifyOAuthNonceCookie` (berbasis HMAC-SHA256 terikat ke `userId` + perbandingan `crypto.timingSafeEqual`), serta `isHttpsRequest`.
- **Helper Ekspor Google Docs & Agenda Google Calendar 2-Arah**:
  - `exportMarkdownToGoogleDoc(userId, title, markdown)`: membuat Google Doc baru melalui upload multipart Drive v3 (`text/markdown` dengan fallback `text/plain` -> `application/vnd.google-apps.document`) serta mengembalikan `{ fileId, webViewLink, previewUrl }`.
  - `listGoogleCalendarEvents(userId, timeMinIso, timeMaxIso)`: memanggil `https://www.googleapis.com/calendar/v3/calendars/primary/events?singleEvents=true&orderBy=startTime&...&maxResults=250`, mengonversi `end.date` eksklusif RFC 5545 (`-1 hari`) menjadi `endDate` inklusif, dan menormalisasi event ke format terpadu `source: "gcal-oauth"` beserta `htmlLink` tervalidasi.
  - `createGoogleCalendarEvent(userId, input)`: membuat agenda seharian (`end.date` dikonversi `+1 hari` eksklusif) maupun agenda berjam (`dateTime` ISO) ke kalender utama Google pengguna dengan retry otomatis saat token akses kedaluwarsa (`401`).

### 2. `app/api/google/auth/route.ts`
- Menghasilkan `nonce` dari `createOAuthStateAndUrl` dan menyetel cookie `lockin_google_oauth_nonce` (`HttpOnly; SameSite=Lax; Path=/api/google/callback; Max-Age=600`, dengan `Secure` otomatis mengikuti protokol HTTPS) pada respons JSON maupun redirect.
- Menambahkan header `Cache-Control: no-store, private` dan `Pragma: no-cache`.

### 3. `app/api/google/callback/route.ts`
- Memanggil `getSessionUserId()` serta memvalidasi **keduanya**: kesesuaian `sessionUserId === parsedState.uid` secara constant-time **dan** kecocokan cookie CSRF `lockin_google_oauth_nonce` via `verifyOAuthNonceCookie` (`timingSafeEqual`).
- Mengembalikan halaman HTML terlokalisasi (`en`/`id`) dengan status `403` jika validasi sesi atau CSRF gagal, serta selalu menghapus cookie `lockin_google_oauth_nonce` (`Max-Age=0`) saat callback selesai atau ditolak.
- Menambahkan `Cache-Control: no-store, private` dan `Pragma: no-cache` serta sanitasi pesan galat.

### 4. `app/api/google/token/route.ts`
- Menambahkan header `Cache-Control: no-store, private` dan `Pragma: no-cache` pada seluruh respons endpoint (`cyber-div` Low #7).
- Menyertakan `hasCalendarScope: boolean` pada payload JSON status koneksi agar UI dapat mendeteksi kebutuhan izin ulang Google Calendar 2-arah.

### 5. `app/api/jadwal/gcal/route.ts`
- Membutuhkan `getSessionUserId()` (`401`) pada `GET` maupun `POST`.
- Mengganti pembacaan body `.text()` tanpa batas saat mengunduh feed `.ics` eksternal dengan pembacaan stream berbobot maksimal **5 MB** (`MAX_ICS_BYTES = 5 * 1024 * 1024`, menyelesaikan `cyber-div` Medium #3).
- Menjaga kompatibilitas desktop (`gcal-cache.json` / `gcal-config.json`) hanya pada konteks desktop/localhost (`isLocalDesktopContext`), sementara pada mode multi-tenant tidak membaca cache `.ics`/`oauthMonths` lokal milik host.
- Pada `GET`: menggabungkan serta mendeduplikasi acara langsung dari `listGoogleCalendarEvents` (rentang bawaan `-30` hingga `+90` hari atau parameter `?timeMin`/`?timeMax`), cache desktop `.ics`, dan hari libur nasional/internasional menjadi `{ events, holidays, oauthConnected, hasCalendarScope }`.
- Menambahkan handler `POST`: endpoint sinkronisasi 2-arah terautentikasi (validasi payload maks 64 KB dan verifikasi scope `calendar.events`) untuk mendorong acara baru langsung ke Google Calendar utama via `createGoogleCalendarEvent`.

---

## Hasil Verifikasi

| Pemeriksaan | Kode Keluar | Ringkasan Output |
| --- | --- | --- |
| `npx eslint --max-warnings 0 lib/google-workspace.ts app/api/google/auth/route.ts app/api/google/callback/route.ts app/api/google/token/route.ts app/api/jadwal/gcal/route.ts` | `0` | `ESLINT_EXIT=0` (0 galat, 0 peringatan) |
| `.\node_modules\.bin\tsc.cmd --noEmit` | `0` | `TSC_EXIT=0` (lolos tanpa galat tipe pada seluruh repositori) |
| Uji runtime Node terisolasi (`test_gcal_oauth.mjs` dengan mock Prisma & `fetch`) | `0` | `ALL_GCAL_OAUTH_RUNTIME_TESTS_PASS` (scope `hasCalendarScope`, AES-256-GCM 16B tag & pemisahan kunci, cookie CSRF + session binding callback, `Cache-Control: no-store` `/api/google/token`, `listGoogleCalendarEvents`, `createGoogleCalendarEvent`, `exportMarkdownToGoogleDoc`, `GET`/`POST /api/jadwal/gcal`, dan penolakan feed `.ics` > 5 MB) |
