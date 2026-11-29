# M-12 & §4.3 — Server MCP Streamable HTTP, Webhook HMAC-SHA256 & API Token/Usage

## Ringkasan Perubahan

Mengimplementasikan infrastruktur integrasi eksternal yang aman terhadap SSRF dan kebocoran rahasia: pengirim webhook keluar bertanda tangan HMAC-SHA256 (`lib/webhooks.ts`), API manajemen webhook, API token personal, dan ringkasan pemakaian (`app/api/webhooks/route.ts`), serta server Model Context Protocol (MCP) berbasis Streamable HTTP JSON-RPC 2.0 (`app/api/mcp/route.ts`).

---

## Rincian Implementasi

### 1. Pengirim Webhook Aman SSRF & Tanda Tangan HMAC (`lib/webhooks.ts`)
- Mengekspor `validateWebhookUrl(rawUrl)` dan `dispatchWebhookEvent(userId, event, payload)`.
- **Proteksi SSRF ketat**:
  - Mewajibkan skema `https://` serta melarang kredensial tertanam (`username`/`password`) dan hostname lokal/internal (`localhost`, `*.local`, `*.internal`, `metadata.*`).
  - Memeriksa IP literal dan seluruh hasil resolusi DNS (`dns.promises.lookup(..., { all: true, verbatim: true })`) untuk memblokir rentang privat/loopback/link-local/metadata/CGNAT/ULA/reserved: `0.0.0.0/8`, `10.0.0.0/8`, `127.0.0.0/8`, `169.254.0.0/16`, `172.16.0.0/12`, `192.168.0.0/16`, `100.64.0.0/10`, `198.18.0.0/15`, multicast `>=224.0.0.0`, `::`, `::1`, `fc00::/7`, `fe80::/10`, `ff00::/8`, serta IPv4-mapped/compatible/NAT64/6to4 (`::ffff:*`, `64:ff9b::/96`, `2002::/16`).
  - Memvalidasi ulang URL & DNS pada saat pengiriman (*anti DNS-rebinding TOCTOU*).
- **Pengiriman aman**:
  - Menandatangani body JSON menggunakan `HMAC-SHA256` dengan header `X-LockIn-Signature: sha256=...`, `X-LockIn-Event`, dan `X-LockIn-Timestamp`.
  - Menggunakan `redirect: "error"` dan `AbortSignal.timeout(6000)`, serta tidak pernah melempar pengecualian atau membocorkan `secret`.

### 2. API Manajemen Webhook, API Token & Ringkasan Pemakaian (`app/api/webhooks/route.ts`)
- Seluruh method (`GET`, `POST`, `PATCH`, `DELETE`) mewajibkan sesi aktif melalui `getSessionUserId()` (`401` jika belum login) dan mengirim header `Cache-Control: no-store, private`.
- **`GET`**: mengembalikan `{ webhooks, tokens, usage }` dari `getUsageSummary(userId)` tanpa pernah memilih atau mengembalikan nilai mentah `secret` maupun `tokenHash`.
- **`POST`**:
  - `action: "create_token"`: menghasilkan token acak 32-byte berawalan `lck_...`, menyimpan hash SHA-256 ke `ApiToken.tokenHash`, mengembalikan `plainToken` **satu kali** saat pembuatan, serta memvalidasi `scopes` (`read`, `write`).
  - `action: "create_webhook"`: memvalidasi URL via `validateWebhookUrl` (`https:` + anti-SSRF), memvalidasi daftar `events`, dan menyimpan rahasia acak `whsec_...` (dikembalikan satu kali pada respons pembuatan `signingSecret`).
- **`PATCH`**: mengubah status aktif (`enabled`) endpoint webhook milik pengguna secara terotentikasi.
- **`DELETE`**: menghapus webhook atau API token milik `userId` yang sah (mendukung body JSON maupun query params `?id=...&type=...`).

### 3. Server MCP Streamable HTTP (`app/api/mcp/route.ts`)
- Mendukung JSON-RPC 2.0 `POST` untuk `initialize`, `ping`, `notifications/*` (`202`), `tools/list`, dan `tools/call` (plus `GET` yang mengembalikan `405` setelah otentikasi / `401` bila tanpa otorisasi).
- Mengotentikasi header `Authorization: Bearer <token>` melalui hash SHA-256 terhadap `ApiToken.tokenHash`, memperbarui `lastUsedAt` secara asinkron tanpa memblokir, menerapkan *rate limit*, serta menegakkan cakupan `scopes` (`read` vs `write`).
- Mengimplementasikan 5 tool terisolasi per `userId`:
  - `search_meetings`: pencarian rapat pengguna (maksimal 10 hasil teratas beserta pratinjau `summaryMarkdown`).
  - `get_notulen`: mengambil detail rapat spesifik (`summaryMarkdown`, cuplikan `transcriptText`, `speakerLabels`, `occupancy`, `highlights`).
  - `list_tasks`: filter tugas pengguna berdasarkan `status`, `workflowState`, `quadrant`, dan `projectId`.
  - `create_task`: membuat tugas baru milik `userId` token (memeriksa hak `OWNER`/`EDITOR` bila `projectId` disertakan, menolak `VIEWER`, menginvalidasi cache, dan memicu event webhook `task.created`).
  - `list_projects`: menampilkan daftar proyek milik atau yang diikuti `userId` tanpa membocorkan data sensitif.

---

## Hasil Verifikasi

- `npx eslint --max-warnings 0 lib/webhooks.ts app/api/mcp/route.ts app/api/webhooks/route.ts` → keluar `0` (0 galat, 0 peringatan).
- `.\node_modules\.bin\tsc.cmd --noEmit` → keluar `0` (lolos pengecekan tipe TypeScript penuh).
- Uji runtime mock (`verify_eco.mts`) → lolos penuh: pemblokiran SSRF (`http://`, `127.0.0.1`, `169.254.169.254`, `10.*`, `172.16-31.*`, `192.168.*`, `::1`, `fc00::/7`, `fe80::/10`, `::ffff:169.254.169.254`, `localhost`, hex IP), verifikasi HMAC-SHA256 `dispatchWebhookEvent`, siklus `GET`/`POST`/`PATCH`/`DELETE` `/api/webhooks`, serta JSON-RPC 2.0 `/api/mcp` (`401`, `403` scope `read`-only, akses proyek `VIEWER`, dan eksekusi 5 tool).
