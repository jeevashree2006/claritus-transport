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

export async function changePassword(req, res) {
  const current = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
  const next = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
  if (!current) throw new AppError('Enter your current password.', 400, { errors: { currentPassword: 'Enter your current password.' } });
  if (!next) throw new AppError('Enter a new password.', 400, { errors: { newPassword: 'Enter a new password.' } });
  if (current.length > 1000 || next.length > 1000) throw new AppError('That password is too long.', 400);

  // Guessing the current password is limited like sign-in is.
  const ip = req.ip || 'unknown';
  const key = `pw:${String(req.user.username || req.user.id).toLowerCase()}`;
  const wait = lockedMinutes(ip, key);
  if (wait) throw new AppError(`Too many wrong passwords. Try again in ${wait} minute${wait === 1 ? '' : 's'}.`, 429);

  try {
    await authService.changePassword(req.user.id, current, next);
  } catch (error) {
    if (error.statusCode === 400 && error.details?.errors?.currentPassword) recordFailure(ip, key);
    throw error;
  }
  recordSuccess(ip, key);
  // The password itself is never written down: only the fact that it changed.
  await recordAudit({ req, user: req.user, module: 'auth', action: 'password_changed', summary: 'Changed own password',
    recordType: 'users', recordId: req.user.id, recordLabel: req.user.name });
  return sendSuccess(res, { message: 'Password changed.' });
}
