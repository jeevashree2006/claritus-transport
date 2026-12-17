/**
 * Auth HTTP handlers: validate input, call the service, send the response.
 */
import { AppError } from '../../utils/AppError.js';
import { sendSuccess } from '../../utils/response.js';
import * as authService from './auth.service.js';
import { recordAudit } from '../audit-logs/audit-logs.service.js';
import { lockedMinutes, recordFailure, recordSuccess, startAttempt } from '../../utils/loginLimiter.js';

export async function login(req, res) {
  const username = typeof req.body?.username === 'string' ? req.body.username : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';

  if (!username.trim() || !password) {
    throw new AppError('Enter your username and password.', 400);
  }

  // No real username is this long: refuse it without keeping it in the wrong-password memory.
  if (username.length > 150 || password.length > 1000) throw new AppError('Username or password is wrong.', 401);

  const ip = req.ip || 'unknown';
  const key = username.trim().toLowerCase();
  const wait = lockedMinutes(ip, key);
  if (wait) {
    throw new AppError(`Too many wrong passwords. Try again in ${wait} minute${wait === 1 ? '' : 's'}.`, 429);
  }

  let result;
  const finished = startAttempt(ip, key);
  try {
    result = await authService.login(username, password);
    finished();
    recordSuccess(ip, key);
  } catch (error) {
    if (error.statusCode === 401) recordFailure(ip, key);
    finished();
    if (error.statusCode === 401 || error.statusCode === 403) {
      await recordAudit({ req, user: {}, module: 'auth', action: 'sign_in_failed', summary: 'Failed sign-in',
        // Only a real account's username is kept: a mistyped password typed into the username box must not be stored.
        recordType: 'users', recordLabel: (await authService.knownUsername(username)) || '(unknown username)',
        newValues: { reason: error.message } });
    }
    throw error;
  }
  await recordAudit({ req, user: result.user, module: 'auth', action: 'sign_in', summary: 'Signed in',
    recordType: 'users', recordId: result.user.id, recordLabel: result.user.name });
  return sendSuccess(res, { message: 'Signed in.', data: result });
}

export async function me(req, res) {
  const user = await authService.getUserById(req.user.id);
  return sendSuccess(res, { message: 'Signed-in user.', data: { user } });
}
