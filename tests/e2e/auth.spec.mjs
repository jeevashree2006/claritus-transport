// Authentication (API). Wrong-password tests are kept few: the sign-in limiter allows 10 failures per IP.
import { expect, test } from '@playwright/test';
import { ADMIN, API, MD, authHeaders, login } from './helpers.mjs';

test.describe('Authentication', () => {
  test('admin signs in with valid credentials', async ({ request }) => {
    const res = await login(request, ADMIN);
    expect(res.status()).toBe(200);
    const { data } = await res.json();
    expect(data.token).toBeTruthy();
  });

  test('MD signs in with valid credentials', async ({ request }) => {
    const res = await login(request, MD);
    expect(res.status()).toBe(200);
    expect(JSON.stringify(await res.json()).toLowerCase()).toContain('md');
  });

  test('wrong password is refused and no token is returned', async ({ request }) => {
    const res = await login(request, { username: ADMIN.username, password: 'definitely-wrong' });
    expect(res.status()).toBe(401);
    const body = await res.json();
    expect(body.success).toBe(false);
    expect(JSON.stringify(body)).not.toMatch(/token/i);
  });

  test('unknown username gets the same answer as a wrong password (no user enumeration)', async ({ request }) => {
    const wrongPass = await (await login(request, { username: ADMIN.username, password: 'nope-nope' })).json();
    const noUser = await (await login(request, { username: `nobody_${Date.now()}`, password: 'nope-nope' })).json();
    expect(noUser.message).toBe(wrongPass.message);
  });

  test('empty username and password', async ({ request }) => {
    const res = await login(request, { username: '', password: '' });
    expect(res.status()).toBe(400);
    expect((await res.json()).message).toBe('Enter your username and password.');
  });

  test('protected API refuses a request without a token', async ({ request }) => {
    for (const path of ['/requirements', '/transporters', '/dashboard', '/settings', '/audit-logs']) {
      const res = await request.get(`${API}${path}`);
      expect(res.status(), path).toBe(401);
      expect((await res.json()).success).toBe(false);
    }
  });

  test('a tampered token is refused', async ({ request }) => {
    const headers = await authHeaders(request);
    const bad = headers.Authorization.slice(0, -4) + 'abcd';
    const res = await request.get(`${API}/requirements`, { headers: { Authorization: bad } });
    expect(res.status()).toBe(401);
    expect((await res.json()).message).toBe('Your session is not valid. Sign in again.');
  });

  test('a garbage token is refused', async ({ request }) => {
    const res = await request.get(`${API}/requirements`, { headers: { Authorization: 'Bearer not.a.token' } });
    expect(res.status()).toBe(401);
  });

  test('sign-in is recorded in the audit log', async ({ request }) => {
    await login(request, ADMIN);
    const headers = await authHeaders(request);
    const res = await request.get(`${API}/audit-logs?module=auth`, { headers });
    expect(res.ok()).toBeTruthy();
    expect(JSON.stringify(await res.json())).toMatch(/sign_in|Signed in|sign in/i);
  });
});
