# M-07 — Tanya AI Tengah Rapat (*In-Meeting Live Q&A*) & Streaming STT Lebih Cepat (`M-02`)

## Ringkasan Perubahan

Menambahkan laci **Tanya AI Tengah Rapat** (*Live Q&A / Meeting Cheat Mode*) di `app/dashboard/ai-agent/page.tsx` agar pengguna dapat mengajukan pertanyaan kontekstual selama rekaman rapat berlangsung tanpa menghentikan perekam, sekaligus mempercepat pembaruan transkrip langsung melalui konfigurasi `GET /api/stt?mode=ws-config` (`M-02`).

---

## Rincian Implementasi

1. **Panel Tanya AI Tengah Rapat (`app/dashboard/ai-agent/page.tsx`)**:
   - Menambahkan tombol **Tanya AI / Ask AI** pada bilah rekaman aktif yang membuka laci kolapsibel tepat di atas kontrol transkrip tanpa mengganggu atau menghentikan `MediaRecorder`.
   - Menyediakan tombol pertanyaan cepat (*prompt chips*) seperti ringkasan poin utama, keputusan/tugas sejauh ini, serta kolom input bebas yang memanggil `POST /api/meeting/live-qa` dengan `{ question, liveTranscript, projectId, lang }`.
   - Menampilkan riwayat tanya-jawab instan, indikator memuat, penanganan galat, serta lencana **Sumber Rujukan (`sources`)** (`transcript`, `project`, `note`, `meeting`) yang digunakan AI.
   - Mendukung penutupan cepat dengan tombol `Escape`, dukungan tema Terang & Gelap (`dark:`), dwibahasa ID/EN (`useAppPrefs()`), dan atribut ARIA (`role="region"`, `aria-expanded`, `aria-label`).

2. **Streaming / Chunked Live STT Lebih Responsif (`M-02`)**:
   - Saat mulai merekam, `handleStartRecording` memanggil `GET /api/stt?mode=ws-config`.
   - Jika `wsSupported` aktif, klien membuka WebSocket langsung dengan token sementara Deepgram dan menampilkan lencana `Live WS`; bila koneksi WebSocket gagal atau `wsSupported` bernilai `false`, sistem otomatis menggunakan `fallbackChunkMs` (default `2000ms`, sebelumnya `6000ms`) dan mengirim segmen ke `POST /api/stt?lang=multi&interim=true` dengan lencana `2s STT` agar transkrip langsung muncul jauh lebih cepat.

---

## Hasil Verifikasi

| Pemeriksaan | Hasil |
| --- | --- |
| `npx eslint --max-warnings 0 components/NotulenPlayer.tsx app/dashboard/ai-agent/page.tsx` | Exit `0` (0 galat, 0 peringatan) |
| `.\node_modules\.bin\tsc.cmd --noEmit` | Exit `0` |
