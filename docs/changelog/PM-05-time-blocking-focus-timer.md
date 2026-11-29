# PM-05 — Time-Blocking Jadwal, Focus Timer Live, Pengaturan STT/MCP/Webhooks/Usage & Google Calendar 2 Arah

## Ringkasan Perubahan
Wave 3 menyempurnakan alur manajemen waktu dan konfigurasi ekosistem di LockIn dengan dukungan penuh Light & Dark Mode (`dark:`), dwibahasa Indonesia/Inggris (`useAppPrefs()`), serta aksesibilitas keyboard dan ARIA:

1. **Grid Waktu Kalender & Drag-and-Drop Time-Blocking (`components/CalendarTimeGrid.tsx`)**
   - Menjadikan kolom label jam di sisi kiri (`WIB`, `Seharian`/`All day`, dan label jam `01:00..23:00` / `1 AM..11 PM`) menempel (`sticky left-0 z-10 bg-white dark:bg-[#111827]`, serta `z-30` pada sel sudut kiri atas `WIB`) agar scroll horizontal pada layar seluler tidak menyembunyikan jam.
   - Melokalkan label jam secara dinamis (`01:00..23:00` saat `lang === "id"`, `1 AM..11 PM` saat `lang === "en"`).
   - Menambahkan dukungan HTML5 `onDragOver`, `onDragLeave`, dan `onDrop` pada seluruh 24 slot jam (`onTaskDropOnSlot`) lengkap dengan sorotan visual saat tugas diseret di atas slot.

2. **Task Backlog Time-Blocking, Sinkronisasi 2 Arah Google Calendar & Perbaikan UI/UX (`app/dashboard/jadwal/page.tsx`)**
   - **Task Backlog / Time-Blocking (`PM-05`)**: Menambahkan panel lipat (*collapsible*) **Backlog Tugas / Task Backlog** di sidebar kalender yang menampilkan tugas `TODO` belum terjadwal (`draggable`) agar dapat diseret langsung ke slot jam (atau tanggal di tampilan Bulan) untuk menjadwalkan `dueDate` & `endDate` (+1 jam) via `editTask`, atau diklik langsung untuk dijadwalkan lewat modal.
   - **Sinkronisasi 2 Arah Google Calendar (`PM-04`)**: Membaca `hasCalendarScope` dari `/api/jadwal/gcal`; saat membuat acara (`EVENT`) baru, tersedia kotak centang **"Kirim ke Google Calendar" / "Push to Google Calendar"** (aktif otomatis jika scope tersedia, nonaktif disertai tautan ke Pengaturan jika belum) yang memanggil `POST /api/jadwal/gcal` setelah acara tersimpan di LockIn.
   - **Perbaikan `uiux-div`**:
     - Sidebar otomatis terlipat di bawah breakpoint `lg:` (`1024px`) dan drawer mobile menggunakan `z-[110]` (di atas `Sidebar` global `z-[100]`).
     - Menambahkan penutupan tombol `Escape` dan klik backdrop pada drawer mobile, modal Detail Harian (`z-[115]`), serta modal Tambah/Ubah (`z-[120]`) lengkap dengan `role="dialog"` dan `aria-modal="true"`.
     - Menambahkan validasi `toDate >= fromDate` dengan pesan error inline (`role="alert"`).
     - Menambahkan `role="checkbox"` + `aria-checked` pada filter kalender dan `aria-label` dwibahasa pada semua tombol ikon.

3. **Focus Time Live & Timer Fokus di Dashboard (`components/DashboardView.tsx`)**
   - Menghubungkan metrik `focusTime` ke endpoint `/api/time-entries` (`todayFocusSec`, `weekFocusSec`, `activeTimer`) menggantikan teks statis sebelumnya.
   - Menambahkan tombol kompak **Mulai Fokus / Stop Fokus** di dalam kartu Ringkasan Mingguan dengan penghitung detik langsung (*live tick* setiap 1 detik) yang mengirim `POST /api/time-entries` (`action: "start"`) dan `PATCH /api/time-entries` (stop).

4. **Server Action & Halaman Pengaturan STT, MCP, Webhooks, Usage Ledger (`app/actions/settings.ts`, `app/dashboard/settings/page.tsx`)**
   - Menambahkan `updateSttSettings` pada `app/actions/settings.ts` dengan validasi provider (`deepgram` | `gemini` | `lokal`), validasi URL anti-SSRF via `validasiAlamatAi` (`lib/ai-url.ts`) untuk server Whisper lokal, serta pemuatan field STT di `getUserProfile`.
   - Membatasi panjang input `name` (maks 100), `birthDate` (`YYYY-MM-DD`), dan `password`/`currentPassword` (6–128 karakter) sesuai temuan `cyber-div` Low #10 serta menghapus tipe `any`.
   - Memperbaiki temuan `uiux-div` Medium #4: menyimpan snapshot `savedProfile` agar `handleCancel` memulihkan `formData`, menjaga input kata sandi tetap `type="password"` dengan tombol tampil/sembunyikan mata, melokalkan `alt` foto profil, serta menambahkan `role="radiogroup"` / `role="radio"` / `aria-checked` pada pemilih bahasa.
   - Menambahkan kartu **Speech-to-Text (`M-10`)** untuk memilih Deepgram, Gemini, atau Whisper Lokal (BYO URL + model).
   - Menambahkan kartu **MCP API Tokens, Webhooks & Usage Ledger (`M-12` + `§4.3`)** terhubung ke `/api/webhooks`: tampilkan endpoint `/api/mcp` + tombol salin, buat/cabut `ApiToken` (menampilkan `plainToken` sekali salin), tambah/aktif-nonaktifkan/hapus `WebhookEndpoint` (menampilkan `signingSecret` sekali salin), serta ringkasan 30 hari `UsageLedger` (`cloudUnits` vs `localExemptUnits`) dengan keterangan eksplisit bebas paywall & AI Lokal 100% exempt.

5. **Status Google Workspace & Kalender 2 Arah (`components/GoogleWorkspaceSettings.tsx`)**
   - Menampilkan lencana kemampuan `Drive + Docs / Sheets / Slides` dan status **Google Calendar 2 Arah** (`hasCalendarScope`).
   - Jika akun terhubung tanpa izin `calendar.events`, menampilkan tombol **"Hubungkan Ulang Kalender 2 Arah" / "Reconnect to Enable 2-Way Calendar"** yang memicu `/api/google/auth` dan menunggu hingga scope kalender aktif.
   - Memperbaiki temuan `uiux-div` Medium #3: menampilkan banner error eksplisit beserta tombol Coba Lagi bila fetch `/api/google/token` gagal (tidak keliru menampilkan peringatan `.env`), serta menampilkan pesan error eksplisit bila `handleDisconnect` gagal.

## Verifikasi
- `npx eslint --max-warnings 0 components/CalendarTimeGrid.tsx app/dashboard/jadwal/page.tsx components/DashboardView.tsx app/actions/settings.ts app/dashboard/settings/page.tsx components/GoogleWorkspaceSettings.tsx`
- `.\node_modules\.bin\tsc.cmd --noEmit`
