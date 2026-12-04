# ArahMarket — Prosedur Deployment & Rollback

Dokumen ini menetapkan gerbang pra-rilis (*pre-deployment gates*) dan langkah *rollback* cepat yang dapat dieksekusi apabila terjadi regresi pasca-deployment.

## 1. Environment Variables Produksi Wajib

Salin dari `.env.example` dan pastikan nilai berikut tersedia pada environment runtime (jangan pernah commit file `.env` ke repositori):

- `NODE_ENV=production`
- `PORT=3000`
- `FIREBASE_PROJECT_ID=steel-surf-053bd`
- `ADMIN_EMAIL=danwil028@gmail.com`
- `GEMINI_API_KEY=<kunci-server-gemini>`
- `FLOW_API_KEY=<rahasia-webhook-tradingview-cf-worker>`
- `CRON_SECRET=<rahasia-scheduler-cron>`
- `TELEGRAM_BOT_TOKEN=<opsional-jika-fitur-telegram-aktif>`
- `TELEGRAM_CHAT_ID=<opsional-jika-fitur-telegram-aktif>`
- `CF_WORKER_URL=<url-https-cloudflare-worker-yang-terverifikasi>`

## 2. Gerbang Pra-Rilis (Verification Gate)

Sebelum melakukan deploy rilis baru, jalankan:

```bash
npm run verify:release
```

Skrip `scripts/verify-release.mjs` akan memeriksa secara otomatis:
1. Audit tidak adanya kredensial Telegram atau private key hardcoded di `src/`, `server/`, dan `server.ts`.
2. Seluruh unit & API security test lolos (`npm test`).
3. Pemeriksaan tipe TypeScript bebas error (`npm run lint`).
4. Build produksi Vite berhasil menghasilkan bundel `/dist` (`npm run build`).
5. Mencatat metadata kandidat rilis ke `.release-history.json` (git SHA/timestamp) sebagai titik acuan rollback.

## 3. Langkah Deployment Standar

```bash
npm install --omit=dev   # atau npm ci di CI
npm run verify:release
npm start                # menjalankan server Node.js v22+ di port 3000 (NODE_ENV=production)
```

---

## 4. Prosedur Rollback Darurat (Recovery Playbook)

Gunakan prosedur berikut segera apabila salah satu kondisi terjadi pasca-rilis:
- `GET /api/health` gagal atau status tetap `degraded` secara persisten;
- Error rate `5xx` meningkat atau endpoint auth/SSR menolak trafik sah;
- Frontend gagal merender atau memicu `ErrorBoundary` massal.

### A. Rollback Aplikasi Web & Backend Server (Node.js / Cloud Run / Container)

**Opsi 1 — Platform Container / Cloud Run (Paling Cepat, Zero-Build):**
1. Identifikasi revisi stabil sebelumnya:
   ```bash
   gcloud run revisions list --service=arahmarket --region=<REGION>
   ```
2. Alihkan 100% trafik kembali ke revisi stabil terakhir (`<PREVIOUS_REVISION>`):
   ```bash
   gcloud run services update-traffic arahmarket \
     --region=<REGION> \
     --to-revisions=<PREVIOUS_REVISION>=100
   ```

**Opsi 2 — Host VM / Git Deployment:**
1. Catat hash commit sebelum rilis dari `.release-history.json` atau `git log -n 5 --oneline`.
2. Lakukan checkout atau revert bersih ke tag/commit stabil terakhir (`<GOOD_SHA>`):
   ```bash
   git checkout <GOOD_SHA>
   npm ci
   npm run build
   npm test
   # Restart process manager (pm2 / systemd / docker compose up -d --build)
   ```

### B. Rollback Cloudflare Worker (`cloudflare-worker.js`)

Jika gangguan berasal dari pembaruan skrip `cloudflare-worker.js`:
1. Lihat riwayat versi deployment di Cloudflare Workers:
   ```bash
   npx wrangler deployments list
   ```
2. Kembalikan ke deployment ID stabil sebelumnya:
   ```bash
   npx wrangler rollback <PREVIOUS_DEPLOYMENT_ID>
   ```

### C. Rollback Firestore Security Rules (`firestore.rules`)

Jika perubahan `firestore.rules` memblokir penulisan sah dari aplikasi:
1. Pulihkan `firestore.rules` dari commit stabil sebelumnya:
   ```bash
   git checkout <GOOD_SHA> -- firestore.rules
   ```
2. Deploy ulang rules melalui Firebase CLI atau Google Cloud/Firebase Console:
   ```bash
   firebase deploy --only firestore:rules --project steel-surf-053bd
   ```
   *(Atau di Firebase Console → Firestore Database → Rules → pilih versi rilis sebelumnya pada history panel dan klik **Publish**).*

## 5. Verifikasi Wajib Pasca-Rollback

Setelah rollback selesai dieksekusi, pastikan seluruh pemeriksaan berikut kembali hijau:

```bash
curl -sf http://127.0.0.1:3000/api/health
curl -sf http://127.0.0.1:3000/api/market-status
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:3000/api/telegram/auto-status  # Wajib 401 tanpa token
```

Jika seluruh pengecekan di atas mengembalikan status yang diharapkan, catat insiden dan akar penyebab sebelum menyiapkan perbaikan berikutnya.
