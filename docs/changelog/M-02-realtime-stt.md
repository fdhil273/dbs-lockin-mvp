# M-02 — Dukungan Transkripsi Streaming Real-Time & Konfigurasi WebSocket Aman

## Ringkasan Perubahan

Memperbarui `lib/stt.ts` dan `app/api/stt/route.ts` untuk mendukung konfigurasi streaming WebSocket Deepgram secara aman menggunakan token sementara (*ephemeral grant*) serta mengoptimalkan endpoint `POST /api/stt` untuk mode potongan cepat (*interim chunks*).

---

## Rincian Implementasi

### 1. `lib/stt.ts`
- **`createDeepgramEphemeralToken(ttlSeconds = 60)`**:
  - Meminta token akses sementara (`POST https://api.deepgram.com/v1/auth/grant`, TTL `10–60` detik, `redirect: "error"`, timeout `4000 ms`) menggunakan `DEEPGRAM_API_KEY` di server.
  - Kunci API asli `DEEPGRAM_API_KEY` tidak pernah dikirim ke browser.
- **Mode `interim` pada `transcribeWithDeepgram` & `transcribeAudioBuffer`**:
  - Saat `interim: true` dan `detailed: false`, parameter `utterances` dan `diarize` dilewati dengan timeout cepat (`20.000 ms`) agar latensi transkripsi potongan audio tetap rendah.

### 2. `app/api/stt/route.ts`
- **Endpoint Baru `GET /api/stt?mode=ws-config`**:
  - Mewajibkan sesi login (`getSessionUserId()` → `401` jika belum login) dan header `Cache-Control: no-store`.
  - Jika penyedia STT pengguna adalah `"deepgram"` dan token sementara `/v1/auth/grant` berhasil diterbitkan, mengembalikan `{ wsSupported: true, provider: "deepgram", wsUrl, subprotocol: ["bearer", token], expiresIn, language, fallbackChunkMs: 2000 }`.
  - Jika penyedia pengguna `"lokal"` / `"gemini"` atau pembuatan token sementara tidak tersedia, mengembalikan `{ wsSupported: false, provider, language, fallbackChunkMs: 2000 }` sehingga klien otomatis memakai pengiriman chunk per 2 detik.
- **Peningkatan `POST /api/stt`**:
  - Mendukung query `?interim=true|1`, `?detailed=true|1`, `?lang=id|en|multi`, dan `?provider=deepgram|gemini|lokal`.
  - Mendukung baik biner audio mentah maupun `multipart/form-data` (`audio` / `file`), dan mengembalikan `{ transcript, provider, duration, segments? }`.

---

## Hasil Verifikasi

| Pemeriksaan | Hasil |
| --- | --- |
| `npx eslint --max-warnings 0 lib/stt.ts lib/meeting-store.ts app/api/stt/route.ts app/api/meeting/route.ts "app/api/meeting/[id]/route.ts" app/api/meeting/live-qa/route.ts` | Exit `0` (0 galat, 0 peringatan) |
| `.\node_modules\.bin\tsc.cmd --noEmit` | Exit `0` |
| `npm run check:secrets` | Exit `0` |
