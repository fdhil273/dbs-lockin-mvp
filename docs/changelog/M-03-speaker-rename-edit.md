# M-03 — Penamaan Ulang Pembicara, Penyuntingan Notulen, Sorotan & Ekspor Multi-Format

## Ringkasan Perubahan

Memperluas endpoint `app/api/meeting/[id]/route.ts` dengan dukungan penuh CRUD notulen tunggal (`GET`, `PATCH`, `POST`, `DELETE`), penamaan ulang pembicara (*speaker labels*), penyuntingan transkrip/ringkasan, sorotan momen (*highlights*) beserta tangkapan layar slide, tautan berbagi publik, serta ekspor ke Markdown, SRT, VTT, JSON, dan Google Docs.

---

## Rincian Implementasi (`app/api/meeting/[id]/route.ts` & `lib/meeting-store.ts`)

1. **Otorisasi Akses Rapat (`loadAuthorizedMeeting`)**:
   - Memerlukan sesi login (`401`) dan memvalidasi ID rapat dengan `sanitizeMeetingId` (`400`).
   - Memeriksa kepemilikan (`ownerId === userId`) serta keanggotaan proyek terkait (`assertProjectAccess` untuk baca, `assertProjectEditor` untuk ubah, `assertProjectOwner` / pemilik rapat untuk hapus).
2. **`GET /api/meeting/[id]`**:
   - Mengembalikan DTO notulen lengkap (`toPublicMeetingDto`) beserta `shareUrl` jika berbagi publik aktif.
   - Mendukung `?export=md | srt | vtt | json` dengan header `Content-Disposition: attachment` dan label pembicara yang sudah diganti (`resolveSpeakerLabel`). Format SRT memakai `HH:MM:SS,mmm` dan WebVTT memakai `WEBVTT` + `HH:MM:SS.mmm`.
   - Mendukung `?highlightImage=<fileName>` untuk menyajikan gambar sorotan PNG/JPEG secara privat setelah pemeriksaan akses dan validasi nama file ketat.
3. **`PATCH /api/meeting/[id]`**:
   - Memungkinkan perubahan `title`, `speakerLabels`, `transcriptText`/`transcript`, `segments`, `summaryMarkdown`/`summary`, `momStyle`, `projectId`, `highlights`, dan `shareEnabled` (otomatis membuat `shareToken` acak kriptografis 18 byte URL-safe bila belum ada).
   - Mendukung `{ action: "add_highlight", sec, tag, note, imageDataUrl? }`: memvalidasi data URL PNG/JPEG maksimal `3 MB` beserta *magic bytes* (`PNG`/`JPEG`), lalu menyimpan berkas secara aman di `<LOCAL_UPLOADS_DIR>/meetings/`. Juga mendukung `{ action: "remove_highlight", highlightId }`.
   - Menghitung ulang `occupancy` secara otomatis via `computeSpeakerOccupancy` dan menyinkronkan JSON lokal, tabel `Meeting` PostgreSQL, serta baris `Note` tertaut.
4. **`POST /api/meeting/[id]` (`{ action: "export_gdocs" }`)**:
   - Mengekspor notulen terformat ke Google Docs melalui `exportMarkdownToGoogleDoc` (`lib/google-workspace.ts`), mencatat `DOC_EXPORT` ke `UsageLedger`, dan mengembalikan `{ fileId, webViewLink, previewUrl }`.
5. **`DELETE /api/meeting/[id]`**:
   - Menghapus baris `Meeting` di PostgreSQL dan membersihkan berkas lokal (`.json`, audio, serta gambar sorotan) via `deleteLocalMeetingFiles`.

---

## Hasil Verifikasi

| Pemeriksaan | Hasil |
| --- | --- |
| `npx eslint --max-warnings 0 lib/stt.ts lib/meeting-store.ts app/api/stt/route.ts app/api/meeting/route.ts "app/api/meeting/[id]/route.ts" app/api/meeting/live-qa/route.ts` | Exit `0` (0 galat, 0 peringatan) |
| `.\node_modules\.bin\tsc.cmd --noEmit` | Exit `0` |
| `npm run check:secrets` | Exit `0` |
