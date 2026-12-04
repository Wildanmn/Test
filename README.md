# ArahMarket

Dashboard analitik pasar Forex, kekuatan 8 mata uang mayor, sentimen berita makro, kalender ekonomi real-time, dan Flow Monitor institusional.

## Prasyarat

- Node.js `v22+` (mendukung eksekusi langsung modul TypeScript via `node server.ts`)
- Salin `.env.example` menjadi `.env` untuk pengembangan lokal bila memerlukan Gemini API, secret webhook/cron, atau integrasi Telegram admin.

## Perintah Utama

| Perintah | Fungsi |
| :--- | :--- |
| `npm run dev` | Menjalankan backend Express + Vite middleware pada port `3000` |
| `npm test` | Menjalankan seluruh suite automated test (`tests/*.test.ts`) |
| `npm run lint` | Pemeriksaan tipe TypeScript penuh (`tsc --noEmit`) |
| `npm run build` | Membangun bundel produksi frontend ke `/dist` |
| `npm start` | Menjalankan server produksi (`node server.ts`, set `NODE_ENV=production`) |
| `npm run verify:release` | Audit keamanan statis, test suite, typecheck, build, dan snapshot rilis |

## Dokumentasi Teknis

- [Arsitektur Sistem & Pemisahan Backend/Frontend](docs/ARCHITECTURE.md)
- [API, Autentikasi, RBAC, & Keamanan](docs/API_AND_AUTH.md)
- [Verifikasi Data Pasar, Pipeline Berita, & Database](docs/DATA_AND_NEWS_PIPELINES.md)
- [Prosedur Deployment & Rollback](docs/DEPLOYMENT_AND_ROLLBACK.md)
- [Spesifikasi OpenAPI Live](/api/docs/openapi.json) & [Health Endpoint](/api/health)
