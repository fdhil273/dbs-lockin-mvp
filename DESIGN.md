---
version: alpha
name: LockIn Warm Paper
description: Struktur editorial Notion di atas kanvas kertas krem, dengan oranye marker Superr sebagai satu-satunya aksen hangat.
colors:
  primary: "#334EAC"
  accent: "#FF6F1E"
  accent-deep: "#B4440A"
  canvas: "#FDFBF9"
  surface: "#FFFFFF"
  tint: "#F7EFE9"
  ink: "#2B1A07"
  muted: "#6B625B"
typography:
  display:
    fontFamily: Inter
    fontSize: 72px
    fontWeight: 700
    lineHeight: 1.04
    letterSpacing: "-2px"
  display-sm:
    fontFamily: Inter
    fontSize: 48px
    fontWeight: 700
    lineHeight: 1.08
    letterSpacing: "-1.4px"
  heading:
    fontFamily: Inter
    fontSize: 40px
    fontWeight: 700
    lineHeight: 1.15
    letterSpacing: "-1px"
  subheading:
    fontFamily: Inter
    fontSize: 22px
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: "-0.24px"
  body:
    fontFamily: Inter
    fontSize: 16px
    fontWeight: 400
    lineHeight: 1.5
  caption:
    fontFamily: Inter
    fontSize: 12px
    fontWeight: 500
    lineHeight: 1.33
    letterSpacing: "0.12px"
rounded:
  sm: 4px
  md: 8px
  lg: 12px
  pill: 9999px
spacing:
  xs: 4px
  sm: 8px
  md: 16px
  lg: 24px
  xl: 48px
  section: 80px
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.surface}"
    rounded: "{rounded.md}"
    padding: 12px
    typography: "{typography.body}"
  button-primary-hover:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.surface}"
    rounded: "{rounded.md}"
    padding: 12px
  button-ghost:
    backgroundColor: "{colors.tint}"
    textColor: "{colors.accent-deep}"
    rounded: "{rounded.md}"
    padding: 12px
    typography: "{typography.body}"
  nav-link:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.muted}"
    rounded: "{rounded.md}"
    padding: 12px
    typography: "{typography.body}"
  card:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.lg}"
    padding: 24px
    typography: "{typography.body}"
  card-accent:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.ink}"
    rounded: "{rounded.lg}"
    padding: 24px
    typography: "{typography.subheading}"
  card-dark:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.surface}"
    rounded: "{rounded.lg}"
    padding: 24px
    typography: "{typography.body}"
  hero-highlight-pill:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.ink}"
    rounded: "{rounded.pill}"
    padding: 8px
    typography: "{typography.display-sm}"
  pill-tag:
    backgroundColor: "{colors.tint}"
    textColor: "{colors.accent-deep}"
    rounded: "{rounded.pill}"
    padding: 4px
    typography: "{typography.caption}"
  section-header:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.ink}"
    typography: "{typography.heading}"
---

## Overview

LockIn meminjam dua hal dari dua tempat: **kerangka** dari Notion — kertas hangat, border setipis rambut, radius 12px, tipografi display besar dengan tracking negatif, dan tepat satu tombol biru terisi per layar. **Suasana** dari Superr — krem kertas, oranye marker yang seperti belum ditutup, dan aksen yang ditempel seperti stiker, bukan diwarnai rata.

Hasilnya terasa seperti buku catatan yang rapi, bukan dashboard korporat. Kanvasnya hangat, kartunya putih bersih di atasnya, dan warna hanya muncul sebagai tanda baca: satu pill oranye di tengah judul, satu tombol biru untuk aksi utama, sisanya hitam-putih dengan alpha.

Aturan yang menahan agar tidak jadi ramai: **tidak ada gradient, tidak ada bayangan di kartu konten, tidak ada dua tombol berwarna dalam satu layar.** Kedalaman datang dari perbedaan kanvas krem dan kartu putih, bukan dari blur atau glow.

## Colors

- **Primary (#334EAC):** satu-satunya tombol terisi. Aksi utama per layar. Warna brand LockIn yang sudah dipakai dashboard, jadi landing dan aplikasi tidak terasa dua produk.
- **Accent (#FF6F1E):** "marker orange" Superr. Dipakai untuk pill highlight di judul, garis bawah kata penting, dan kartu fitur yang ingin ditonjolkan. Bukan untuk tombol — kalau oranye jadi tombol, biru kehilangan statusnya sebagai satu-satunya aksi.
- **Accent-deep (#B4440A):** oranye yang lebih berat untuk teks di atas tint krem, supaya kontras teks tetap lolos WCAG.
- **Canvas (#FDFBF9):** krem kertas untuk seluruh halaman. Bukan putih — putih adalah tanda "di atas halaman".
- **Surface (#FFFFFF):** kartu, panel, mockup produk.
- **Tint (#F7EFE9):** lapisan krem kedua, sedikit lebih hangat, untuk ghost button dan badge.
- **Ink (#2B1A07):** coklat hampir hitam untuk judul. Lebih hangat dari hitam murni di atas krem.
- **Muted (#6B625B):** teks sekunder, deskripsi, label. Hierarki dibangun dengan alpha, bukan warna baru.
- **Border (rgba(0,0,0,0.08)):** garis rambut pemisah kartu dan section. Pengganti bayangan.

## Typography

Inter untuk semuanya — pengganti terdekat NotionInter. Satu keluarga, beberapa peran: display 72px untuk judul hero, heading 40px untuk judul section, subheading 22px untuk judul kartu fitur, body 16px untuk isi, caption 12px huruf besar berspasi lebar untuk label.

Aturan tracking: **display selalu negatif** (-2px di 72px). Body tidak pernah diberi tracking negatif. Huruf besar hanya untuk caption dan badge, tidak untuk judul — judul berteriak lewat ukuran dan berat, bukan lewat kapital.

## Layout

Maksimal 1200px, di tengah, jarak antar section 80px. Hero adalah tumpukan tengah: judul dua baris dengan satu kata dibungkus pill oranye, subjudul, satu baris CTA (biru terisi + ghost), lalu mockup produk besar. Section di bawahnya bergantian kanvas krem dan putih, dipisah garis rambut 1px.

Blok fitur memakai dua kolom: teks di satu sisi, panel berwarna di sisi lain, selang-seling kiri-kanan. Panel berwarna itu yang memberi variasi — bukan gradient.

## Elevation & Depth

Hampir tidak ada. Kartu konten memakai garis rambut, bukan bayangan. Bayangan hanya untuk dua hal: navbar sticky (`0 1px 3px rgba(0,0,0,0.03)`) dan mockup produk (`0 4px 12px rgba(0,0,0,0.10)`). Tidak ada glow, tidak ada blur besar di belakang hero.

## Shapes

Dua bentuk saja: kartu radius 12px, dan pill radius penuh. Tombol 8px, input 8px, badge kecil 4px. Tidak boleh ada radius 20px ke atas untuk kotak konten — begitu melewati 12px, bentuknya berhenti terasa seperti kertas dan mulai terasa seperti aplikasi mobile generik.

## Components

- **button-primary** — biru terisi, satu per layar. `button-primary-hover` menggelap ke ink.
- **button-ghost** — latar tint krem, teks accent-deep. Pasangan sekunder dari primary.
- **nav-link** — teks muted, naik ke ink saat hover. Tidak pernah bergaris bawah.
- **card** — putih, radius 12px, garis rambut, tanpa bayangan.
- **card-accent** — panel oranye penuh untuk blok fitur unggulan.
- **card-dark** — panel ink untuk menginversi satu blok dan menghentikan mata.
- **hero-highlight-pill** — oranye dengan teks ink, membungkus satu kata di judul hero.
- **pill-tag** — badge status kecil di atas tint krem.
- **section-header** — heading 40px ink, selalu diikuti satu baris muted.

## Do's and Don'ts

**Do**

- Pakai krem `#FDFBF9` sebagai latar halaman dan putih `#FFFFFF` untuk kartu — jangan dibalik.
- Simpan `#334EAC` untuk satu aksi utama per layar; aksi lain ghost atau teks.
- Beri tracking negatif pada semua ukuran display; body tetap normal.
- Pisahkan kartu dengan garis 1px `rgba(0,0,0,0.08)`, bukan bayangan.
- Pakai oranye untuk menandai satu hal per layar: satu kata di judul, atau satu panel.
- Jaga transisi di 200ms ease.

**Don't**

- Jangan pakai gradient atau glow blur di belakang hero.
- Jangan beri bayangan pada kartu konten.
- Jangan pakai dua warna tombol terisi dalam satu tampilan.
- Jangan pakai oranye untuk tombol aksi — oranye adalah penanda, bukan aksi.
- Jangan pakai radius di atas 12px untuk kotak konten.
- Jangan pakai huruf kapital semua untuk judul besar.
