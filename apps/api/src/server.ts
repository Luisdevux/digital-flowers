import { buildApp } from './app.js';
import { loadEnv } from './config/env.js';
import { MongoDatabase } from './database/mongo.js';

async function main(): Promise<void> {
  const env = loadEnv();
  const db = new MongoDatabase(env.MONGODB_URI, env.MONGODB_DB_NAME);

  await db.connect();
  const app = await buildApp({ env, db });

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    app.log.info({ signal }, 'Shutting down gracefully');
    try {
      await app.close();
      await db.disconnect();
      process.exit(0);
    } catch (error) {
      app.log.error({ err: error }, 'Error during graceful shutdown');
      process.exit(1);
    }
  };

  process.once('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.once('SIGTERM', () => {
    void shutdown('SIGTERM');
  });

  await app.listen({ host: env.API_HOST, port: env.API_PORT });
}

main().catch((error: unknown) => {
  console.error('Fatal startup error:', error);
  process.exit(1);
});
