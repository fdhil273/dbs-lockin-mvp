# M-06 — Penanda Momen Langsung (*Live Bookmarks*) & Sorotan Tangkapan Layar Slide

## Ringkasan Perubahan

Menambahkan fitur penandaan momen penting (*Live Bookmarks*) selama rapat direkam di `app/dashboard/ai-agent/page.tsx`, serta tampilan daftar sorotan (*highlights*), penambahan momen pada cap waktu pemutaran aktif, dan pratinjau tangkapan layar slide (*lightbox modal*) di `components/NotulenPlayer.tsx`.

---

## Rincian Implementasi

1. **Penanda Momen Langsung Saat Merekam (`app/dashboard/ai-agent/page.tsx`)**:
   - Saat rekaman aktif, menampilkan bilah penanda cepat dengan tombol kategori **`Decision` (Keputusan)**, **`Action` (Tindakan)**, dan **`Important` (Penting)** beserta kolom catatan singkat opsional.
   - Setiap penanda mencatat `{ id, sec, tag, note }` berdasarkan waktu berjalan rapat dan menampilkannya sebagai *chip* ringkas ber-cap waktu (`[MM:SS]`) yang dapat dihapus sebelum disimpan.
   - Segera setelah `POST /api/meeting` selesai menyimpan notulen, daftar penanda otomatis disinkronkan ke `PATCH /api/meeting/[id]` (`{ highlights }`) sehingga langsung muncul pada pemutar notulen.

2. **Daftar Sorotan, Tambah Momen & Modal Tangkapan Layar Slide (`components/NotulenPlayer.tsx`)**:
   - Menampilkan bagian **Momen Penting & Sorotan** terurut kronologis (`record.highlights`) lengkap dengan tombol cap waktu `[MM:SS]` yang langsung melompatkan pemutar audio ke momen tersebut, lencana kategori berwarna (`Decision`, `Action`, `Important`, `Highlight`), catatan, dan tombol hapus (`PATCH` `{ action: "remove_highlight" }`).
   - Menyediakan tombol cepat **Tandai** untuk menambahkan momen pada posisi pemutaran audio saat ini (`PATCH /api/meeting/[id]` `{ action: "add_highlight", sec, tag, note, imageDataUrl? }`) termasuk opsi melampirkan gambar slide PNG/JPEG (maksimal `3 MB`).
   - Menampilkan *thumbnail* tangkapan layar slide (`imagePath`) yang dapat diklik untuk membuka modal perbesaran (*lightbox*) dengan penutupan via tombol `Escape` maupun klik pada latar (*backdrop*).
   - Seluruh komponen mendukung tema Terang & Gelap (`dark:`), dwibahasa ID/EN (`useAppPrefs()`), serta label aksesibilitas (`aria-label`, `role="dialog"`, `aria-modal`).

---

## Hasil Verifikasi

| Pemeriksaan | Hasil |
| --- | --- |
| `npx eslint --max-warnings 0 components/NotulenPlayer.tsx app/dashboard/ai-agent/page.tsx` | Exit `0` (0 galat, 0 peringatan) |
| `.\node_modules\.bin\tsc.cmd --noEmit` | Exit `0` |
