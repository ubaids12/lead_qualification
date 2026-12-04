import { Router } from 'express';
import { ExportController } from './Export.Controller';

export function createExportRouter(controller: ExportController): Router {
  const router = Router({ mergeParams: true });

  router.post('/', controller.create);
  router.get('/', controller.list);
  router.get('/:exportId', controller.getById);

  return router;
}
