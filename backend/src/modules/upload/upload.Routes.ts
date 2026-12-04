import { Router } from 'express';
import { UploadController } from './Upload.Controller';

export function createUploadRouter(controller: UploadController): Router {
  const router = Router({ mergeParams: true });

  router.get('/', controller.list);
  router.post('/init', controller.init);
  router.post('/:fileId/complete', controller.complete);
  router.post('/:fileId/abort', controller.abort);

  return router;
}
