# M-01 — Ringkasan Rapat Map-Reduce untuk Transkrip Panjang

## Ringkasan Perubahan

Menghapus pemotongan transkrip pada 12.000 karakter di `app/api/meeting/route.ts` dan menggantinya dengan alur **Map-Reduce** otomatis agar rekaman rapat berdurasi panjang (30+ menit) tetap diringkas secara menyeluruh tanpa kehilangan poin penting, keputusan, tugas, maupun jadwal.

---

## Rincian Implementasi (`app/api/meeting/route.ts`)

1. **Pemilihan Jalur Adaptif (`runMeetingSummarization`)**:
   - Jika panjang transkrip `<= 12.000` karakter (`SINGLE_PASS_MAX_CHARS`), ringkasan tetap dijalankan dalam satu kali panggilan AI (*single-pass*) dengan `buildSinglePassPrompt`.
   - Jika panjang transkrip `> 12.000` karakter, pipeline otomatis beralih ke alur **Map-Reduce**.
2. **Pemecahan Transkrip dengan Overlap (`splitTranscriptIntoChunks`)**:
   - Memecah transkrip menjadi potongan sekitar `10.000` karakter (`CHUNK_TARGET_CHARS`) dengan *overlap* `500` karakter (`CHUNK_OVERLAP_CHARS`).
   - Pemilihan titik potong memprioritaskan batas baris baru (`\n`), akhir kalimat (`. `, `? `, `! `), atau spasi agar konteks kalimat tidak terpotong di tengah kata.
3. **Fase Map Paralel Terbatas (`runWithConcurrency`, `buildMapChunkPrompt`)**:
   - Setiap potongan diringkas secara paralel dengan batas konkurensi maksimal `3` panggilan bersamaan (`MAP_CONCURRENCY = 3`).
   - Tiap potongan menghasilkan `sectionSummary`, `keyPoints[]`, `decisions[]`, `tasks[]`, dan `events[]`.
4. **Fase Reduce & Deduplikasi (`buildReducePrompt`, `deduplicateRawTasks`, `deduplicateRawEvents`)**:
   - Menggabungkan seluruh hasil parsial dari fase Map menjadi satu JSON final yang menyatu (`title`, `summaryMarkdown`, `tasks[]` hingga `25` item, dan `events[]` hingga `15` item).
   - Dilengkapi *fallback* penggabungan deterministik apabila respons Reduce gagal diparsing, serta pencatatan pemakaian `MEETING_SUMMARY` ke `UsageLedger` via `recordUsage`.

---

## Hasil Verifikasi

| Pemeriksaan | Hasil |
| --- | --- |
| `npx eslint --max-warnings 0 lib/stt.ts lib/meeting-store.ts app/api/stt/route.ts app/api/meeting/route.ts "app/api/meeting/[id]/route.ts" app/api/meeting/live-qa/route.ts` | Exit `0` (0 galat, 0 peringatan) |
| `.\node_modules\.bin\tsc.cmd --noEmit` | Exit `0` |
| `npm run check:secrets` | Exit `0` |
