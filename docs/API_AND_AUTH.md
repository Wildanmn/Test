# ArahMarket — Dokumentasi API, Autentikasi, & Keamanan

## 1. Spesifikasi Mesin-Terbaca & Health Check

- **OpenAPI 3.0.3 JSON:** `GET /api/docs/openapi.json`
- **Health & Circuit Status:** `GET /api/health`
  - Mengembalikan status layanan (`healthy` atau `degraded` jika ada circuit breaker upstream yang `open`), `uptimeSeconds`, status konfigurasi integrasi (tanpa membeberkan nilai rahasia), dan snapshot tiap circuit breaker.

## 2. Model Autentikasi & Otorisasi

1. **Verifikasi Token Pengguna (`requireAuth`)**:
   - Header: `Authorization: Bearer <firebase-id-token>`
   - Backend memverifikasi signature JWT `RS256` menggunakan kunci publik resmi Google JWKS (`securetoken@system.gserviceaccount.com`) yang di-cache sesuai header `Cache-Control`.
   - Backend memvalidasi ketat klaim `iss`, `aud` (harus cocok dengan `FIREBASE_PROJECT_ID`), `sub`, `exp`, `iat`, serta mewajibkan `email_verified === true`.
2. **RBAC Pemilik Aplikasi (`requireAdmin`)**:
   - Membandingkan email terverifikasi pengguna terhadap `ADMIN_EMAIL` (default: `danwil028@gmail.com`).
   - Melindungi seluruh operasi sensitif `/api/telegram/*` (status, config, scan, test, send-signal, worker-script, sync-worker, worker-scan).
   - Pada UI, panel Telegram tersembunyi (`Alt + T`) tidak melakukan auto-sync `/api/telegram/*` kecuali user login dengan akun pemilik yang valid.
3. **Kunci Mesin-ke-Mesin**:
   - `requireWebhookSecret` (`/api/flow-monitor/webhook`, `/fm`): memeriksa `X-Api-Key`, Bearer token, atau query `apiKey` memakai `crypto.timingSafeEqual` terhadap `FLOW_API_KEY` (wajib pada `NODE_ENV=production`).
   - `requireCronSecret` (`/api/telegram/cron`): memeriksa `x-cron-key`, Bearer token, atau query `key` memakai `crypto.timingSafeEqual` terhadap `CRON_SECRET`.

## 3. Matriks Endpoint REST

| Endpoint | Method | Akses | Rate Limit | Keterangan |
| :--- | :--- | :--- | :--- | :--- |
| `/api/health` | `GET` | Publik | — | Status kesehatan API & circuit breaker |
| `/api/docs/openapi.json` | `GET` | Publik | — | Dokumen OpenAPI 3.0.3 |
| `/api/currency-strength-live` | `GET` | Publik | 240/mnt | Kekuatan 8 mata uang (`?range=1d\|2d`) + `provenance` |
| `/api/forex-quotes` | `GET` | Publik | 240/mnt | Kurs spot 28 pair Forex + `provenance` |
| `/api/forex-vwap` | `GET` | Publik | 240/mnt | VWAP 24H & RVOL CME Futures + `provenance` |
| `/api/market-status` | `GET` | Publik | 240/mnt | Status sesi WIB, libur akhir pekan, bank holiday, & deteksi freeze |
| `/api/economic-calendar` | `GET` | Publik | 240/mnt | Kalender ForexFactory + sinkronisasi actual SM_News + `provenance` |
| `/api/market-news` | `GET` | Publik | 240/mnt | Berita makro (`?q=...`) + `provenance` |
| `/api/pair-sentiment-7d` | `GET` | Publik | 240/mnt | Sentimen 7 hari pair (`?pair=EUR/USD`, validasi format `XXX/YYY`) |
| `/api/analyze-event-news` | `POST` | Publik | 30/mnt | Analisis makro Gemini / fallback institusional |
| `/api/flow-monitor/latest` | `GET` | Publik | 240/mnt | Snapshot terbaru Flow Monitor (validasi SSRF pada `?workerUrl`) |
| `/api/flow-monitor/history` | `GET` | Publik | 240/mnt | Riwayat snapshot hingga 60 bar |
| `/api/flow-monitor/streaks` | `GET` | Publik | 240/mnt | Streak momentum beruntun tiap instrumen |
| `/api/flow-monitor/test-connection` | `POST` | `requireAuth` | 60/mnt | Uji latensi Cloudflare Worker dengan blokir SSRF penuh |
| `/api/flow-monitor/webhook`, `/fm` | `POST` | `requireWebhookSecret` | 120/mnt | Ingest webhook TradingView Pine |
| `/api/telegram/status` | `GET` | `requireAuth` + `requireAdmin` | — | Status masked konfigurasi Telegram |
| `/api/telegram/auto-status` | `GET` | `requireAuth` + `requireAdmin` | — | Status & log auto-scanner |
| `/api/telegram/auto-config` | `POST` | `requireAuth` + `requireAdmin` | 60/mnt | Simpan token/chat/rules di runtime server terproteksi |
| `/api/telegram/scan-now` | `POST` | `requireAuth` + `requireAdmin` | 60/mnt | Trigger scan sinyal Telegram segera |
| `/api/telegram/test` | `POST` | `requireAuth` + `requireAdmin` | 60/mnt | Kirim pesan verifikasi bot |
| `/api/telegram/send-signal` | `POST` | `requireAuth` + `requireAdmin` | 60/mnt | Kirim manual satu sinyal pair pilihan |
| `/api/telegram/worker-script` | `GET` | `requireAuth` + `requireAdmin` | — | Unduh kode `cloudflare-worker.js` |
| `/api/telegram/worker-status` | `GET` | `requireAuth` + `requireAdmin` | — | Cek health & cron readiness CF Worker |
| `/api/telegram/sync-worker` | `POST` | `requireAuth` + `requireAdmin` | 60/mnt | Push konfigurasi scanner ke CF Worker |
| `/api/telegram/worker-scan` | `POST` | `requireAuth` + `requireAdmin` | 60/mnt | Trigger scan langsung di CF Worker |
| `/api/telegram/cron` | `GET` | `requireCronSecret` | — | Pemanggil cron scheduler eksternal |

## 4. Proteksi SSRF & Error Envelope Terstandar

- **Proteksi SSRF (`assertSafeOutboundUrl`)**: Setiap URL `workerUrl` wajib berprotokol `https://`, tanpa kredensial `user:pass@`, port standar `443`, tidak memakai host internal (`localhost`, `*.local`, `*.internal`, `metadata.google.internal`), dan dicek resolusi DNS-nya agar tidak mengarah ke IP loopback (`127/8`, `::1`), link-local/cloud metadata (`169.254/16`, `fe80::/10`), maupun private CIDR (`10/8`, `172.16/12`, `192.168/16`, `100.64/10`, `fc00::/7`).
- **Format Error Envelope Konsisten**: Seluruh error HTTP 4xx/5xx selalu mengembalikan format JSON berikut disertai header `X-Request-Id`:

```json
{
  "ok": false,
  "error": {
    "code": "UNAUTHORIZED | FORBIDDEN | VALIDATION_ERROR | NOT_FOUND | SSRF_BLOCKED | RATE_LIMITED | UPSTREAM_UNAVAILABLE | INTERNAL_ERROR",
    "message": "Pesan error yang jelas dan aman",
    "requestId": "uuid-request-id"
  },
  "timestamp": "2026-12-04T10:00:00.000Z"
}
```
