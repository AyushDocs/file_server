import app from './app.js';
import config from './config.js';
import { pool } from './db/pool.js';
import { runMigrations } from './db/migrate.js';
import { redis } from './lib/redis.js';
import * as storage from './services/storage.js';

async function main() {
  await runMigrations();
  console.log('[db] migrations applied');

  if (config.storageBackend === 's3') {
    await storage.ensureBucket();
    console.log(`[storage] s3 backend ready: s3://${config.s3Bucket} @ ${config.s3Endpoint}`);
  }

  const server = app.listen(config.port, () => {
    console.log(`[server] listening on http://localhost:${config.port} (${config.env})`);
  });

  const shutdown = async (signal) => {
    console.log(`[server] ${signal} received, shutting down...`);
    server.close();
    try {
      await Promise.allSettled([pool.end(), redis.quit()]);
    } finally {
      process.exit(0);
    }
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('[fatal]', err);
  process.exit(1);
});
