// Rate limits. These lock the sign-in / the API for this IP for a while, so they only run when asked for
// and run last (file name). Use:  E2E_RATE_LIMIT=1 npm run test:e2e
import { expect, test } from '@playwright/test';
import { ADMIN, API, login } from './helpers.mjs';

test.skip(!process.env.E2E_RATE_LIMIT, 'set E2E_RATE_LIMIT=1 to run (it locks sign-in for 15 minutes)');

test('login lockout after 10 wrong passwords', async ({ request }) => {
  const LIMIT = Number(process.env.E2E_LOGIN_LIMIT) || 10; // the API's LOGIN_RATE_LIMIT, default 10
  for (let i = 0; i < LIMIT; i++) expect((await login(request, { username: ADMIN.username, password: `wrong-${i}` })).status()).toBe(401);
  const locked = await login(request, { username: ADMIN.username, password: 'wrong-final' });
  expect(locked.status()).toBe(429);
  expect((await locked.json()).success).toBe(false);
});

test('general API limit answers 429 but health is never limited', async ({ request }) => {
  let limited = 0;
  const API_LIMIT = Number(process.env.E2E_API_LIMIT) || 300; // the API's API_RATE_LIMIT, default 300
  for (let i = 0; i < API_LIMIT + 20; i++) {
    const res = await request.get(`${API}/no-such-route`);
    if (res.status() === 429) limited++;
  }
  expect(limited).toBeGreaterThan(0);
  expect((await request.get(`${API}/health`)).status()).toBe(200);
});
