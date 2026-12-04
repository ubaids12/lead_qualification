import { Router } from 'express';
import { AnalyticsController } from './Analytics.Controller';

export function createAnalyticsRouter(controller: AnalyticsController): Router {
  const router = Router({ mergeParams: true });

  router.get('/analytics', controller.getAnalytics);

  return router;
}
