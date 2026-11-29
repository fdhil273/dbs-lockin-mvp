# M-08 — Gaya MoM Kustom & Kalkulasi Porsi Bicara (Speaker Occupancy)

## Ringkasan Perubahan

Menambahkan dukungan pilihan gaya *Minutes of Meeting* (**MoM Styles**) pada generator notulen (`app/api/meeting/route.ts`), fungsi deterministik `computeSpeakerOccupancy` di `lib/meeting-store.ts`, serta pencatatan metadata gaya MoM dan persentase bicara per pembicara.

---

## Rincian Implementasi

### 1. Preset Gaya MoM (`lib/meeting-store.ts` & `app/api/meeting/route.ts`)
- Mendefinisikan `VALID_MOM_STYLES = ["formal", "executive", "standup", "lecture", "brief"]` dan `normalizeMomStyle(raw)` dengan default `"formal"`.
- Fungsi `getMomStyleSpec(style, lang)` menyesuaikan format bagian dan instruksi prompt AI dalam Bahasa Indonesia maupun Bahasa Inggris:
  - **`formal`**: Ringkasan, Poin Penting, Keputusan.
  - **`executive`**: Ringkasan Eksekutif (maks 3 poin), Dampak & Risiko, Keputusan Kunci.
  - **`standup`**: Selesai / Kemajuan, Rencana Berikutnya, Hambatan (*Blockers*).
  - **`lecture`**: Topik Utama, Konsep & Penjelasan Penting, Pertanyaan / Tugas Belajar.
  - **`brief`**: Ringkasan TL;DR super padat + maksimal 4 intisari.

### 2. Kalkulasi Porsi Bicara (`computeSpeakerOccupancy` di `lib/meeting-store.ts`)
- Mengekspor `computeSpeakerOccupancy(segments, speakerLabels?)` yang menghitung secara deterministik untuk setiap pembicara:
  - `speaker`: kunci ID pembicara (`"0"`, `"1"`, dst.)
  - `label`: nama pembicara hasil resolusi `speakerLabels` atau fallback `Speaker N`
  - `seconds`: total durasi bicara (dibulatkan 2 desimal)
  - `words`: total kata terucap
  - `percent`: persentase porsi bicara berdasarkan durasi (atau jumlah kata jika durasi segmen 0), diurutkan dari kontributor terbesar.
- Otomatis dihitung ulang saat `speakerLabels`, `segments`, atau transkrip diperbarui melalui `PATCH /api/meeting/[id]`, dan disimpan pada `NotulenRecord.occupancy` serta `Meeting.occupancyJson`.

---

## Hasil Verifikasi

| Pemeriksaan | Hasil |
| --- | --- |
| `npx eslint --max-warnings 0 lib/stt.ts lib/meeting-store.ts app/api/stt/route.ts app/api/meeting/route.ts "app/api/meeting/[id]/route.ts" app/api/meeting/live-qa/route.ts` | Exit `0` (0 galat, 0 peringatan) |
| `.\node_modules\.bin\tsc.cmd --noEmit` | Exit `0` |
| `npm run check:secrets` | Exit `0` |
