import { Router } from 'express';
import { QualificationController } from './Qualification.Controller';

export function createQualificationRouter(controller: QualificationController): Router {
  const router = Router({ mergeParams: true });

  router.post('/qualify', controller.qualify);
  router.post('/pause', controller.pause);
  router.post('/resume', controller.resume);
  router.post('/stop-company-fit', controller.stopCompanyFit);
  router.post('/retry', controller.retry);
  router.get('/progress', controller.getProgress);

  return router;
}
