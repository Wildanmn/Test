import { Router, type Request } from 'express';
import {
  ADMIN_EMAIL,
  attachOptionalUser,
  createRateLimiter,
  requireAdmin,
  requireAuth,
  requireCronSecret,
  requireWebhookSecret,
} from '../middleware/auth.ts';
import { AppError, asyncHandler } from '../utils/errors.ts';
import { validateExternalWorkerUrl } from '../utils/http.ts';
import { docsRouter } from './docsRouter.ts';
import {
  computeForexVwapData,
  fetchCurrencyStrengthSeries,
  getForexQuotes,
} from '../services/marketDataService.ts';
import {
  analyzeEventNews,
  ensureCalendarLoaded,
  getMarketNews,
  getMarketStatusSummary,
  getPairSentiment7d,
} from '../services/newsPipelineService.ts';
import {
  DEFAULT_WORKER_URL,
  getFlowHistory,
  getFlowLatest,
  getFlowStreaks,
  ingestFlowWebhook,
  testFlowWorkerConnection,
} from '../services/flowMonitorService.ts';
import {
  checkTelegramWorkerStatus,
  getTelegramAutoStatus,
  getTelegramBasicStatus,
  getWorkerScriptContent,
  runCronTelegramScan,
  scanTelegramNow,
  sendManualTelegramSignal,
  sendTestTelegramMessage,
  syncTelegramToWorker,
  triggerWorkerTelegramScan,
  updateTelegramAutoConfig,
} from '../services/telegramAlertService.ts';

export const apiRouter = Router();

const publicReadLimiter = createRateLimiter({ windowMs: 60 * 1000, max: 240, keyPrefix: 'read' });
const aiAnalysisLimiter = createRateLimiter({ windowMs: 60 * 1000, max: 30, keyPrefix: 'ai' });
const adminActionLimiter = createRateLimiter({ windowMs: 60 * 1000, max: 60, keyPrefix: 'admin' });
const webhookLimiter = createRateLimiter({ windowMs: 60 * 1000, max: 120, keyPrefix: 'webhook' });
const cronLimiter = createRateLimiter({ windowMs: 60 * 1000, max: 30, keyPrefix: 'cron' });

function resolveAuthorizedWorkerUrlParam(req: Request): string | undefined {
  const raw = typeof req.query.workerUrl === 'string' ? req.query.workerUrl.trim() : '';
  if (!raw) return undefined;

  // Validate protocol/host/IP first so malformed/SSRF URLs are always rejected cleanly.
  const normalized = validateExternalWorkerUrl(raw);
  const defaultNorm = DEFAULT_WORKER_URL ? DEFAULT_WORKER_URL.replace(/\/+$/, '') : '';
  if (defaultNorm && normalized === defaultNorm) {
    return normalized;
  }

  if (!req.user) {
    throw new AppError(401, 'UNAUTHORIZED', 'Login admin diperlukan untuk mengganti target Worker URL.');
  }
  if (!req.user.emailVerified || req.user.email.toLowerCase() !== ADMIN_EMAIL.toLowerCase()) {
    throw new AppError(403, 'FORBIDDEN', 'Hanya admin pemilik aplikasi yang dapat menentukan custom Worker URL.');
  }

  return normalized;
}

// System & OpenAPI Documentation
apiRouter.use('/', publicReadLimiter, docsRouter);

// Market Data Endpoints
apiRouter.get(
  '/currency-strength-live',
  publicReadLimiter,
  asyncHandler(async (req, res) => {
    const is2d = req.query.range === '2d';
    const result = await fetchCurrencyStrengthSeries(is2d);
    return res.json(result);
  })
);

apiRouter.get(
  '/forex-quotes',
  publicReadLimiter,
  asyncHandler(async (_req, res) => {
    const result = await getForexQuotes();
    return res.json(result);
  })
);

apiRouter.get(
  '/forex-vwap',
  publicReadLimiter,
  asyncHandler(async (_req, res) => {
    const result = await computeForexVwapData();
    return res.json(result);
  })
);

apiRouter.get(
  '/market-status',
  publicReadLimiter,
  asyncHandler(async (_req, res) => {
    const status = await getMarketStatusSummary();
    return res.json({ ok: true, ...status });
  })
);

// News & Economic Calendar Endpoints
apiRouter.get(
  '/economic-calendar',
  publicReadLimiter,
  asyncHandler(async (_req, res) => {
    const result = await ensureCalendarLoaded();
    return res.json({ ok: true, ...result });
  })
);

apiRouter.get(
  '/market-news',
  publicReadLimiter,
  asyncHandler(async (req, res) => {
    const q = String(req.query.q || '').trim();
    const result = await getMarketNews(q);
    return res.json(result);
  })
);

apiRouter.get(
  '/pair-sentiment-7d',
  publicReadLimiter,
  asyncHandler(async (req, res) => {
    const pair = String(req.query.pair || 'EUR/USD');
    const result = await getPairSentiment7d(pair);
    return res.json(result);
  })
);

apiRouter.post(
  '/analyze-event-news',
  aiAnalysisLimiter,
  requireAuth,
  asyncHandler(async (req, res) => {
    const { event, newsQuery } = req.body || {};
    const result = await analyzeEventNews(event, newsQuery);
    return res.json(result);
  })
);

// Flow Monitor Endpoints
apiRouter.get(
  '/flow-monitor/latest',
  publicReadLimiter,
  attachOptionalUser,
  asyncHandler(async (req, res) => {
    const workerUrl = resolveAuthorizedWorkerUrlParam(req);
    const result = await getFlowLatest(workerUrl);
    return res.json(result);
  })
);

apiRouter.get(
  '/flow-monitor/history',
  publicReadLimiter,
  attachOptionalUser,
  asyncHandler(async (req, res) => {
    const workerUrl = resolveAuthorizedWorkerUrlParam(req);
    const result = await getFlowHistory(workerUrl);
    return res.json(result);
  })
);

apiRouter.get(
  '/flow-monitor/streaks',
  publicReadLimiter,
  attachOptionalUser,
  asyncHandler(async (req, res) => {
    const workerUrl = resolveAuthorizedWorkerUrlParam(req);
    const result = await getFlowStreaks(workerUrl);
    return res.json(result);
  })
);

apiRouter.post(
  '/flow-monitor/test-connection',
  adminActionLimiter,
  requireAuth,
  requireAdmin,
  asyncHandler(async (req, res) => {
    const result = await testFlowWorkerConnection(req.body?.workerUrl);
    return res.json(result);
  })
);

export const flowWebhookRouter = Router();
flowWebhookRouter.post(
  ['/api/flow-monitor/webhook', '/fm'],
  webhookLimiter,
  requireWebhookSecret,
  asyncHandler(async (req, res) => {
    const result = ingestFlowWebhook(req.body);
    return res.json(result);
  })
);

// Admin-Protected Telegram & 24/7 Worker Management Endpoints
apiRouter.get(
  '/telegram/status',
  adminActionLimiter,
  requireAuth,
  requireAdmin,
  asyncHandler(async (_req, res) => {
    return res.json(getTelegramBasicStatus());
  })
);

apiRouter.get(
  '/telegram/auto-status',
  adminActionLimiter,
  requireAuth,
  requireAdmin,
  asyncHandler(async (_req, res) => {
    const result = await getTelegramAutoStatus();
    return res.json(result);
  })
);

apiRouter.post(
  '/telegram/auto-config',
  adminActionLimiter,
  requireAuth,
  requireAdmin,
  asyncHandler(async (req, res) => {
    const result = await updateTelegramAutoConfig(req.body);
    return res.json(result);
  })
);

apiRouter.post(
  '/telegram/scan-now',
  adminActionLimiter,
  requireAuth,
  requireAdmin,
  asyncHandler(async (req, res) => {
    const result = await scanTelegramNow(req.body);
    return res.json(result);
  })
);

apiRouter.post(
  '/telegram/test',
  adminActionLimiter,
  requireAuth,
  requireAdmin,
  asyncHandler(async (req, res) => {
    const result = await sendTestTelegramMessage(req.body);
    return res.json(result);
  })
);

apiRouter.post(
  '/telegram/send-signal',
  adminActionLimiter,
  requireAuth,
  requireAdmin,
  asyncHandler(async (req, res) => {
    const result = await sendManualTelegramSignal(req.body);
    return res.json(result);
  })
);

apiRouter.get(
  '/telegram/worker-script',
  adminActionLimiter,
  requireAuth,
  requireAdmin,
  asyncHandler(async (_req, res) => {
    return res.json(getWorkerScriptContent());
  })
);

apiRouter.get(
  '/telegram/worker-status',
  adminActionLimiter,
  requireAuth,
  requireAdmin,
  asyncHandler(async (req, res) => {
    const workerUrl = typeof req.query.workerUrl === 'string' ? req.query.workerUrl : undefined;
    const workerApiKey = req.header('x-worker-key') || undefined;
    const result = await checkTelegramWorkerStatus(workerUrl, workerApiKey);
    return res.json(result);
  })
);

apiRouter.post(
  '/telegram/sync-worker',
  adminActionLimiter,
  requireAuth,
  requireAdmin,
  asyncHandler(async (req, res) => {
    const result = await syncTelegramToWorker(req.body);
    return res.json(result);
  })
);

apiRouter.post(
  '/telegram/worker-scan',
  adminActionLimiter,
  requireAuth,
  requireAdmin,
  asyncHandler(async (req, res) => {
    const result = await triggerWorkerTelegramScan(req.body);
    return res.json(result);
  })
);

apiRouter.get(
  '/telegram/cron',
  cronLimiter,
  requireCronSecret,
  asyncHandler(async (_req, res) => {
    const result = await runCronTelegramScan();
    return res.json(result);
  })
);

// Catch unknown /api/* paths cleanly with standardized JSON 404
apiRouter.use((req, _res, next) => {
  next(new AppError(404, 'NOT_FOUND', `Endpoint ${req.method} ${req.originalUrl} tidak ditemukan.`));
});
