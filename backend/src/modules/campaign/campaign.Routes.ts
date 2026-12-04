import { Router } from 'express';
import { CampaignController } from './Campaign.Controller';

export function createCampaignRouter(controller: CampaignController): Router {
  const router = Router();

  router.post('/', controller.create);
  router.get('/', controller.list);
  router.get('/:id', controller.getById);
  router.get('/:id/status', controller.getStatus);
  router.patch('/:id', controller.update);
  router.delete('/:id', controller.remove);

  return router;
}
