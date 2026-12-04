import { Router } from 'express';
import { FIREBASE_PROJECT_ID } from '../middleware/auth.ts';
import { listCircuitStates } from '../utils/http.ts';
import { asyncHandler } from '../utils/errors.ts';
import { getTelegramBasicStatus } from '../services/telegramAlertService.ts';

export const docsRouter = Router();

docsRouter.get(
  '/health',
  asyncHandler(async (_req, res) => {
    const circuits = listCircuitStates();
    const tg = getTelegramBasicStatus();
    const openCircuits = circuits.filter(c => c.state === 'open').length;

    return res.json({
      ok: true,
      service: 'arahmarket-api',
      status: openCircuits > 0 ? 'degraded' : 'healthy',
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
      integrations: {
        firebaseProjectId: FIREBASE_PROJECT_ID,
        geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
        telegramConfigured: tg.isConfigured,
        webhookSecretEnabled: Boolean(process.env.FLOW_API_KEY),
        cronSecretEnabled: Boolean(process.env.CRON_SECRET),
      },
      circuits,
    });
  })
);

const OPENAPI_SPEC = {
  openapi: '3.0.3',
  info: {
    title: 'ArahMarket REST API',
    version: '2.0.0',
    description:
      'API backend ArahMarket untuk Market Data Terverifikasi, Pipeline Berita & Kalender Ekonomi, Flow Monitor, dan Auto-Alert Telegram Admin.',
  },
  servers: [{ url: '/' }],
  components: {
    securitySchemes: {
      FirebaseBearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: 'Firebase ID Token (RS256) dari Firebase Authentication Google Sign-In.',
      },
      WebhookApiKey: {
        type: 'apiKey',
        in: 'header',
        name: 'X-Api-Key',
        description: 'Shared secret FLOW_API_KEY untuk ingestion webhook TradingView/Cloudflare Worker.',
      },
      CronKey: {
        type: 'apiKey',
        in: 'header',
        name: 'x-cron-key',
        description: 'Shared secret CRON_SECRET untuk pemanggilan scheduler berkala.',
      },
    },
    schemas: {
      ErrorEnvelope: {
        type: 'object',
        required: ['ok', 'error', 'timestamp'],
        properties: {
          ok: { type: 'boolean', enum: [false] },
          error: {
            type: 'object',
            required: ['code', 'message', 'requestId'],
            properties: {
              code: {
                type: 'string',
                enum: [
                  'VALIDATION_ERROR',
                  'UNAUTHORIZED',
                  'FORBIDDEN',
                  'NOT_FOUND',
                  'SSRF_BLOCKED',
                  'RATE_LIMITED',
                  'UPSTREAM_UNAVAILABLE',
                  'INTERNAL_ERROR',
                ],
              },
              message: { type: 'string' },
              details: {},
              requestId: { type: 'string' },
            },
          },
          timestamp: { type: 'string', format: 'date-time' },
        },
      },
      MarketProvenance: {
        type: 'object',
        properties: {
          source: { type: 'string' },
          upstreamSources: { type: 'array', items: { type: 'string' } },
          fetchedAt: { type: 'string', format: 'date-time' },
          ageSeconds: { type: 'number' },
          isStale: { type: 'boolean' },
          verificationStatus: {
            type: 'string',
            enum: ['verified', 'partial', 'degraded', 'stale', 'unverified'],
          },
          anomalyFlags: { type: 'array', items: { type: 'string' } },
          schemaValid: { type: 'boolean' },
          crossCheckedCount: { type: 'number' },
        },
      },
    },
  },
  paths: {
    '/api/health': {
      get: {
        summary: 'Status kesehatan API dan circuit breaker upstream',
        tags: ['System'],
        responses: { '200': { description: 'Health report' } },
      },
    },
    '/api/docs/openapi.json': {
      get: {
        summary: 'Spesifikasi OpenAPI 3.0.3 mesin-terbaca',
        tags: ['System'],
        responses: { '200': { description: 'OpenAPI JSON document' } },
      },
    },
    '/api/currency-strength-live': {
      get: {
        summary: 'Data kekuatan 8 mata uang mayor live beserta metadata verifikasi',
        tags: ['Market Data'],
        parameters: [{ name: 'range', in: 'query', schema: { type: 'string', enum: ['1d', '2d'] } }],
        responses: {
          '200': { description: 'Series currency strength dan provenance' },
          '502': { description: 'Upstream gagal' },
        },
      },
    },
    '/api/forex-quotes': {
      get: {
        summary: 'Kurs spot live 28 pair Forex dari Yahoo Finance',
        tags: ['Market Data'],
        responses: { '200': { description: 'Quotes 28 pair + provenance' } },
      },
    },
    '/api/forex-vwap': {
      get: {
        summary: 'VWAP 24H dan RVOL CME Futures untuk 28 pair Forex',
        tags: ['Market Data'],
        responses: { '200': { description: 'Metrics VWAP & RVOL + provenance' } },
      },
    },
    '/api/market-status': {
      get: {
        summary: 'Status sesi pasar Forex, akhir pekan, bank holiday, dan freeze deteksi',
        tags: ['Market Data'],
        responses: { '200': { description: 'Status buka/tutup pasar' } },
      },
    },
    '/api/economic-calendar': {
      get: {
        summary: 'Kalender ekonomi mingguan beserta actual live dan jadwal libur bank',
        tags: ['News & Calendar'],
        responses: { '200': { description: 'Daftar agenda ekonomi + provenance' } },
      },
    },
    '/api/market-news': {
      get: {
        summary: 'Pipeline berita makro dengan fallback multi-sumber dan sanitasi HTML',
        tags: ['News & Calendar'],
        parameters: [{ name: 'q', in: 'query', schema: { type: 'string' } }],
        responses: { '200': { description: 'Daftar berita makro + provenance' } },
      },
    },
    '/api/pair-sentiment-7d': {
      get: {
        summary: 'Analisis sentimen 7 hari berbasis candle 1H dan FX RSS',
        tags: ['News & Calendar'],
        parameters: [{ name: 'pair', in: 'query', required: true, schema: { type: 'string', example: 'EUR/USD' } }],
        responses: {
          '200': { description: 'Data 7 hari sentimen + berita relevan' },
          '400': { description: 'Format pair tidak valid' },
        },
      },
    },
    '/api/analyze-event-news': {
      post: {
        summary: 'Analisis dampak agenda ekonomi menggunakan Gemini atau fallback institusional (memerlukan login)',
        tags: ['News & Calendar'],
        security: [{ FirebaseBearerAuth: [] }],
        responses: {
          '200': { description: 'Hasil analisis terstruktur JSON' },
          '401': { description: 'Unauthorized' },
        },
      },
    },
    '/api/flow-monitor/latest': {
      get: {
        summary: 'Snapshot Flow Monitor terbaru',
        tags: ['Flow Monitor'],
        parameters: [{ name: 'workerUrl', in: 'query', description: 'Override custom URL hanya untuk Admin terautentikasi', schema: { type: 'string', format: 'uri' } }],
        responses: { '200': { description: 'Snapshot Flow Monitor' }, '400': { description: 'SSRF / URL tidak valid' }, '401': { description: 'Unauthorized custom override' }, '403': { description: 'Forbidden custom override' } },
      },
    },
    '/api/flow-monitor/history': {
      get: {
        summary: 'Riwayat snapshot Flow Monitor',
        tags: ['Flow Monitor'],
        responses: { '200': { description: 'Array snapshot' } },
      },
    },
    '/api/flow-monitor/streaks': {
      get: {
        summary: 'Ringkasan streak momentum beruntun',
        tags: ['Flow Monitor'],
        responses: { '200': { description: 'Peta streak per instrumen' } },
      },
    },
    '/api/flow-monitor/webhook': {
      post: {
        summary: 'Ingesti payload webhook TradingView Pine ke Flow Monitor',
        tags: ['Flow Monitor'],
        security: [{ WebhookApiKey: [] }],
        responses: { '200': { description: 'Webhook tersimpan' }, '401': { description: 'API key tidak valid' }, '403': { description: 'Secret belum dikonfigurasi' } },
      },
    },
    '/api/flow-monitor/test-connection': {
      post: {
        summary: 'Uji konektivitas ke Cloudflare Worker dengan proteksi SSRF (khusus Admin)',
        tags: ['Flow Monitor'],
        security: [{ FirebaseBearerAuth: [] }],
        responses: { '200': { description: 'Latency dan health worker' }, '401': { description: 'Unauthorized' }, '403': { description: 'Forbidden' } },
      },
    },
    '/api/telegram/auto-status': {
      get: {
        summary: 'Status konfigurasi dan log auto-scanner Telegram (khusus Admin)',
        tags: ['Telegram Admin'],
        security: [{ FirebaseBearerAuth: [] }],
        responses: { '200': { description: 'Status masked & logs' }, '401': { description: 'Unauthorized' }, '403': { description: 'Forbidden' } },
      },
    },
    '/api/telegram/auto-config': {
      post: {
        summary: 'Perbarui aturan & kredensial auto-scanner Telegram (khusus Admin)',
        tags: ['Telegram Admin'],
        security: [{ FirebaseBearerAuth: [] }],
        responses: { '200': { description: 'Konfigurasi tersimpan' }, '403': { description: 'Forbidden' } },
      },
    },
    '/api/telegram/scan-now': {
      post: {
        summary: 'Jalankan pemindaian manual sinyal Telegram (khusus Admin)',
        tags: ['Telegram Admin'],
        security: [{ FirebaseBearerAuth: [] }],
        responses: { '200': { description: 'Hasil scan' } },
      },
    },
    '/api/telegram/test': {
      post: {
        summary: 'Kirim pesan uji coba ke Telegram Bot (khusus Admin)',
        tags: ['Telegram Admin'],
        security: [{ FirebaseBearerAuth: [] }],
        responses: { '200': { description: 'Pesan tes terkirim' } },
      },
    },
    '/api/telegram/send-signal': {
      post: {
        summary: 'Kirim sinyal pasangan tertentu secara manual ke Telegram (khusus Admin)',
        tags: ['Telegram Admin'],
        security: [{ FirebaseBearerAuth: [] }],
        responses: { '200': { description: 'Sinyal terkirim' } },
      },
    },
    '/api/telegram/worker-script': {
      get: {
        summary: 'Unduh source code Cloudflare Worker 24/7 (khusus Admin)',
        tags: ['Telegram Admin'],
        security: [{ FirebaseBearerAuth: [] }],
        responses: { '200': { description: 'Kode cloudflare-worker.js' } },
      },
    },
    '/api/telegram/worker-status': {
      get: {
        summary: 'Cek versi & kesiapan cron 24/7 pada Worker eksternal (khusus Admin)',
        tags: ['Telegram Admin'],
        security: [{ FirebaseBearerAuth: [] }],
        responses: { '200': { description: 'Status worker' } },
      },
    },
    '/api/telegram/sync-worker': {
      post: {
        summary: 'Sinkronkan aturan alert ke Cloudflare Worker KV (khusus Admin)',
        tags: ['Telegram Admin'],
        security: [{ FirebaseBearerAuth: [] }],
        responses: { '200': { description: 'Sinkronisasi berhasil' } },
      },
    },
    '/api/telegram/worker-scan': {
      post: {
        summary: 'Picu scan manual langsung pada Cloudflare Worker (khusus Admin)',
        tags: ['Telegram Admin'],
        security: [{ FirebaseBearerAuth: [] }],
        responses: { '200': { description: 'Hasil scan Worker' } },
      },
    },
    '/api/telegram/cron': {
      get: {
        summary: 'Endpoint trigger scheduler eksternal dengan CRON_SECRET',
        tags: ['Telegram Admin'],
        security: [{ CronKey: [] }],
        responses: { '200': { description: 'Hasil eksekusi cron' }, '401': { description: 'Cron key salah' } },
      },
    },
  },
};

docsRouter.get('/docs/openapi.json', (_req, res) => {
  res.json(OPENAPI_SPEC);
});
