# Spesifikasi Pill — untuk membangun ulang UI (handoff)

Dokumen ini untuk agen/dev yang membangun ulang `electron/pill.html`.
**Desain acuan:** `docs/design/*.png` (ekspor Figma, kanvas 3023×1889).
**Skala:** desain → CSS = **÷ 2.1** (panel 1010 px → 481 px; kita pakai 475 px karena diminta lebih kecil 6 px).

---

## 1. Kontrak yang TIDAK boleh diubah

`pill.html` dimuat Electron dengan `contextIsolation: true, sandbox: true`, dan hanya boleh bicara ke main process lewat `window.lockin.*` (lihat `electron/preload.js`):

```js
window.lockin.toggle(next)        // buka/tutup pill
window.lockin.data()              // ringkasan hari ini (tugas, telat, acara)
window.lockin.month("2026-11")    // data kalender sebulan
window.lockin.create({...})       // buat tugas/acara
window.lockin.task({id,status}) / .task({id}, "DELETE")
window.lockin.notif(tandaiBaca)   // daftar notifikasi
window.lockin.ask(teks)           // teks → AI
window.lockin.meeting({audio})    // kirim audio rapat
window.lockin.prefs() / setPrefs(obj) / onPrefs(cb) / onState(cb)
window.lockin.speak() / hover(bool) / istirahat(menit)
window.lockin.sembunyikan() / quit() / open(route)
window.lockin.media(aksi)         // prev|play|next
window.lockin.view(nama)          // kalender|agent|meeting|kontrol → ubah tinggi window
window.lockin.aksi(nama, nilai)   // kunci|wifi|bt|terang|volume|settings
```

**Larangan:**
- Jangan pakai CDN, font eksternal, atau `eval` — CSP pill: `default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src 'self' data:`.
- Jangan hapus `id` yang dipakai JS: `island, capTime, capLagu, capBadge, capPct, capBatFill, dateNow, calLabel, calPrev, calNext, calMain, tglHari, daftar, btnTambah2, hasil, talk, talkTeks, aiText, aiKirim, navAgent, navMeeting, navKalender, navKontrol, navMusik, sideSetel, sideBuka, kartuOnline, kartuOffline, tileWifi, tileBt, tileGelap, btnSenyap, btnNight, btnHemat, btnWarna, btnKunci, volFill, terangFill, terangNilai, miniMusik, miniJudul, musik, musikLagu, notifN, btnTambah, btnBulan, btnNotif, btnRapat, btnRead, setelPanel, ovBulan, ovBuat, ovRapat, ovNotif, strip, clock, close, btnSetel`.
- Semua teks dari server wajib lewat `esc()` sebelum masuk `innerHTML`.

## 2. Ukuran & token

| Hal | Nilai |
|---|---|
| Island tertutup | **207×27**, radius 18, `#000`, shadow `0 8 20 rgba(0,0,0,.28)` |
| Musik ringkas | **326×42**, radius 21 (lebar window ikut) |
| Panel kalender | **475×275**, radius 36, border 2px `#414545` |
| Panel agent / meeting | 475×**190** |
| Panel kontrol | 475×**217** |
| Warna | teks `#f8f8f8`, sekunder `#a9a9a9`/`#b2b2b2`, aksen teal `#a5f0f5`, aktif `#203d41` + border `#4d797c`, kartu `#121212`/`#0f0f0f`, garis `#292929`/`#343434`/`#272727` |
| Chip kuadran | Q1 `#201615`/`#f3a69d` · Q2 `#112123`/`#90d2d4` · Q3 `#211d15`/`#e5c38b` · Q4 `#1a1a1a`/`#9a9a9a` |
| Font | Inter / Segoe UI; kalender tanggal 11.5px, judul tanggal 13.5px, baris tugas 11.5px, nav 11.5px |
| Ikon | `electron/assets/figma/*.svg` (10 ikon asli dari Figma) |

## 3. Koordinat per tampilan (CSS px, dibulatkan dari Figma ÷ 2.1)

**Kalender** (`Kalender with task.png`, panel 1010×590 → 475×275)
- judul tanggal `(32, 8)` 13.5px
- `‹ (23,30)` · label bulan `(69,30)` · `› (196,30)`
- nama hari y≈56, x = 24 + 28.5·(0..6)
- tanggal: 6 baris, y mulai 77, jarak 26.4; sel 24×21 radius 9; terpilih = bg `#18373b` + border 1.5px teal
- pemisah vertikal x=222, y 36–227
- kanan: `Hari ini` (233,24) · ringkasan agenda (233,44) · `Tugas` (233,94) · daftar baris 22px · kotak tambah (233,204) 226×27 radius 10

**Musik** (`Musik.png`, 1010×620 → 475×295): sampul 52×52, judul 13.5px, 3 baris lirik (aktif 18px putih, tetangga 17px `#919191`), progress 210×4, kontrol 33/43/33, volume 80×4

**Musik ringkas** (`Musik ringkas.png`, 688×88 → 326×42): sampul 26×26 radius 6, judul 13px, equalizer 4 batang 2.4px `#19b6e5`

**Agent** (`agent.png`, 1010×400 → 475×190): cincin 116px di tengah (muka 101px, ikon mic 17×21, teks "Siap" 12px), nav y≈150

**Meeting** (`Transkrip Meeting.png`, 1010×400 → 475×190): judul (90,11) 13.5px; kartu Online (27,34) & Offline (242,34) 206×106 radius 18

**Kontrol** (`Kontrol panel.png`, 1010×455 → 475×217): Wi-Fi (14,12) 214×48; Bluetooth (236,12) 103×48; Mode gelap (346,12) 109×48; 5 tombol 83×45 y=66 x=12/101/190/279/368; slider volume (12,119) & kecerahan (236,119) 214×38; nav y≈180

**Notifikasi** (`notifikasi.png`, 620×112 → 295×53): avatar 36×36, nama 90px, waktu kanan, isi pesan 10.5px

**Nav** (semua panel): 362×32, radius 17, bg `#121212`, border 1px `#343434`; tab ikon 31×26 radius 13; tab aktif **lebar (flex 1)** dengan ikon + label, bg `#203d41` + border 1.5px `#4d797c`. Urutan: Agent · Meeting · **Kalender** · Kontrol (+ Musik hanya saat `body.music`).

## 4. Perilaku

- Island tertutup: jam + `%` + baterai (`navigator.getBattery`), badge notifikasi bila ada tugas telat.
- Hover island 400 ms → buka panel. Klik di luar/tutup → `toggle(false)`; app tetap hidup.
- Tab memanggil `window.lockin.view(nama)` supaya tinggi window ikut berubah.
- Musik main → `body.music`; panel tertutup berubah jadi musik ringkas; tab Musik muncul.
- Kontrol: Wi-Fi/Bluetooth lewat `aksi("wifi"|"bt")`; bila gagal, buka `ms-settings:*`. Kunci = `LockWorkStation`. Terang = WMI. Volume = tombol media. Night light / Hemat / Ambil warna / Mode gelap → Settings.

## 5. Cara memverifikasi (wajib, tanpa mata)

```bash
cd E:\WAICY_LockIn
node_modules/.bin/electron electron/shot.js --open     # harus cetak "luber":0
node_modules/.bin/electron electron/shot.js            # island tertutup: 207x27
```
Lalu bandingkan piksel dengan desain (skrip di bawah). Tinta total desain **8.5%**, kolom kiri **8.7%**, kanan **8.3%**, nav **10.0%**.

```python
from PIL import Image; import numpy as np
def m(p,l):
    a=np.asarray(Image.open(p).convert("L")).astype(float); ink=a>60
    print(l, round(ink.mean()*100,1), round(ink[:,:int(475*.47)].mean()*100,1), round(ink[:,int(475*.52):].mean()*100,1))
m("docs/design/panel-css.png","acuan"); m("sync/pill-shot.png","hasil")
```

Build & pasang: lihat skill `lockin-desktop-release` (5 langkah).
