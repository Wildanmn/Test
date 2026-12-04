# ArahMarket — Arsitektur Sistem

Dokumen ini menjelaskan batas tanggung jawab antara backend dan frontend serta struktur modul agar pengembangan dan pemeliharaan tetap bersih tanpa *overengineering*.

## 1. Pemisahan Tanggung Jawab (Backend vs Frontend)

| Lapisan | Lokasi Utama | Tanggung Jawab Inti | Yang Dilarang |
| :--- | :--- | :--- | :--- |
| **Composition Root** | `/server.ts` | Memasang middleware global (`requestId`, security headers, JSON parser), router REST `/api`, Vite/static SPA handler, dan graceful startup loop. | Tidak menyimpan business logic domain atau kredensial hardcoded. |
| **API & Docs Router** | `/server/routes/apiRouter.ts`, `/server/routes/docsRouter.ts` | Validasi akses rute (public, user-auth, admin RBAC, webhook key, cron key), rate limiting, OpenAPI 3.0.3 spec, dan `/api/health`. | Tidak menulis logika kalkulasi panjang di dalam handler rute. |
| **Auth & Security Middleware** | `/server/middleware/auth.ts` | Verifikasi kriptografis RS256 Firebase ID Token terhadap Google JWKS, penegakan `emailVerified`, RBAC admin (`ADMIN_EMAIL`), verifikasi constant-time untuk webhook/cron, rate limiter, dan security HTTP headers. | Tidak menyimpan service account private key di client atau hardcode token bot. |
| **HTTP & Error Utilities** | `/server/utils/http.ts`, `/server/utils/errors.ts` | Proteksi SSRF (validasi URL HTTPS + DNS lookup anti-DNS-rebinding), `FeedCircuitBreaker`, retry/timeout wrapper, `AppError`, dan envelope error terstandar. | Tidak membiarkan `fetch()` mentah keluar dari URL input user tanpa `assertSafeOutboundUrl`. |
| **Domain Services (Server)** | `/server/services/` | Mengelola pengambilan & verifikasi data pasar (`marketDataService.ts`), pipeline berita & kalender makro (`newsPipelineService.ts`), Flow Monitor & webhook ingestion (`flowMonitorService.ts`), serta scanner/pengiriman Telegram Admin (`telegramAlertService.ts`). | Tidak memanipulasi DOM atau bergantung pada state UI React. |
| **Frontend Transport & Error Boundary** | `/src/services/apiClient.ts`, `/src/components/ErrorBoundary.tsx` | Transport REST terpusat (`apiRequest`) yang menyisipkan Firebase Bearer token, retry otomatis 1x pada `401` setelah *force-refresh token*, dan menangkap error tak terduga melalui React Error Boundary. | Tidak menyembunyikan token/API key upstream dan tidak mengirim sinyal Telegram langsung dari browser. |
| **Firebase Client & Sync** | `/src/services/firebase.ts` | Firebase Auth Google Sign-In, verifikasi koneksi Firestore (`testConnection`), dan sinkronisasi tervalidasi atas `user_profiles`, `user_settings`, `journal`, `alerts`, dan `pair_alerts`. | Tidak menyimpan Telegram bot token atau chat ID di dokumen Firestore publik/user. |
| **UI & Pure Engines (Client)** | `/src/App.tsx`, `/src/components/`, `/src/services/*Engine.ts` | Presentasi visual, filter klien, kalkulasi deterministik client-side (scoring mata uang, pair matrix, aturan 4-pilar Flow Monitor), dan audio alert browser. | Tidak melakukan *scraping* eksternal langsung atau melewati kontrol akses API admin. |

## 2. Struktur Direktori Utama

```text
.
├── server.ts                          # Entry point & createApp() factory
├── server/
│   ├── types.ts                       # Kontrak DTO backend & ErrorEnvelope
│   ├── middleware/auth.ts             # RS256 JWKS auth, admin RBAC, webhook/cron secrets, rate limit
│   ├── routes/
│   │   ├── apiRouter.ts               # Definisi semua endpoint REST & webhook
│   │   └── docsRouter.ts              # GET /api/health & GET /api/docs/openapi.json
│   ├── services/
│   │   ├── marketDataService.ts       # Currency Strength, Yahoo FX Spot, CME VWAP/RVOL, Market Status
│   │   ├── newsPipelineService.ts     # SM_News_24h, FinancialJuice, ForexFactory, Yahoo/Investing RSS, Gemini
│   │   ├── flowMonitorService.ts      # Proxy CF Worker + ingest webhook lokal + streak engine
│   │   └── telegramAlertService.ts    # Scanner auto-signal, konfigurasi terisolasi, CF Worker sync
│   └── utils/
│       ├── errors.ts                  # AppError, asyncHandler, errorHandlerMiddleware
│       └── http.ts                    # SSRF defense & FeedCircuitBreaker
├── src/
│   ├── services/
│   │   ├── apiClient.ts               # Client HTTP wrapper + auth refresh + error parsing
│   │   ├── firebase.ts                # Auth & Firestore CRUD selaras dengan blueprint/rules
│   │   ├── currencyStrengthEngine.ts  # Scoring 8 mata uang & matriks peluang 28 pair
│   │   ├── flowMonitorEngine.ts       # Evaluasi 4 pilar Flow Monitor & client API helpers
│   │   └── newsAdapters.ts            # Parser angka ekonomi, kalkulasi surprise, klasifikasi event
│   ├── components/                    # ErrorBoundary, MarketImpactModal, PairNewsSentimentSection, dll.
│   └── App.tsx                        # Workspace utama & panel tersembunyi Alt + T (admin-only)
├── tests/                             # Suite pengujian otomatis (tsx --test)
├── scripts/                           # verify-release.mjs & utilitas diagnostik
└── docs/                              # Dokumentasi arsitektur, API/auth, pipeline data, & rollback
```
