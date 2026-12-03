/**
 * Authentication and authorization middleware.
 *
 *   router.get('/', authenticate, authorize(ROLES.ADMIN), handler);
 *   router.get('/', authenticate, authorize(ROLES.ADMIN, ROLES.MD), handler);
 */
import jwt from 'jsonwebtoken';
import { pool } from '../config/db.js';
import { env } from '../config/env.js';
import { AppError } from '../utils/AppError.js';

// The user's current state is read from the database (not only the token), so a deactivated
// user or a changed role takes effect within this many milliseconds instead of at token expiry.
const USER_CACHE_MS = 15_000;
const userCache = new Map(); // id -> { at, user | null }

async function loadUser(id) {
  const hit = userCache.get(id);
  if (hit && Date.now() - hit.at < USER_CACHE_MS) return hit.user;
  const [rows] = await pool.query(
    `SELECT u.id, u.username, u.is_active, r.code AS role
       FROM users u JOIN roles r ON r.id = u.role_id
      WHERE u.id = ? LIMIT 1`,
    [id]
  );
  const row = rows[0];
  const user = row && row.is_active ? { id: row.id, role: row.role, username: row.username } : null;
  userCache.set(id, { at: Date.now(), user });
  if (userCache.size > 5000) userCache.clear();
  return user;
}

/** Requires a valid "Authorization: Bearer <token>" header and sets req.user. */
export async function authenticate(req, _res, next) {
  const header = req.headers.authorization || '';
  const [scheme, token] = header.split(' ');

  if (scheme !== 'Bearer' || !token) {
    return next(new AppError('Sign in to continue.', 401));
  }

  let payload;
  try {
    payload = jwt.verify(token, env.jwt.secret);
  } catch (error) {
    const message =
      error.name === 'TokenExpiredError'
        ? 'Your session has expired. Sign in again.'
        : 'Your session is not valid. Sign in again.';
    return next(new AppError(message, 401));
  }

  try {
    const user = await loadUser(Number(payload.sub));
    if (!user) return next(new AppError('Your session is not valid. Sign in again.', 401));
    req.user = user; // role comes from the database, not the token
    return next();
  } catch (error) {
    return next(error);
  }
}

/** Allows the request only if req.user.role is one of the given roles. */
export function authorize(...allowedRoles) {
  return (req, _res, next) => {
    if (!req.user) {
      return next(new AppError('Sign in to continue.', 401));
    }
    if (!allowedRoles.includes(req.user.role)) {
      return next(new AppError("You don't have access to this.", 403));
    }
    return next();
  };
}
