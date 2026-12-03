/**
 * 404 handler for unknown routes + the central error handler.
 * Register both LAST in app.js.
 */
import { isProduction } from '../config/env.js';
import { AppError } from '../utils/AppError.js';
import { sendError } from '../utils/response.js';

export function notFound(req, _res, next) {
  next(new AppError(`Route not found: ${req.method} ${req.originalUrl}`, 404));
}

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, _req, res, _next) {
  // Malformed JSON body sent by the client
  if (err.type === 'entity.parse.failed') {
    return sendError(res, { status: 400, message: 'The request body is not valid JSON.' });
  }

  if (err instanceof AppError) {
    return sendError(res, { status: err.statusCode, message: err.message, data: err.details });
  }

  // Unexpected error: log the details on the server. They are shown to the client only when
  // NODE_ENV=development is set explicitly (an unset NODE_ENV no longer leaks database messages).
  console.error('[error]', err);
  const showDetails = !isProduction && process.env.NODE_ENV === 'development';
  return sendError(res, {
    status: 500,
    message: showDetails ? err.message || 'Something went wrong.' : 'Something went wrong. Try again.',
  });
}
