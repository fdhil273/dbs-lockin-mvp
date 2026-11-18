# Analisa ReyLand vs LockIn — 18 Nov 2026

Bahan: 7 tangkapan layar (`E:\ss-reyland`), berkas setelan ReyLand
(`%APPDATA%\ReyLand\settings.json`, 126 kunci), repo web lama `fdhil273/dbs-lockin-mvp`,
dan kode pill LockIn saat ini.

---

## 1. Kenapa tester bilang "pill LockIn menuhin layar"

Diukur, bukan opini. Layar uji 1280×800.

| | Lebar | Tinggi | % lebar | % tinggi |
|---|---|---|---|---|
| LockIn pill tertutup | 128 px | 30 px | 10% | 4% |
| LockIn panel "sedang" | 460 px | 640 px | 36% | **80%** |
| LockIn panel "besar" | 520 px | 730 px | 41% | **91%** |
| ReyLand island tertutup | ±1100 px | 88 px | 57% | 7% |
| ReyLand panel kalender | ±1280 px | 378 px | 67% | **32%** |
| ReyLand panel kontrol | ±1280 px | 294 px | 67% | **24%** |

Kesimpulan: bentuk kita **sempit-tinggi** (portrait), ReyLand **lebar-pendek** (landscape).
Mata membaca "menuhin layar" karena tinggi 80–91%.

**Bug terukur:** jendela Electron dibuat `520×660`, tetapi panel mode "besar" = `520×730`.
Jadi mode besar **terpotong 70 px** oleh jendela — bukan salah desain saja, memang salah ukuran.

Arah perbaikan: panel lebar-pendek.
Usul ukuran baru (semua < 48% tinggi layar 800 px):

| Mode | Lebar×Tinggi | % layar |
|---|---|---|
| kecil | 560 × 320 | 44% × 40% |
| sedang | 680 × 380 | 53% × 48% |
| besar | 820 × 440 | 64% × 55% |

Susunan dalam: kolom kiri = bicara + kotak ketik + tombol rapat (fitur utama, selalu terlihat);
kolom kanan = agenda hari ini / kalender / buat (bertab). Footer tipis 1 baris.

---

## 2. Setelan ReyLand yang layak diambil

Dari `settings.json` (126 kunci). Dikelompokkan menurut untung–biaya untuk LockIn.

### P0 — murah, terasa langsung (≈6–8 jam total)

| Kunci ReyLand | Arti | Untuk LockIn |
|---|---|---|
| `IslandScale` | skala pill menerus (bukan 3 preset) | slider 0.8–1.4× |
| `Alignment` | pill di kiri/tengah/kanan | kita selalu tengah |
| `UniformPanelHeight` | semua tab tinggi sama | biar tak "loncat" saat ganti tab |
| `YieldEnabled`, `YieldExclusions` | sembunyi otomatis saat app fullscreen/game | **penting saat presentasi/demo**: pill hilang sendiri saat slide/video fullscreen |
| `HotkeyModifiers`, `HotkeyKey` | hotkey bisa diganti (6 + S = Ctrl+Shift+S) | kita dipaku Ctrl+Space |
| `HubTabOrder`, `HiddenTabs` | urutan tab bisa diatur & disembunyikan | tab pill bisa diatur pengguna |
| `NotifSeconds` | lama notifikasi (5 s) | samakan |
| `MutedNotifApps`, `SeenNotifApps` | bisu per aplikasi | mahal; minimal "bisu aplikasi X" |
| `HideWindowsBanners`, `HideWindowsVolumeOsd` | ganti toast/OSD Windows | kita belum menyentuh notif Windows |
| `LyricsOffsetSeconds` | geser lirik ±detik | **memperbaiki keluhan lirik "loncat"** |
| `IslandVisibility`, `MusicAutoShow` | selalu / saat musik / sembunyi | mode "hanya saat musik" |
| `QuickHideMinutes` | sembunyi 10 menit lalu balik | tombol istirahat |
| `ShowInCaptures` | ikut/tidak ikut terekam screenshot | sembunyikan pill saat rekam demo |
| `MiniClock` | jam: waktu / tanggal / mati | kita selalu waktu+tanggal |

### P1 — sedang (≈10–14 jam)

| Kunci | Arti | Catatan |
|---|---|---|
| `MeetingMode`, `MeetingExclusions`, `MeetingCountdown` | mode rapat: pill mengecil, hitung mundur, app tertentu diabaikan | cocok dengan fitur rekam rapat kita |
| `ClipboardHistory` | riwayat tempel, bisa dipakai di kotak pill | "tempel transkrip ke pill" |
| `CalendarUrl` | langganan kalender (ICS) + `Agenda`, `Todos` | **Google Calendar bisa masuk** — nilai tinggi untuk app tugas |
| `Theme`, `ThemeMode`, `AccentColor`, `CustomThemeColors` | tema Aurora/manual + warna aksen | kesan "custom" untuk juri |
| `NetworkIndicator`, `BluetoothIndicator`, `DownloadActivity` | indikator kecil | ringan, tapi menambah kepadatan — pakai hemat |
| `RestoreHint` | petunjuk saat app dibuka kembali | kita punya `ResumeHint` belum |
| `OnboardingDone`, `SetupDone` | penanda onboarding | sudah kita punya |

### P2 — sengaja TIDAK diambil

| Kunci | Alasan |
|---|---|
| `Worship`, `PrayerReminder`, `Adzan*`, `RamadanCountdown` | ibadah — bukan wilayah aplikasi tugas; sensitif |
| `Water*` (pengingat minum) | gimmick, tak dinilai rubrik |
| `Robot*` (pet ala Coucou: mood, props, ikut kursor, warna mata) | menarik tapi nol poin AI Showcase; boros waktu |
| `Wallpaper*` (ganti wallpaper, selaras tema) | bukan tugas app |
| `PhoneToken`, `PhonePort`, `PhoneAddress` | kendali dari HP — wow factor tapi risiko besar & 2–3 hari |
| `ScreenTime`, `EyeBreak*` | kesehatan mata; bisa jadi 1 baris di Setting nanti |
| `WeatherEnabled`, `RainAlert`, `City` | butuh API cuaca, tak relevan |
| `TimerDetached`, `TimerX/Y` | timer terpisah; belum perlu |
| `AgentClaudeCode`, `AgentAntigravity`, `AgentPort` | memantau agen coding — menarik, tapi bukan inti LockIn |

Ringkas: **ambil 13 setelan P0**, pilih 4–5 dari P1. Sisanya buang.

---

## 3. AI Agent: kenapa "kurang optimal" dibanding versi web lama

Bandingkan berkas lama (`dbs-lockin-mvp/app/dashboard/ai-agent/page.tsx`, 20.349 byte) dengan
versi sekarang.

| Hal | Web lama | App sekarang | Akibat |
|---|---|---|---|
| Transkripsi | WebSocket Deepgram **nova-2** langsung dari browser, hasil muncul **sambil bicara** | rekam dulu → kirim ke `/api/stt` → transkrip muncul **setelah berhenti** | terasa "lambat/mati" |
| Kunci | `NEXT_PUBLIC_DEEPGRAM_API_KEY` ada di `.env.local` web | tidak ada di build desktop → dulu gagal total | sudah diperbaiki lewat server |
| Rapat online | `getDisplayMedia` (suara tab/sistem) | `getDisplayMedia` + loopback Electron | seri |
| Rapat offline | mic | mic | seri |
| **Dua sumber suara sekaligus** | tidak ada | tidak ada | **ini celah utama**: saat rapat online, mode "online" hanya menangkap suara peserta; suara kita sendiri hilang |
| Label pembicara | tidak ada | tidak ada | transkrip rapat 4 orang jadi satu blok |
| Ringkasan rapat | tidak ada | ada (`/api/meeting`) tapi hanya dari pill | app belum memakainya otomatis |

### Usul perbaikan AI Agent (berurutan)

1. **Transkrip nyaris-langsung** (2–3 jam): rekam per potongan 6 detik (stop-start MediaRecorder),
   tiap potongan di-POST ke `/api/stt`, hasilnya ditempel ke kotak pesan. Rasanya seperti live,
   tanpa membuka kunci Deepgram ke browser.
2. **Gabung mic + suara sistem** (2–3 jam): dua `getUserMedia`/`getDisplayMedia` → `AudioContext`
   → satu `MediaStreamDestination`. Satu tombol "Rapat online (mic + peserta)".
3. **Label pembicara** (3–4 jam): Deepgram `diarize=true` → "Pembicara 1/2/3" di transkrip.
4. **Ringkasan otomatis di app** (1 jam): setelah rekaman berhenti, panggil `/api/meeting`
   → ringkasan + transkrip masuk Notes, tampilkan di kartu hasil (bukan alert).
5. **Durasi + status** (30 menit): tampilkan `00:00` berjalan dan ukuran potongan.

---

## 4. Daftar kerja yang kusarankan (urutan eksekusi)

| # | Pekerjaan | Jam | Alasan urutan |
|---|---|---|---|
| 1 | Perbaiki ukuran jendela pill (bug 660 < 730) + tata letak lebar-pendek 560/680/820 | 4 | keluhan tester paling keras |
| 2 | P0 setelan: skala, alignment, tab order/hidden, hotkey custom, hide saat fullscreen, lyrics offset, quick hide | 6 | murah, langsung terasa "bisa diatur" |
| 3 | AI Agent: transkrip 6 detik + gabung mic & sistem + ringkasan otomatis | 6 | keluhan kedua |
| 4 | Notifikasi: hijau/merah sudah ada; tambah durasi & bisu per app | 2 | rapikan |
| 5 | Kalender ICS (Google Calendar) | 4 | fitur baru paling bernilai untuk app tugas |
| 6 | Label pembicara + durasi | 4 | nilai demo rapat |

Total ±26 jam. Kalau waktu mepet (submit 29 Nov), kerjakan 1–3 dulu (±16 jam).

---

## 5. Catatan teknis lain

- `settings.json` ReyLand disimpan **plain JSON di %APPDATA%** — pola ini bagus ditiru:
  setelan pill LockIn sekarang tersimpan di `localStorage` pill + kolom DB (`pillAktif`).
  Menyatukan semuanya ke satu `prefs.json` akan mempermudah Setting.
- ReyLand menyimpan lirik di cache `lyrics\<hash>.json` — kita belum punya cache;
  setiap ganti lagu memanggil lrclib lagi. Cache 7 hari akan menghemat kuota & lebih cepat.
- Hotkey ReyLand: `HotkeyModifiers: 6` + `HotkeyKey: 83` = Ctrl+Shift+S.
  Kita memakai `Control+Space`; keduanya sah, tapi pengguna harus bisa memilih.
- ReyLand punya 10 tab hub (Music, Today, Prayer, Shelf, Timer, Remind, Water, Capture, Controls, Style).
  Kita 3 tab. Menambah tab tanpa merapikan tinggi panel akan makin padat — karena itu poin 1 dulu.
