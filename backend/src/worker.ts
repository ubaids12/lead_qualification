import { createWorkerContainer } from './container/createWorkerContainer';

async function bootstrap(): Promise<void> {
  const container = createWorkerContainer();
  await container.initialize();
  await container.workerManager.registerAll();

  console.log('[Worker] Worker process initialized and pg-boss workers registered.');

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    console.log(`[Worker] Received ${signal}. Shutting down gracefully...`);

    try {
      await container.shutdown();
      console.log('[Worker] Shutdown complete.');
      process.exit(0);
    } catch (error) {
      console.error('[Worker] Error during shutdown:', error);
      process.exit(1);
    }
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

bootstrap().catch((error) => {
  console.error('[Worker] Fatal startup error:', error);
  process.exit(1);
});
