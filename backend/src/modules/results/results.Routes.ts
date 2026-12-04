import { Router } from 'express';
import { ResultsController } from './Results.Controller';

export function createResultsRouter(controller: ResultsController): Router {
  const router = Router({ mergeParams: true });

  router.get('/leads', controller.listLeads);

  return router;
}
