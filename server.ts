import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { securityHeadersMiddleware } from './server/middleware/auth.ts';
import { apiRouter, flowWebhookRouter } from './server/routes/apiRouter.ts';
import { loadTgConfigFromDisk, syncTelegramScannerLoop } from './server/services/telegramAlertService.ts';
import { errorHandlerMiddleware, requestIdMiddleware } from './server/utils/errors.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const isProd = process.env.NODE_ENV === 'production';
const PORT = process.env.PORT ? Number.parseInt(process.env.PORT, 10) : 3000;

export function createApp(options?: { attachSpa?: (app: express.Express) => void }) {
  const app = express();
  app.set('trust proxy', 1);
  app.use(requestIdMiddleware);
  app.use(securityHeadersMiddleware);
  app.use(express.json({ limit: '1mb' }));

  app.use('/api', apiRouter);
  app.use(flowWebhookRouter);

  if (options?.attachSpa) {
    options.attachSpa(app);
  }

  app.use(errorHandlerMiddleware);
  return app;
}

async function startServer() {
  const vite = !isProd
    ? await createViteServer({
        server: { middlewareMode: true },
        appType: 'spa',
      })
    : null;

  const app = createApp({
    attachSpa: targetApp => {
      if (vite) {
        targetApp.use(vite.middlewares);
      } else {
        targetApp.use(express.static(path.resolve(__dirname, 'dist')));
        targetApp.get('*', (_req, res) => {
          res.sendFile(path.resolve(__dirname, 'dist', 'index.html'));
        });
      }
    },
  });

  loadTgConfigFromDisk();
  syncTelegramScannerLoop();

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ArahMarket server listening on port ${PORT}`);
  });
}

const isEntryPoint = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isEntryPoint) {
  startServer().catch(err => {
    console.error('Fatal server startup error:', err);
    process.exit(1);
  });
}
