/**
 * Unit/integration tests that need no database: the app is started on a random port with the
 * database and WhatsApp deliberately unreachable. Run: npm test --prefix server
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';

Object.assign(process.env, {
  DB_HOST: '127.0.0.1',
  DB_PORT: '1', // nothing listens here, so no test can touch a real database
  DB_USER: 'test',
  DB_PASSWORD: 'test',
  DB_NAME: 'test',
  JWT_SECRET: 'test-secret-test-secret-test-secret',
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  WHATSAPP_ACCESS_TOKEN: ' ',
  WHATSAPP_PHONE_NUMBER_ID: ' ',
  OPENROUTER_API_KEY: ' ',
  ANTHROPIC_API_KEY: ' ',
});

let server;
let base;

before(async () => {
  const { default: app } = await import('../src/app.js');
  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server?.close();
  setTimeout(() => process.exit(0), 100).unref(); // the agent worker's timers would keep the process open
});

const post = (path, body) =>
  fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

describe('API basics', () => {
  test('unknown route returns the standard error shape', async () => {
    const res = await fetch(`${base}/api/nope`);
    assert.equal(res.status, 404);
    const body = await res.json();
    assert.equal(body.success, false);
    assert.match(body.message, /Route not found/);
  });

  test('protected routes refuse requests without a token', async () => {
    for (const path of ['/api/requirements', '/api/transporters', '/api/settings', '/api/audit-logs', '/api/dashboard']) {
      const res = await fetch(base + path);
      assert.equal(res.status, 401, path);
    }
  });

  test('a bad token is refused', async () => {
    const res = await fetch(`${base}/api/requirements`, { headers: { Authorization: 'Bearer not-a-real-token' } });
    assert.equal(res.status, 401);
  });

  test('malformed JSON gets a clean 400', async () => {
    const res = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{oops' });
    assert.equal(res.status, 400);
    assert.equal((await res.json()).success, false);
  });

  test('security headers are set and the framework is not advertised', async () => {
    const res = await fetch(`${base}/api/nope`);
    assert.equal(res.headers.get('x-powered-by'), null);
    assert.ok(res.headers.get('x-content-type-options'));
  });
});

describe('WhatsApp webhook', () => {
  test('refuses a verification call with the wrong token', async () => {
    const res = await fetch(`${base}/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=1`);
    assert.equal(res.status, 403);
  });

  test('refuses a message with no valid signature', async () => {
    const res = await post('/api/whatsapp/webhook', { entry: [] });
    assert.equal(res.status, 401);
  });
});

describe('sign-in', () => {
  test('requires username and password', async () => {
    const res = await post('/api/auth/login', {});
    assert.equal(res.status, 400);
  });

  test('locks a username out after 5 wrong passwords, but not other usernames', async () => {
    const { lockedMinutes, recordFailure, recordSuccess } = await import('../src/utils/loginLimiter.js');
    const ip = '203.0.113.7';
    for (let i = 0; i < 4; i += 1) recordFailure(ip, 'lock-test-user');
    assert.equal(lockedMinutes(ip, 'lock-test-user'), 0);
    recordFailure(ip, 'lock-test-user');
    assert.ok(lockedMinutes(ip, 'lock-test-user') > 0);
    assert.equal(lockedMinutes(ip, 'someone-else'), 0);
    recordSuccess(ip, 'someone-else');
  });

});

describe('driver details reader (rules)', () => {
  test('reads a name and a spaced phone number sent in one message', async () => {
    const { ruleTripDetails } = await import('../src/modules/agent/agent.reader.js');
    for (const text of ['Ravi 98765 43210', 'Ravi 9876543210', 'Ravi, 98765-43210', 'Ravi +91 98765 43210']) {
      const r = ruleTripDetails(text);
      assert.equal(r.driverName, 'Ravi', text);
      assert.equal(r.driverMobile, '9876543210', text);
    }
  });

  test('keeps what it has when only one part arrives', async () => {
    const { ruleTripDetails } = await import('../src/modules/agent/agent.reader.js');
    assert.equal(ruleTripDetails('Ravi').driverMobile, '');
    assert.equal(ruleTripDetails('98765 43210').driverName, '');
    const both = ruleTripDetails('98765 43210\nravi');
    assert.equal(both.driverName, 'ravi');
    assert.equal(both.driverMobile, '9876543210');
  });
});
