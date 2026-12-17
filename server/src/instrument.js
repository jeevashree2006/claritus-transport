/**
 * Error tracking (Sentry). Imported first by server.js so it sees every error.
 * Off unless SENTRY_DSN is set in server/.env. No personal data is sent (sendDefaultPii is false).
 */
import 'dotenv/config';
import * as Sentry from '@sentry/node';

export const sentryEnabled = Boolean(process.env.SENTRY_DSN?.trim());

if (sentryEnabled) {
  Sentry.init({
    dsn: process.env.SENTRY_DSN.trim(),
    environment: process.env.SENTRY_ENVIRONMENT || process.env.NODE_ENV || 'development',
    release: process.env.GIT_SHA || undefined, // set GIT_SHA at deploy time to see which version broke
    sendDefaultPii: false,
    tracesSampleRate: Number(process.env.SENTRY_TRACES_SAMPLE_RATE) || 0, // 0 = errors only
  });
}
