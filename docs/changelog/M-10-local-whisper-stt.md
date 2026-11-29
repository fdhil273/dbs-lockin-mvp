# M-10 — Dukungan BYO Local Whisper STT & Pencatatan Buku Besar Pemakaian

## Ringkasan Perubahan

Menambahkan dukungan penyedia transkripsi lokal berbasis server Whisper OpenAI-compatible (**BYO Local Whisper**, `sttProvider === "lokal"`) di `lib/stt.ts` dan `app/api/stt/route.ts`, lengkap dengan validasi SSRF, pemetaan segmen/kata `verbose_json`, *fallback* otomatis, dan pencatatan durasi STT (`STT_SECONDS`) ke `UsageLedger`.

---

## Rincian Implementasi

### 1. `lib/stt.ts`
- **Pembacaan Konfigurasi Pengguna (`resolveUserSttConfig`)**:
  - Membaca `sttProvider` (`"deepgram" | "gemini" | "lokal"`), `sttBaseUrl`, dan `sttModel` dari tabel `User` di PostgreSQL.
- **Klien Whisper Lokal Aman (`transcribeWithLocalWhisper`)**:
  - Memvalidasi `sttBaseUrl` dan mengirim permintaan menggunakan `fetchAiAman(..., "/v1/audio/transcriptions", ..., { izinkanLokal: true, timeoutMs: 90000 })` dari `lib/ai-url.ts` (penjaga SSRF yang mengizinkan `localhost`/`127.0.0.1` lokal untuk Whisper pengguna sambil memblokir jaringan privat lain, *link-local*/metadata cloud, dan *redirect*).
  - Mengirim `multipart/form-data` berisi `file`, `model`, `response_format: "verbose_json"`, serta `language` (`id` atau `en` bila spesifik).
  - Memetakan `segments`, `words`, dan `speaker` dari respons Whisper ke struktur `NotulenSegment[]` & `NotulenWord[]` secara akurat, dengan *fallback* proporsional bila server Whisper tidak menyertakan stempel kata.
- **Orkestrasi & Pencatatan Penggunaan (`transcribeAudioBuffer`)**:
  - Mendukung opsi `sttProvider`, `sttBaseUrl`, `sttModel`, `allowFallback`, `interim`, dan `durationHintSec`.
  - Apabila `"lokal"` gagal atau belum dikonfigurasi (dan `allowFallback !== false`), otomatis beralih ke Deepgram `nova-3` lalu Gemini multimodal.
  - Menghitung durasi audio dan mencatat unit `STT_SECONDS` melalui `recordUsage({ userId, category: "STT_SECONDS", provider, units })` (di mana `provider === "lokal"` otomatis ditandai `isLocalExempt = true`).

### 2. `app/api/stt/route.ts`
- Memastikan pengguna dengan konfigurasi `sttProvider === "lokal"` dan `sttBaseUrl` aktif tetap dapat melakukan transkripsi meskipun `DEEPGRAM_API_KEY` dan `GEMINI_API_KEY` tidak diisi.
- Meneruskan `userId` serta konfigurasi STT pengguna ke `transcribeAudioBuffer`.

---

## Hasil Verifikasi

| Pemeriksaan | Hasil |
| --- | --- |
| `npx eslint --max-warnings 0 lib/stt.ts lib/meeting-store.ts app/api/stt/route.ts app/api/meeting/route.ts "app/api/meeting/[id]/route.ts" app/api/meeting/live-qa/route.ts` | Exit `0` (0 galat, 0 peringatan) |
| `.\node_modules\.bin\tsc.cmd --noEmit` | Exit `0` |
| `npm run check:secrets` | Exit `0` |
