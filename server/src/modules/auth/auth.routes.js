import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { authenticate } from '../../middleware/auth.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import * as authController from './auth.controller.js';

const router = Router();

// Slow down password guessing: 10 failed attempts per 15 minutes per IP (successful logins don't count).
// LOGIN_RATE_LIMIT only exists so repeated automated test runs are not locked out; leave it unset in production.
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: Number(process.env.LOGIN_RATE_LIMIT) || 10,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: (req, res) =>
    res.status(429).json({
      success: false,
      message: 'Too many failed sign-in attempts. Try again in 15 minutes.',
      data: null,
    }),
});

// POST /api/auth/login  -> { token, user }
router.post('/login', loginLimiter, asyncHandler(authController.login));

// GET /api/auth/me      -> { user }   (requires Bearer token)
router.get('/me', authenticate, asyncHandler(authController.me));

export default router;
