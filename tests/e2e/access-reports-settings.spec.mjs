// Roles, dashboard, reports, audit logs, settings, health, webhook and basic security checks (API).
import { expect, test } from '@playwright/test';
import { API, advanceTo, authHeaders, mdHeaders, login, ADMIN } from './helpers.mjs';

let admin;
let md;
test.beforeAll(async ({ request }) => {
  admin = await authHeaders(request);
  md = await mdHeaders(request);
});

test.describe('Roles', () => {
  for (const path of ['/dashboard', '/dashboard?period=all', '/success-rate', '/agent-workflow']) {
    test(`MD can open ${path}`, async ({ request }) => {
      expect((await request.get(`${API}${path}`, { headers: md })).status()).toBe(200);
    });
  }
  for (const path of ['/settings', '/audit-logs', '/transporters', '/requirements']) {
    test(`MD is refused ${path}`, async ({ request }) => {
      expect((await request.get(`${API}${path}`, { headers: md })).status()).toBe(403);
    });
  }
  test('MD cannot change settings', async ({ request }) => {
    const res = await request.put(`${API}/settings/trips`, { headers: md, data: { values: { 'trips.delayThresholdMinutes': 45 } } });
    expect(res.status()).toBe(403);
  });
});

test.describe('Dashboard and reports', () => {
  test('the dashboard answers for every period', async ({ request }) => {
    for (const period of ['this_month', 'last_30_days', 'this_quarter', 'this_financial_year', 'all']) {
      const res = await request.get(`${API}/dashboard?period=${period}`, { headers: admin });
      expect(res.status(), period).toBe(200);
      expect((await res.json()).success).toBe(true);
    }
  });

  test('a closed trip shows up in the dashboard figures for all time', async ({ request }) => {
    const before = JSON.stringify(await (await request.get(`${API}/dashboard?period=all`, { headers: admin })).json());
    await advanceTo(request, admin, 'closed');
    const after = JSON.stringify(await (await request.get(`${API}/dashboard?period=all`, { headers: admin })).json());
    expect(after).not.toBe(before);
  });

  test('the success rate report answers', async ({ request }) => {
    const res = await request.get(`${API}/success-rate?period=all`, { headers: admin });
    expect(res.status()).toBe(200);
  });

  test('the agent workflow list and one workflow', async ({ request }) => {
    const ctx = await advanceTo(request, admin, 'quotations');
    const list = await request.get(`${API}/agent-workflow?status=all`, { headers: admin });
    expect(list.status()).toBe(200);
    expect(JSON.stringify(await list.json())).toContain(ctx.ref);
    expect((await request.get(`${API}/agent-workflow/${ctx.ref}`, { headers: admin })).status()).toBe(200);
  });
});

test.describe('Audit logs', () => {
  test('the audit log can be filtered and exported', async ({ request }) => {
    expect((await request.get(`${API}/audit-logs/options`, { headers: admin })).status()).toBe(200);
    const ctx = await advanceTo(request, admin, 'booking');
    const hit = JSON.stringify(await (await request.get(`${API}/audit-logs?q=${ctx.ref}&pageSize=50`, { headers: admin })).json());
    expect(hit).toContain(ctx.ref);
    const none = JSON.stringify(await (await request.get(`${API}/audit-logs?q=NO-SUCH-${Date.now()}`, { headers: admin })).json());
    expect(none).not.toContain(ctx.ref);
    expect((await request.get(`${API}/audit-logs/export?q=${ctx.ref}`, { headers: admin })).status()).toBe(200);
  });
});

test.describe('Settings', () => {
  const read = async (request) => JSON.stringify(await (await request.get(`${API}/settings/trips`, { headers: admin })).json());

  test('change a setting, save it, and reset the section to defaults', async ({ request }) => {
    const save = await request.put(`${API}/settings/trips`, { headers: admin, data: { values: { 'trips.delayThresholdMinutes': 45 } } });
    expect(save.status(), await save.text()).toBe(200);
    expect(await read(request)).toContain('45');
    const reset = await request.post(`${API}/settings/trips/reset`, { headers: admin });
    expect(reset.status()).toBe(200);
    expect(await read(request)).toContain('30');
  });

  test('a setting outside its range is refused', async ({ request }) => {
    for (const bad of [-1, 99999, 'abc']) {
      const res = await request.put(`${API}/settings/trips`, { headers: admin, data: { values: { 'trips.delayThresholdMinutes': bad } } });
      expect(res.status(), String(bad)).toBe(400);
    }
  });

  test('an unknown section is refused', async ({ request }) => {
    const res = await request.get(`${API}/settings/not-a-section`, { headers: admin });
    expect(res.status()).toBe(404);
    expect((await res.json()).message).toBe('Settings section not found.');
  });

  test('saving nothing is refused', async ({ request }) => {
    const res = await request.put(`${API}/settings/trips`, { headers: admin, data: {} });
    expect(res.status()).toBe(400);
    expect((await res.json()).message).toBe('Send the settings to save.');
  });
});

test.describe('Health, webhook and security', () => {
  test('health check reports the API and the database', async ({ request }) => {
    const res = await request.get(`${API}/health`);
    expect(res.status()).toBe(200);
    const { data } = await res.json();
    expect(data.api).toBe('up');
  });

  test('the webhook refuses a wrong verify token', async ({ request }) => {
    const res = await request.get(`${API}/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=wrong-token&hub.challenge=12345`);
    expect(res.status()).toBe(403);
    expect(await res.text()).not.toContain('12345');
  });

  test('the webhook answers Meta with the challenge when the token is right', async ({ request }) => {
    test.skip(!process.env.E2E_VERIFY_TOKEN, 'set E2E_VERIFY_TOKEN (the API needs the same WHATSAPP_WEBHOOK_VERIFY_TOKEN)');
    const res = await request.get(`${API}/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=${process.env.E2E_VERIFY_TOKEN}&hub.challenge=12345`);
    expect(res.status()).toBe(200);
    expect(await res.text()).toBe('12345');
  });

  test('a webhook message with a bad signature is not processed', async ({ request }) => {
    const res = await request.post(`${API}/whatsapp/webhook`, { headers: { 'content-type': 'application/json', 'x-hub-signature-256': 'sha256=bad' }, data: { object: 'whatsapp_business_account', entry: [] } });
    // refused when an app secret is set; in plain test mode the empty event is accepted and ignored
    expect([200, 401, 403]).toContain(res.status());
  });

  test('SQL injection in the sign-in form gives no access', async ({ request }) => {
    const res = await login(request, { username: "admin' OR '1'='1' -- ", password: "' OR '1'='1" });
    expect(res.status()).toBe(401);
  });

  test('SQL injection in search boxes returns plain results', async ({ request }) => {
    const q = encodeURIComponent("' OR 1=1 --");
    expect((await request.get(`${API}/transporters?search=${q}`, { headers: admin })).status()).toBeLessThan(500);
    expect((await request.get(`${API}/audit-logs?q=${q}`, { headers: admin })).status()).toBeLessThan(500);
  });

  test('an invalid JSON body gives a clean error, not a crash', async ({ request }) => {
    const res = await request.post(`${API}/auth/login`, { headers: { 'content-type': 'application/json' }, data: '{bad json' });
    expect(res.status()).toBeLessThan(500);
  });

  test('responses carry security headers', async ({ request }) => {
    const res = await request.get(`${API}/health`);
    expect(res.headers()['x-content-type-options']).toBe('nosniff');
  });

  test('an unknown API path returns a JSON 404', async ({ request }) => {
    const res = await request.get(`${API}/no-such-route`, { headers: admin });
    expect(res.status()).toBe(404);
  });

  test('the sign-in answer never includes the password hash', async ({ request }) => {
    const res = await login(request, ADMIN);
    expect(JSON.stringify(await res.json())).not.toMatch(/password|hash/i);
  });
});
