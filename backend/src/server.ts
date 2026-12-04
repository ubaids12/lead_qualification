import { Server } from 'node:http';
import { buildApp } from './app';
import { createApiContainer } from './container/createApiContainer';

async function bootstrap(): Promise<void> {
  const container = createApiContainer();
  await container.initialize();

  const app = buildApp(container);
  const port = container.config.port;

  const server: Server = app.listen(port, () => {
    console.log(`[API] Server listening on port ${port} (${container.config.nodeEnv})`);
  });

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    console.log(`[API] Received ${signal}. Shutting down gracefully...`);

    server.close(async () => {
      try {
        await container.shutdown();
        console.log('[API] Shutdown complete.');
        process.exit(0);
      } catch (error) {
        console.error('[API] Error during shutdown:', error);
        process.exit(1);
      }
    });
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

bootstrap().catch((error) => {
  console.error('[API] Fatal startup error:', error);
  process.exit(1);
});
