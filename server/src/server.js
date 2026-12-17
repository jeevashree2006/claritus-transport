/**
 * Entry point: checks the database connection, then starts listening.
 */
import './instrument.js';
import * as Sentry from '@sentry/node';
import { logger } from './utils/logger.js';
import app from './app.js';
import { env } from './config/env.js';
import { pool, testConnection } from './config/db.js';

// Errors outside a request (background worker, timers) are logged and reported. A crash is reported, then the process exits so PM2 restarts it.
process.on('unhandledRejection', (reason) => {
  logger.error('[process] Unhandled rejection:', reason instanceof Error ? reason : new Error(String(reason)));
  Sentry.captureException(reason);
});
process.on('uncaughtException', async (error) => {
  logger.error('[process] Uncaught exception:', error);
  Sentry.captureException(error);
  await Sentry.flush(2000).catch(() => {});
  process.exit(1);
});

async function start() {
  try {
    await testConnection();
    logger.info(`[db] Connected to MySQL at ${env.db.host}:${env.db.port}/${env.db.name}`);
  } catch (error) {
    logger.error(
      `\n[db] Could not connect to MySQL at ${env.db.host}:${env.db.port}/${env.db.name}\n` +
        `     ${error.code || ''} ${error.message}\n` +
        '     Check DB_HOST, DB_PORT, DB_USER, DB_PASSWORD and DB_NAME in server/.env,\n' +
        '     and run "npm run db:setup" if the database has not been created yet.\n'
    );
    process.exit(1);
  }

  const server = app.listen(env.port, () => {
    logger.info(`[api] Claritas Transport API listening on http://localhost:${env.port}`);
  });

  // Close cleanly on Ctrl+C / container stop.
  const shutdown = () => {
    server.close(async () => {
      await pool.end().catch(() => {});
      process.exit(0);
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

start();
