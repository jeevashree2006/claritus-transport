/**
 * One logger for the whole server (Pino: JSON lines in production, readable lines in development).
 * Use it like console: logger.info('[db] Connected'), logger.warn(`...${e.message}`), logger.error('[x]', err).
 * Reads NODE_ENV and LOG_LEVEL directly so it can load before config/env.js.
 */
import { format } from 'node:util';
import pino from 'pino';

const production = process.env.NODE_ENV === 'production';

const base = pino({
  level: process.env.LOG_LEVEL || 'info',
  redact: ['req.headers.authorization', 'req.headers["x-hub-signature-256"]'],
  ...(production ? {} : { transport: { target: 'pino-pretty', options: { colorize: true, translateTime: 'HH:MM:ss' } } }),
});

const write = (level) => (...args) => {
  const err = args.find((a) => a instanceof Error);
  if (err) base[level]({ err }, format(...args.map((a) => (a instanceof Error ? a.message : a))));
  else base[level](format(...args));
};

export const logger = { info: write('info'), warn: write('warn'), error: write('error'), pino: base };
