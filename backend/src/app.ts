import cors from 'cors';
import express, { Express, Request, Response } from 'express';
import type { ApiContainer } from './container/createApiContainer';
import { createAnalyticsRouter } from './modules/analytics/analytics.Routes';
import { createCampaignRouter } from './modules/campaign/campaign.Routes';
import { createExportRouter } from './modules/export/export.Routes';
import { createPromptRouter } from './modules/prompt/prompt.Routes';
import { createQualificationRouter } from './modules/qualification/qualification.Routes';
import { createResultsRouter } from './modules/results/results.Routes';
import { createUploadRouter } from './modules/upload/upload.Routes';

export function buildApp(container: ApiContainer): Express {
  const app = express();

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use(
    cors({
      origin: container.config.corsOrigin,
      credentials: true,
    }),
  );
  app.use(express.json({ limit: '1mb' }));

  app.use((req, res, next) => {
    const startedAt = Date.now();
    console.log(`[HTTP] -> ${req.method} ${req.originalUrl}`);
    res.on('finish', () => {
      const durationMs = Date.now() - startedAt;
      console.log(`[HTTP] <- ${req.method} ${req.originalUrl} ${res.statusCode} (${durationMs}ms)`);
    });
    next();
  });

  app.get('/api/health', async (_req: Request, res: Response) => {
    const [database, storage] = await Promise.all([
      container.prismaManager.healthCheck(),
      container.checkStorageHealth(),
    ]);
    const queue = container.queueManager.isRunning();
    const healthy = database && queue && storage;

    if (!healthy) {
      console.warn('[Health] Degraded services:', { database, queue, storage });
    }

    res.status(healthy ? 200 : 503).json({
      status: healthy ? 'ok' : 'degraded',
      timestamp: new Date().toISOString(),
      services: {
        database,
        queue,
        storage,
      },
    });
  });

  app.use('/api/campaigns', createCampaignRouter(container.campaignController));
  app.use('/api/campaigns/:id/uploads', createUploadRouter(container.uploadController));
  app.use('/api/campaigns/:id/prompts', createPromptRouter(container.promptController));
  app.use('/api/campaigns/:id/exports', createExportRouter(container.exportController));
  app.use('/api/campaigns/:id', createResultsRouter(container.resultsController));
  app.use('/api/campaigns/:id', createAnalyticsRouter(container.analyticsController));
  app.use('/api/campaigns/:id', createQualificationRouter(container.qualificationController));

  app.use(container.errorHandler.handle);

  return app;
}

export const createApp = buildApp;
