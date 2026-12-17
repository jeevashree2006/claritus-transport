/**
 * 404 handler for unknown routes + the central error handler.
 * Register both LAST in app.js.
 */
import * as Sentry from '@sentry/node';
import { logger } from '../utils/logger.js';
import { isProduction } from '../config/env.js';
import { AppError } from '../utils/AppError.js';
import { sendError } from '../utils/response.js';

export function notFound(req, _res, next) {
  next(new AppError(`Route not found: ${req.method} ${req.originalUrl}`, 404));
}

export function errorHandler(err, _req, res, _next) {
  // Malformed JSON body sent by the client
  if (err.type === 'entity.parse.failed') {
    return sendError(res, { status: 400, message: 'The request body is not valid JSON.' });
  }
  // Body over the size limit (express.json limit)
  if (err.type === 'entity.too.large') {
    return sendError(res, { status: 413, message: 'The request is too large.' });
  }
  // A duplicate the database refused (e.g. two requests saving the same thing at once)
  if (err.code === 'ER_DUP_ENTRY') {
    return sendError(res, { status: 409, message: 'This was already saved. Refresh the page to see the latest.' });
  }

  if (err instanceof AppError) {
    return sendError(res, { status: err.statusCode, message: err.message, data: err.details });
  }

  // Unexpected error: log the details on the server (and to Sentry). They are shown to the client only when
  // NODE_ENV=development is set explicitly (an unset NODE_ENV no longer leaks database messages).
  logger.error('[error]', err);
  if (process.env.SENTRY_DSN) Sentry.captureException(err);
  const showDetails = !isProduction && process.env.NODE_ENV === 'development';
  return sendError(res, {
    status: 500,
    message: showDetails ? err.message || 'Something went wrong.' : 'Something went wrong. Try again.',
  });
}
