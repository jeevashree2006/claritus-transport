/**
 * Express app: global middleware + route registration.
 * To add a module: create src/modules/<name>/<name>.routes.js and register it below.
 */
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import pinoHttp from 'pino-http';
import { env, isProduction } from './config/env.js';
import { errorHandler, notFound } from './middleware/errorHandler.js';
import { logger } from './utils/logger.js';
import agentRoutes, { mountAgent } from './modules/agent/agent.routes.js';
import voiceWebhook from './modules/agent/voice.webhook.js';
import agentWorkflowRoutes from './modules/agent-workflow/agent-workflow.routes.js';
import auditLogRoutes from './modules/audit-logs/audit-logs.routes.js';
import authRoutes from './modules/auth/auth.routes.js';
import dashboardRoutes from './modules/dashboard/dashboard.routes.js';
import healthRoutes from './modules/health/health.routes.js';
import requirementRoutes from './modules/requirements/requirements.routes.js';
import settingsRoutes from './modules/settings/settings.routes.js';
import successRateRoutes from './modules/success-rate/success-rate.routes.js';
import transporterRoutes from './modules/transporters/transporters.routes.js';

const app = express();

app.disable('x-powered-by');
// How many reverse proxies sit in front (Railway: 2) so rate limits see each user's real IP.
// TRUST_PROXY may be a number, true/false or a subnet; in production it defaults to 1 hop.
if (process.env.TRUST_PROXY) {
  const v = process.env.TRUST_PROXY;
  app.set('trust proxy', /^\d+$/.test(v) ? Number(v) : v === 'true' ? true : v === 'false' ? false : v);
} else if (isProduction) {
  app.set('trust proxy', 1);
}
app.use(helmet());
app.use(cors({ origin: env.clientUrl }));
// Meta sends bursts of delivery receipts, so the webhook gets a higher limit than the rest of the API.
app.use('/api/whatsapp', rateLimit({ windowMs: 60 * 1000, limit: 1000, standardHeaders: 'draft-7', legacyHeaders: false }));
mountAgent(app); // AI agent: WhatsApp webhook (needs the raw body, so before express.json) + background worker
app.use(express.json({ limit: '1mb' }));
app.use(
  pinoHttp({
    logger: logger.pino,
    autoLogging: { ignore: (req) => req.url === '/api/health' },
    customLogLevel: (_req, res, err) => (err || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info'),
  })
);

// General limit for the whole API: 300 requests per minute per IP. (Sign-in has its own, stricter limit.)
// API_RATE_LIMIT only exists so the automated tests (one IP, very fast) are not refused; leave it unset in production.
app.use(
  '/api',
  rateLimit({
    windowMs: 60 * 1000,
    limit: Number(process.env.API_RATE_LIMIT) || 300,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    skip: (req) => req.path === '/health',
    handler: (_req, res) => res.status(429).json({ success: false, message: 'Too many requests. Slow down and try again in a minute.', data: null }),
  })
);

// ---- Routes ---------------------------------------------------------------
app.use('/api/health', healthRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/requirements', requirementRoutes);
app.use('/api/transporters', transporterRoutes);
app.use('/api/audit-logs', auditLogRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api/success-rate', successRateRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/voice/plivo', voiceWebhook); // reminder calls: Plivo asks here what to play
app.use('/api/agent', agentRoutes);
app.use('/api/agent-workflow', agentWorkflowRoutes);

// ---- Errors (keep last) ---------------------------------------------------
app.use(notFound);
app.use(errorHandler);

export default app;
