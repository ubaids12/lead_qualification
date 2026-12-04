import { Router } from 'express';
import { PromptController } from './Prompt.Controller';

export function createPromptRouter(controller: PromptController): Router {
  const router = Router({ mergeParams: true });

  router.get('/', controller.getPrompts);
  router.post('/generate', controller.generate);
  router.patch('/:type', controller.update);
  router.post('/approve', controller.approve);

  return router;
}
