# ArahMarket — Verifikasi Market Data, Pipeline Berita, & Konsistensi Database

## 1. Verifikasi & Provenance Market Data

Semua endpoint data pasar (`/api/currency-strength-live`, `/api/forex-quotes`, `/api/forex-vwap`, `/api/market-news`, `/api/economic-calendar`) menyertakan objek `provenance` bertipe `MarketProvenance`:

- `source`: Identitas sumber aktif (live, cache, atau fallback cache).
- `upstreamSources`: Daftar host/layanan hulu yang menjadi sumber asli.
- `fetchedAt`: Timestamp ISO kapan data ditarik dari upstream.
- `ageSeconds`: Usia data dalam detik relatif terhadap waktu respon.
- `isStale`: `true` jika usia data melewati ambang kesegaran atau disajikan dari fallback cache.
- `verificationStatus`:
  - `verified`: skema lolos validasi dan data segar tanpa anomali.
  - `partial`: skema valid namun terdapat catatan parsial (misal hanya sebagian aset/simbol terisi).
  - `stale`: data valid secara skema namun melewati batas kesegaran atau berasal dari cache fallback.
  - `unverified`: payload tidak memenuhi skema minimum (misal mata uang mayor hilang terlalu banyak).
- `anomalyFlags`: daftar flag eksplisit seperti `MISSING_CURRENCIES:*`, `UPSTREAM_TICK_FROZEN`, `SERVING_FALLBACK_CACHE`, `UPSTREAM_429_COOLDOWN`, atau `SCHEMA_MISMATCH`.
- `schemaValid`: boolean hasil validasi struktural payload upstream.
- `crossCheckedCount`: jumlah instrumen/bar yang berhasil tervalidasi.

### Deteksi Status Pasar & Hari Libur (`evaluateForexMarketStatus`)
1. Penutupan akhir pekan Forex: Jumat `>= 17:00 America/New_York` sampai Minggu `< 17:00 America/New_York`.
2. Libur global otomatis: Tahun Baru (`01-01`), Hari Natal (`12-25`), dan Jumat Agung (`getGoodFridayDateStr`).
3. Bank Holiday dari kalender ekonomi: penutupan global jika `USD` + (`EUR`/`GBP`) atau `>= 4` mata uang mayor libur bersamaan; jika hanya satu mata uang libur (`partial_bank_holiday`), pasar tetap buka dengan pengecualian pair terkait.
4. Deteksi freeze feed: jika timestamp tick terbaru kekuatan mata uang tertinggal `>= 120 menit` di hari kerja, status menjadi `feed_frozen`.

## 2. Stabilitas Pipeline Berita (`newsPipelineService.ts`)

Pipeline berita menggunakan pertahanan berlapis:
1. **Circuit Breaker (`FeedCircuitBreaker`)**: Setiap upstream (`currency-strength`, `sm-news`, `financial-juice`, `forex-factory`, `yahoo-rss`, `investing-rss`, `cf-worker-flow`, `telegram-api`) dipantau terpisah. Setelah 3 kegagalan berturut-turut, circuit masuk ke status `open` selama 90 detik sehingga request berikutnya *fail-fast* tanpa membebani upstream.
2. **Retry & Timeout**: `fetchWithCircuitAndRetry` menjalankan `AbortSignal.timeout` (6–8 detik) dan melakukan retry terkontrol untuk status `5xx` atau kegagalan jaringan sementara.
3. **Cooldown Rate Limit 429**: Kalender ForexFactory mencatat `lastRateLimitTime` selama 3 menit apabila terkena `HTTP 429` dan menyajikan cache live terakhir bila tersedia.
4. **Rantai Fallback Multi-Sumber**:
   - Berita Makro: `SM_News_24h` → `FinancialJuice` → cache query → mode `degraded` terstruktur tanpa crash UI.
   - Sentimen Pair 7 Hari: `Yahoo Finance RSS` + `Investing.com RSS` disaring terhadap ticker saham non-FX, link berbahaya non-HTTP(S) dibuang, HTML/entitas/emoji disanitasi.
   - Analisis Event Makro: `Gemini` → cache 10 menit (termasuk cooldown 1 jam jika kuota `429/RESOURCE_EXHAUSTED`) → `generateServerMacroAnalysis` deterministik dengan aturan inversi klaim pengangguran, deviasi CPI, dan korelasi minyak–CAD.

## 3. Konsistensi Skema Database (`Firestore`)

Skema disinkronkan di empat tempat sekaligus:
1. `/firebase-blueprint.json` — definisi entitas (`UserProfile`, `UserSettings`, `JournalEntry`, `StreakAlert`, `PairAlert`) dan koleksi Firestore.
2. `/firestore.rules` — aturan kepemilikan berbasis `request.auth.uid == userId`, kewajiban `email_verified == true`, whitelist field ketat (`hasOnly`), dan imutabilitas `id`, `userId`, `createdAt`.
3. `/src/services/firebase.ts` — validasi panjang/rentang data sebelum menulis ke Firestore dan pengecekan koneksi server (`testConnection()` membaca `/test/connection`).
4. `/security_spec.md` — spesifikasi invarian keamanan yang diaudit sebelum deploy rules (`DeployRules`).
