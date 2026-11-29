# ISLAND-V2 — Dynamic Island v2 (Meeting Copilot, Focus Timer), Pengerasan Keamanan Electron & Offline Chunking/Whisper

## Ringkasan Perubahan

Memperbarui seluruh lapisan desktop Electron (`electron/main.js`, `electron/island-main.js`, `electron/preload.js`, `electron/pill.html`, dan `electron/local-store.js`) untuk menutup temuan keamanan *origin* dari audit `cyber-div`, menghadirkan fitur rapat **Dynamic Island v2** (`M-04`, `M-06`, `M-07`, `M-08`), **Focus Timer** tersinkron ke PostgreSQL (`PM-05`), transkripsi **Local Whisper** + ringkasan *chunked* tanpa batas 12.000 karakter saat *offline* (`M-01`, `M-10`), serta perbaikan UI/UX & i18n dari `uiux-div`.

---

## Rincian Implementasi

### 1. Pengerasan Keamanan Electron (`electron/main.js` — `cyber-div` High #2)
- **Validasi Origin Ketat (`isSameAppOrigin`)**:
  - Mengganti seluruh pemeriksaan awalan string `url.startsWith(APP_URL)` pada `will-navigate` dan `will-download` dengan perbandingan kesetaraan origin ketat `new URL(targetUrl).origin === new URL(APP_URL).origin` (serta validasi origin untuk URL `blob:` pada `will-download`).
- **Penjaga Origin pada Seluruh Handler IPC (`ipcMain.handle`)**:
  - Menegakkan `isSameAppOrigin(e?.senderFrame?.url)` di seluruh 10 handler `ipcMain.handle(...)` (`meeting:sources`, `meeting:pick`, `app:launch-island`, `app:island-status`, `shared:get`, `shared:set`, `app:set-island-enabled`, `app:clear-local-data`, `app:save-runtime-keys`, `app:runtime-keys-status`), mengembalikan `{ ok: false, error: "forbidden_origin" }` apabila permintaan datang dari origin tidak tepercaya.

### 2. IPC Baru & Penguatan Origin Dynamic Island (`electron/island-main.js` & `electron/preload.js`)
- **Validasi `isExactPillUrl(e.senderFrame?.url)` (`isTrustedPillSender`)**:
  - Diterapkan konsisten pada `pill:aksi`, `meeting:pick`, `pill:meeting`, serta seluruh handler IPC baru.
- **Tangkap Slide Rapat (`pill:capture-slide` / `window.lockin.captureSlide(sourceId?)`, `M-06`)**:
  - Mengambil cuplikan layar beresolusi tajam (`1280x720`) dari `desktopCapturer.getSources(...)` yang cocok dengan jendela rapat aktif (`activeMeetingSourceId`) atau layar utama, lalu mengonversinya ke data URL JPEG `<= 2 MB`.
- **Tanya AI Tengah Rapat (`pill:live-qa` / `window.lockin.askLiveQa(...)`, `M-07`)**:
  - Meneruskan permintaan terautentikasi (cookie sesi `island-auth`) ke `POST /api/meeting/live-qa` dan mengembalikan `{ ok, answer, sources }`.
- **Sinkronisasi Focus Timer (`pill:focus-timer` / `window.lockin.logFocusTime(...)`, `PM-05`)**:
  - Meneruskan aksi `status`, `start`, `stop`, dan `log` ke `/api/time-entries` agar sesi Pomodoro/Stopwatch langsung tercatat ke PostgreSQL, lengkap dengan antrean sinkronisasi *offline* (`focus-timer`) saat aplikasi utama tertutup.
- **Routing Proyek, Gaya MoM & Unggah Sorotan (`pill:meeting`, `M-04`, `M-06`, `M-08`)**:
  - Meneruskan `projectId` dan `momStyle` ke `POST /api/meeting` (baik *online* maupun sinkronisasi antrean *offline*).
  - Mengunggah setiap butir `highlights[]` (`{ sec, tag, note, imageDataUrl? }`) melalui `PATCH /api/meeting/${meetingId}` (`action: "add_highlight"`) tepat setelah notulen dibuat.
- **Pengayaan `island:data`**:
  - Meneruskan daftar proyek (`projects`) dari `/api/island`, fallback proyek tersinkron (`shared-prefs.json`), maupun `/api/time-entries`, serta status `focusTimer` aktif untuk hidrasi otomatis widget Focus Timer.

### 3. Antarmuka Dynamic Island v2 & Perbaikan `uiux-div` (`electron/pill.html`)
- **Tampilan Meeting v2 (`M-04`, `M-06`, `M-07`, `M-08`)**:
  - Menambahkan pemilih **Proyek** opsional dan pemilih **Gaya MoM** (`formal | executive | standup | lecture | brief`) di layar pilih mode rapat.
  - Saat rekaman aktif, menampilkan bilah aksi cepat **Tandai Momen** (`Decision` / `Action` / `Important`), tombol **Tangkap Slide** (`📷 Slide`) dengan lencana jumlah momen (`#msMomentBadge`), serta laci **Tanya AI** langsung di dalam pulau.
- **Widget Focus Timer (`PM-05`)**:
  - Menambahkan bilah **Focus Timer** ringkas di tab Agent dengan mode preset **Pomodoro 25m / 50m / Stopwatch**, tampilan waktu berjalan, total fokus hari ini, serta tombol Mulai/Stop tersinkron ke `window.lockin.logFocusTime(...)`.
- **Perbaikan Audit `uiux-div` (Low #4 & Medium #5)**:
  - Memasukkan `ov-notif`, `ov-bulan`, `ov-rapat`, `focus-open`, dan `live-qa-open` (serta `liveQaAsking`) ke dalam `isIslandBusy()` agar pulau tidak menutup sendiri saat pengguna membuka overlay, menu timer, atau Tanya AI.
  - Memperbaiki `I18N.id.navMusik` dari `"Music"` menjadi `"Musik"`.
  - Melokalisasi teks bantu `#ovGcal` (`gcalIcsHint`, `gcalCidPh`, `gcalSecPh`) serta menjaga paritas kunci 100% antara `I18N.id` dan `I18N.en` (256 / 256 kunci).

### 4. Ringkasan Offline Tanpa Batas 12k & BYO Local Whisper (`electron/local-store.js` — `M-01`, `M-10`)
- **Penghapusan Batas 12.000 Karakter (`M-01`)**:
  - Menghapus pemotongan `cleanTranscript.slice(0, 12000)` dan menambahkan `splitTranscriptChunks(text, 10000, 500)`.
  - `extractMeetingDeterministic` dan alur Gemini *offline* kini memproses seluruh potongan segmen secara *Map-Reduce* tanpa memotong ekor rapat panjang, sekaligus menghormati `momStyle` dan menyimpan `projectId` / `highlights`.
- **Dukungan Local Whisper Offline (`M-10`)**:
  - Menambahkan `validateLocalWhisperUrl` (validasi SSRF ketat khusus `localhost` / `127.0.0.1` / `::1`, menolak kredensial tertanam, IP privat/metadata, dan *redirect*) serta `transcribeWithLocalWhisper` menuju `/v1/audio/transcriptions` saat `sttProvider === "lokal"`.

---

## Hasil Verifikasi

| Pemeriksaan | Hasil |
| --- | --- |
| `node --check electron/main.js` | Exit `0` |
| `node --check electron/island-main.js` | Exit `0` |
| `node --check electron/preload.js` | Exit `0` |
| `node --check electron/local-store.js` | Exit `0` |
| Validasi sintaks `<script>` pada `electron/pill.html` via `vm.Script` | OK |
| Paritas kunci `I18N.id` vs `I18N.en` & `navMusik === "Musik"` | 256 / 256 (100% sinkron) |
| Audit 10/10 `ipcMain.handle` di `main.js` & handler sensitif di `island-main.js` | OK |
| Uji SSRF `validateLocalWhisperUrl` & chunking offline (>20.000 karakter) | OK |
