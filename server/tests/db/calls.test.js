/**
 * Reminder calls against a real database, one test per FRD acceptance scenario (AC-RC-01 to 15).
 * Run with: npm run test:calls --prefix server
 * It creates and drops its own database, <DB_NAME>_calls_test, on a LOCAL MySQL server only. Nothing is sent or dialled.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';

const serverDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const { env } = await import('../../src/config/env.js');
if (!['127.0.0.1', 'localhost', '::1'].includes(env.db.host)) throw new Error('These tests only run against a MySQL server on this computer (DB_HOST).');
const DB = `${env.db.name}_calls_test`;
Object.assign(process.env, {
  DB_NAME: DB,
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  WHATSAPP_ACCESS_TOKEN: ' ',
  WHATSAPP_PHONE_NUMBER_ID: ' ',
  OPENROUTER_API_KEY: ' ',
  ANTHROPIC_API_KEY: ' ',
  VOICE_PROVIDER: 'test',
  AGENT_WORKER: 'on', // read by the settings page; the worker itself is not started here
});
env.db.name = DB;
const admin = () => mysql.createConnection({ host: env.db.host, port: env.db.port, user: env.db.user, password: env.db.password });

let pool, calls, agent, chat, config, settings, dashboard;
const TEN_AM = () => {
  const d = new Date();
  d.setUTCHours(4, 30, 0, 0); // 10:00 am in India
  return d;
};
const EIGHT_PM = () => {
  const d = new Date();
  d.setUTCHours(14, 30, 0, 0);
  return d;
};
const q = async (sql, args) => (await pool.query(sql, args))[0];
const set = (values) => settings.saveSection('calls', Object.fromEntries(Object.entries(values).map(([k, v]) => [`calls.${k}`, v])), { user: { id: 1 } });
const allCalls = () => q('SELECT * FROM agent_calls ORDER BY id');
const last = async () => (await q('SELECT * FROM agent_calls ORDER BY id DESC LIMIT 1'))[0];
const outgoing = () => q("SELECT kind, lang, transporter_id, requirement_id, body FROM agent_messages WHERE direction = 'out' ORDER BY id");
const ago = (minutes) => q('UPDATE agent_contacts SET created_at = NOW() - INTERVAL ? MINUTE', [minutes]);
const callEndedAgo = (minutes) => q('UPDATE agent_calls SET ended_at = NOW() - INTERVAL ? MINUTE', [minutes]);

let reqNo = 0;
async function load({ from = 'Madhavaram (MVM)', to = 'Salem', days = 3, stage = 3 } = {}) {
  reqNo += 1;
  const [[f], [t], [v]] = await Promise.all([
    q('SELECT id FROM locations WHERE name = ?', [from]),
    q('SELECT id FROM locations WHERE name = ?', [to]),
    q('SELECT id FROM vehicle_types LIMIT 1'),
  ]);
  const r = await q(
    `INSERT INTO requirements (requirement_no, from_location_id, to_location_id, distance_km, material, quantity_tonnes, vehicle_type_id, loading_date, current_stage, created_by)
     VALUES (?, ?, ?, 340, 'waste paper', 10, ?, CURDATE() + INTERVAL ? DAY, ?, 1)`,
    [`REQ-9${String(reqNo).padStart(3, '0')}`, f.id, t.id, v.id, days, stage]
  );
  await q("INSERT INTO agent_runs (requirement_id, status) VALUES (?, 'enquiry_sent')", [r.insertId]);
  return r.insertId;
}
/** An enquiry sent 31 minutes ago that nobody answered. */
async function enquiry(requirementId, transporterId = 1, { step = 'enquiry', minutes = 31 } = {}) {
  const c = await q(
    `INSERT INTO agent_contacts (requirement_id, transporter_id, purpose, step, last_asked_at, created_at)
     VALUES (?, ?, 'quote', ?, NOW(), NOW() - INTERVAL ? MINUTE)`,
    [requirementId, transporterId, step, minutes]
  );
  return c.insertId;
}
const language = (id, lang) => q('INSERT INTO agent_transporter_prefs (transporter_id, language) VALUES (?, ?) ON DUPLICATE KEY UPDATE language = VALUES(language)', [id, lang]);
const allow = (id, pilot = true) => calls.setPermission(id, { allowed: true, pilot, note: 'Agreed by phone' }, { user: { id: 1 } });

before(async () => {
  const c = await admin();
  await c.query(`DROP DATABASE IF EXISTS ${mysql.escapeId(DB)}`);
  await c.end();
  const opts = { cwd: serverDir, env: process.env, stdio: 'pipe' };
  execFileSync(process.execPath, ['database/migrate.js'], opts);
  execFileSync(process.execPath, ['database/seed.js'], opts);
  ({ pool } = await import('../../src/config/db.js'));
  calls = await import('../../src/modules/agent/agent.calls.js');
  agent = await import('../../src/modules/agent/agent.service.js');
  chat = await import('../../src/modules/agent/agent.chat.js');
  ({ agentConfig: config } = await import('../../src/modules/agent/agent.config.js'));
  settings = await import('../../src/modules/settings/settings.service.js');
  dashboard = await import('../../src/modules/dashboard/dashboard.service.js');
});
after(async () => {
  await pool?.end();
  const c = await admin();
  await c.query(`DROP DATABASE IF EXISTS ${mysql.escapeId(DB)}`);
  await c.end();
});
beforeEach(async () => {
  process.env.VOICE_PROVIDER = 'test';
  for (const t of ['agent_calls', 'agent_messages', 'agent_contacts', 'requirements', 'agent_transporter_prefs', 'agent_call_permissions', 'app_settings']) await q(`DELETE FROM ${t}`);
  await q("UPDATE transporters SET mobile = '9840012345', is_active = 1 WHERE id = 1");
  await set({ enabled: true });
  await allow(1);
});

test('AC-RC-01: no reply in time, Tamil saved: one call, spoken in Tamil', async () => {
  await language(1, 'ta');
  await enquiry(await load());
  await calls.placeDueCalls(TEN_AM());
  await calls.placeDueCalls(TEN_AM());
  assert.equal((await allCalls()).length, 1);
  const heard = await calls.openCall((await last()).id);
  assert.equal(heard.kind, 'message');
  assert.match(heard.parts[0].text, /மாதவரம்.*சேலம்/);
  assert.doesNotMatch(heard.parts[0].text, /MVM|₹|\d{4,}/);
});

test('not called before the wait time, without permission, or when the enquiry is old or the loading date has passed', async () => {
  await enquiry(await load(), 1, { minutes: 29 });
  await enquiry(await load(), 2);
  await calls.placeDueCalls(TEN_AM());
  assert.equal((await allCalls()).length, 0);
  await ago(49 * 60);
  await calls.placeDueCalls(TEN_AM());
  await q('UPDATE requirements SET loading_date = CURDATE() - INTERVAL 2 DAY');
  await ago(31);
  await calls.placeDueCalls(TEN_AM());
  assert.equal((await allCalls()).length, 0);
});

test('AC-RC-02: no language saved, presses 2: Telugu is played and saved', async () => {
  await enquiry(await load(), 1, { step: 'language' });
  await calls.placeDueCalls(TEN_AM());
  const { id } = await last();
  const first = await calls.openCall(id);
  assert.equal(first.kind, 'language');
  assert.deepEqual(first.parts.map((p) => p.lang), ['ta', 'te', 'en']);
  const heard = await calls.pressKey(id, '2');
  assert.match(heard.parts[0].text, /మాధవరం.*సేలం/);
  assert.equal(await chat.langOf(1), 'te');
});

test('AC-RC-03: no valid key after the question is repeated: default language, nothing saved', async () => {
  await enquiry(await load(), 1, { step: 'language' });
  await calls.placeDueCalls(TEN_AM());
  const { id } = await last();
  assert.equal((await calls.openCall(id)).kind, 'language');
  assert.equal((await calls.openCall(id)).kind, 'language'); // the provider asks again: not a second question
  assert.equal((await calls.pressKey(id, '7')).kind, 'language');
  const heard = await calls.pressKey(id, '');
  assert.equal(heard.kind, 'message');
  assert.equal(heard.parts[0].lang, 'ta');
  assert.equal((await calls.pressKey(id, '1')).kind, 'message'); // too late to choose: the message again
  assert.equal(await calls.pressKey(id, ''), null); // nothing pressed: the call ends
  assert.equal((await q('SELECT language FROM agent_transporter_prefs WHERE transporter_id = 1 AND language IS NOT NULL')).length, 0);
});

/** A call saved but not dialled yet, as after a restart. */
async function queued(contactId, requirementId) {
  const c = await q("INSERT INTO agent_calls (transporter_id, phone, provider, test_mode) VALUES (1, '9840012345', 'test', 1)");
  await q('INSERT INTO agent_call_loads (call_id, contact_id, requirement_id, attempt) VALUES (?, ?, ?, 1)', [c.insertId, contactId, requirementId]);
}

test('AC-RC-04: a reply just before the call: not dialled, reason recorded', async () => {
  const r = await load();
  const c = await enquiry(r);
  await queued(c, r);
  await q("UPDATE agent_contacts SET status = 'replied', replied_at = NOW()");
  await calls.placeDueCalls(TEN_AM());
  const k = await last();
  assert.equal(k.status, 'cancelled');
  assert.match(k.note, /No longer needed/);
  assert.equal(k.provider_call_id, null);
});

test('AC-RC-05: the load moved to Rate approval: no call', async () => {
  const r = await load();
  await enquiry(r);
  await q('UPDATE requirements SET current_stage = 4');
  await calls.placeDueCalls(TEN_AM());
  assert.equal((await allCalls()).length, 0);
});

test('AC-RC-06: not answered: one retry after the gap, then it stops', async () => {
  await enquiry(await load());
  await calls.placeDueCalls(TEN_AM());
  await calls.finishCall((await last()).id, { outcome: 'not_answered' });
  await calls.placeDueCalls(TEN_AM());
  assert.equal((await allCalls()).length, 1, 'too early for the retry');
  await callEndedAgo(16);
  await calls.placeDueCalls(TEN_AM());
  assert.equal((await allCalls()).length, 2);
  await calls.finishCall((await last()).id, { outcome: 'busy' });
  await callEndedAgo(60);
  await calls.placeDueCalls(TEN_AM());
  assert.equal((await allCalls()).length, 2);
  assert.deepEqual((await q('SELECT attempt FROM agent_call_loads ORDER BY attempt')).map((x) => x.attempt), [1, 2]);
});

test('AC-RC-07 and 08: answered: the enquiry goes on WhatsApp once, and the reply is read as before', async () => {
  const r = await load();
  const c = await enquiry(r, 1, { step: 'language' });
  await calls.placeDueCalls(TEN_AM());
  const { id } = await last();
  await calls.openCall(id);
  await calls.pressKey(id, '1');
  await calls.finishCall(id, { outcome: 'answered', durationSeconds: 21 });
  await calls.finishCall(id, { outcome: 'not_answered' }); // a late, contradicting report changes nothing
  await calls.followUpCalls();
  await calls.followUpCalls();
  const sent = await outgoing();
  assert.deepEqual(sent.map((m) => [m.kind, m.lang]), [['enquiry', 'ta']]);
  assert.equal((await last()).status, 'answered');
  await callEndedAgo(60);
  await calls.placeDueCalls(TEN_AM());
  assert.equal((await allCalls()).length, 1, 'an answered call is not repeated');

  const [{ requirement_no: ref }] = await q('SELECT requirement_no FROM requirements WHERE id = ?', [r]);
  await agent.simulateReply(ref, { transporterId: 1, text: '46000' });
  const [after] = await q('SELECT quote_amount, status FROM agent_contacts WHERE id = ?', [c]);
  assert.equal(Number(after.quote_amount), 46000);
  assert.equal(after.status, 'replied');
  assert.equal((await calls.callsOverview()).month.replied, 1);
});

test('no WhatsApp after the call when they answered meanwhile', async () => {
  await enquiry(await load());
  await calls.placeDueCalls(TEN_AM());
  await calls.openCall((await last()).id);
  await q("UPDATE agent_contacts SET status = 'replied', replied_at = NOW()");
  await calls.finishCall((await last()).id, { outcome: 'answered' });
  await calls.followUpCalls();
  assert.equal((await outgoing()).length, 0);
});

test('one broken call does not hold up the others', async () => {
  await enquiry(await load());
  await calls.placeDueCalls(TEN_AM());
  await calls.finishCall((await last()).id, { outcome: 'answered' }); // no "picked up" report came first
  assert.ok((await last()).answered_at);
  await allow(2);
  await enquiry(await load(), 2);
  await calls.placeDueCalls(TEN_AM());
  await calls.finishCall((await last()).id, { outcome: 'answered' });
  await q('UPDATE transporters SET whatsapp = ? WHERE id = 1', ['x'.repeat(15)]);
  await q("ALTER TABLE agent_messages ADD CONSTRAINT chk_test CHECK (phone NOT LIKE 'xx%')");
  try {
    await calls.followUpCalls();
    assert.deepEqual((await outgoing()).map((m) => m.transporter_id), [2]);
  } finally {
    await q('ALTER TABLE agent_messages DROP CHECK chk_test');
    await q("UPDATE transporters SET whatsapp = '9840012345' WHERE id = 1");
  }
});

test('the same key reported twice does not cut the call off', async () => {
  await enquiry(await load(), 1, { step: 'language' });
  await calls.placeDueCalls(TEN_AM());
  const { id } = await last();
  await calls.openCall(id);
  await calls.pressKey(id, '1');
  assert.equal((await calls.pressKey(id, '1')).kind, 'message');
});

test('a test call never sends a real WhatsApp message', async () => {
  await enquiry(await load());
  await calls.placeDueCalls(TEN_AM());
  await calls.openCall((await last()).id);
  await calls.finishCall((await last()).id, { outcome: 'answered' });
  Object.assign(config.whatsapp, { accessToken: 'x', phoneNumberId: 'x' });
  try {
    await calls.followUpCalls();
    await assert.rejects(calls.simulateCall((await last()).id, { action: 'open' }), /test mode/);
  } finally {
    Object.assign(config.whatsapp, { accessToken: '', phoneNumberId: '' });
  }
  assert.equal((await outgoing()).length, 0);
});

test('AC-RC-09: outside the calling hours it waits, then is checked again', async () => {
  const r = await load();
  await enquiry(r);
  await calls.placeDueCalls(EIGHT_PM());
  assert.equal((await allCalls()).length, 0);
  await calls.placeDueCalls(TEN_AM());
  assert.equal((await last()).status, 'placed');
});

test('AC-RC-10: pressing 9 stops all further calls', async () => {
  await language(1, 'en');
  await enquiry(await load());
  await calls.placeDueCalls(TEN_AM());
  const { id } = await last();
  await calls.openCall(id);
  assert.match((await calls.pressKey(id, '8')).parts[0].text, /Madhavaram/); // 8 = again
  assert.equal((await calls.pressKey(id, '9')).kind, 'stopped');
  await calls.finishCall(id, { outcome: 'answered' });
  await enquiry(await load());
  await calls.placeDueCalls(TEN_AM());
  assert.equal((await allCalls()).length, 1);
  assert.equal((await calls.getPermission(1)).allowed, false);
  assert.equal((await q("SELECT 1 FROM audit_logs WHERE action = 'calls_stopped'")).length, 1);
  await assert.rejects(calls.setPermission(1, { allowed: true, pilot: true, note: '' }, { user: { id: 1 } }), /agreed/);
});

test('AC-RC-11: after a restart nobody gets the same call twice', async () => {
  const r = await load();
  const c = await enquiry(r);
  await queued(c, r);
  await Promise.all([calls.placeDueCalls(TEN_AM()), calls.placeDueCalls(TEN_AM()), calls.placeDueCalls(TEN_AM())]);
  assert.equal((await allCalls()).length, 1);
  assert.equal((await q("SELECT 1 FROM requirement_history WHERE action = 'agent_call'")).length >= 1, true);
  // A live call whose result was lost is closed, not dialled again.
  await q('UPDATE agent_calls SET test_mode = 0, placed_at = NOW() - INTERVAL 11 MINUTE');
  await calls.placeDueCalls(TEN_AM());
  await callEndedAgo(60);
  await calls.placeDueCalls(TEN_AM());
  assert.deepEqual((await allCalls()).map((k) => k.status), ['failed']);
});

test('several workers at once create one call', async () => {
  await enquiry(await load());
  await Promise.all(Array.from({ length: 5 }, () => calls.placeDueCalls(TEN_AM())));
  assert.equal((await allCalls()).length, 1);
});

test('AC-RC-12: the calling company is unavailable: recorded, admin told, WhatsApp goes on', async () => {
  process.env.VOICE_PROVIDER = 'nobody';
  const r = await load();
  await enquiry(r);
  await calls.placeDueCalls(TEN_AM());
  assert.equal((await last()).status, 'failed');
  assert.match((await last()).note, /not connected/);
  const dash = await dashboard.getDashboard();
  assert.ok(dash.alerts.some((a) => a.id === 'failed_calls'));
  const [{ requirement_no: ref }] = await q('SELECT requirement_no FROM requirements WHERE id = ?', [r]);
  await q('UPDATE agent_contacts SET last_asked_at = NOW() - INTERVAL 1 HOUR');
  await agent.remindNow(ref);
  assert.equal((await outgoing())[0].kind, 'enquiry'); // they never wrote: the approved template goes again
});

test('AC-RC-13: calling turned off: no calls', async () => {
  const r = await load();
  await queued(await enquiry(r), r);
  await set({ enabled: false });
  await calls.placeDueCalls(TEN_AM());
  assert.deepEqual((await allCalls()).map((k) => k.status), ['cancelled']);
});

test('calling is off when first installed', async () => {
  await q('DELETE FROM app_settings');
  assert.equal(await settings.getSetting('calls.enabled'), false);
  await enquiry(await load());
  await calls.placeDueCalls(TEN_AM());
  assert.equal((await allCalls()).length, 0);
});

test('AC-RC-14: pilot only: just the five pilot transporters are called', async () => {
  const r = await load();
  for (let id = 1; id <= 6; id += 1) {
    await allow(id, id <= 5);
    await enquiry(r, id);
  }
  await calls.placeDueCalls(TEN_AM());
  assert.deepEqual((await allCalls()).map((k) => k.transporter_id).sort(), [1, 2, 3, 4, 5]);
  await set({ pilotOnly: false });
  await calls.placeDueCalls(TEN_AM());
  assert.equal((await allCalls()).length, 6);
});

test('AC-RC-15: a wait longer than the quotation window gives a warning', async () => {
  const before = config.quoteWindowMinutes;
  config.quoteWindowMinutes = 60;
  try {
    assert.deepEqual((await calls.callsOverview()).warnings, []);
    await set({ waitMinutes: 90 });
    assert.match((await calls.callsOverview()).warnings[0], /90 minutes.*60 minutes/);
  } finally {
    config.quoteWindowMinutes = before;
  }
});

test('several unanswered loads: one call, one WhatsApp enquiry for each', async () => {
  await language(1, 'en');
  await enquiry(await load({ days: 4 }));
  const second = await load({ to: 'Sivakasi', days: 2 });
  await enquiry(second, 1, { minutes: 5 });
  await calls.placeDueCalls(TEN_AM());
  assert.equal((await allCalls()).length, 1);
  const { id } = await last();
  const { text } = (await calls.openCall(id)).parts[0];
  assert.match(text, /We have 2 loads for you\. Load 1\..*Sivakasi.*Load 2\..*Salem/);
  await calls.finishCall(id, { outcome: 'answered' });
  await calls.followUpCalls();
  assert.equal((await outgoing()).length, 2);
});

test('a wrong mobile number fails with a clear reason and is not tried again', async () => {
  await q("UPDATE transporters SET mobile = '12345' WHERE id = 1");
  await enquiry(await load());
  await calls.placeDueCalls(TEN_AM());
  await callEndedAgo(60);
  await calls.placeDueCalls(TEN_AM());
  assert.equal((await allCalls()).length, 1);
  assert.match((await last()).note, /not a valid mobile number/);
});

test('every place in the locations list has a Tamil and a Telugu spoken name', async () => {
  const { spokenPlace } = await import('../../src/modules/agent/agent.calls.text.js');
  const missing = (await q('SELECT name FROM locations')).filter(({ name }) => spokenPlace(name, 'ta').missing || spokenPlace(name, 'te').missing);
  assert.deepEqual(missing, []);
});

test('a real call through Plivo: dialled, language key, repeat, hang up, then WhatsApp', async () => {
  const { default: express } = await import('express');
  const { default: webhook } = await import('../../src/modules/agent/voice.webhook.js');
  const { plivoSignature } = await import('../../src/modules/agent/voice.plivo.js');
  const dialled = [];
  const app = express();
  app.post('/v1/Account/MATEST/TTS/', (_req, res) => res.send(Buffer.alloc(320, 1)));
  app.post('/v1/Account/MATEST/Call/', express.json(), (req, res) => {
    dialled.push(req.body);
    res.status(201).json({ request_uuid: 'plivo-1' });
  });
  app.use('/api/voice/plivo', webhook);
  const server = await new Promise((r) => {
    const s = app.listen(0, '127.0.0.1', () => r(s));
  });
  const local = `http://127.0.0.1:${server.address().port}`;
  Object.assign(process.env, {
    VOICE_PROVIDER: 'plivo',
    PLIVO_AUTH_ID: 'MATEST',
    PLIVO_AUTH_TOKEN: 'secret',
    PLIVO_FROM_NUMBER: '918012345678',
    VOICE_PUBLIC_URL: 'https://api.example.com',
    PLIVO_API_URL: local,
  });
  /** What Plivo does: a signed form to one of our addresses. */
  const send = async (url, params, token = 'secret') => {
    const path = url.replace('https://api.example.com', '');
    const res = await fetch(local + path, {
      method: 'POST',
      headers: { 'X-Plivo-Signature-V3': plivoSignature(`https://api.example.com${path}`, params, '99', token), 'X-Plivo-Signature-V3-Nonce': '99' },
      body: new URLSearchParams(params),
    });
    return { status: res.status, text: await res.text() };
  };
  const sayings = (xml) => (xml.match(/<Play>/g) || []).length;
  try {
    await enquiry(await load());
    await calls.placeDueCalls(TEN_AM());
    assert.equal(dialled.length, 1);
    assert.equal(dialled[0].to, '919840012345');
    let k = await last();
    assert.deepEqual([k.status, k.provider, k.provider_call_id, k.test_mode], ['placed', 'plivo', 'plivo-1', 0]);

    assert.equal((await send(dialled[0].answer_url, { CallUUID: 'plivo-1' }, 'wrong')).status, 403);
    const opened = await send(dialled[0].answer_url, { CallUUID: 'plivo-1', CallStatus: 'in-progress' });
    assert.equal(sayings(opened.text), 3); // the question in three languages
    const keyUrl = /<GetDigits action="([^"]+)"/.exec(opened.text)[1];
    const audio = await fetch(local + /<Play>https:\/\/api\.example\.com([^<]+)/.exec(opened.text)[1]);
    assert.deepEqual([audio.status, audio.headers.get('content-type')], [200, 'audio/wav']);

    assert.equal(sayings((await send(keyUrl, { CallUUID: 'plivo-1', Digits: '1' })).text), 1);
    assert.equal(sayings((await send(keyUrl, { CallUUID: 'plivo-1', Digits: '8' })).text), 1);
    assert.match((await send(keyUrl, { CallUUID: 'plivo-1' })).text, /<Response><Hangup\/><\/Response>/); // no key
    assert.equal((await send(dialled[0].hangup_url, { CallUUID: 'plivo-1', CallStatus: 'completed', Duration: '31', HangupCauseName: 'Normal Hangup' })).status, 200);
    k = await last();
    assert.deepEqual([k.status, k.language, k.key_pressed, k.duration_seconds], ['answered', 'ta', '18', 31]);
    await calls.followUpCalls();
    assert.deepEqual((await outgoing()).map((m) => [m.kind, m.lang]), [['enquiry', 'ta']]);

    // Next load: nobody picks up.
    await q('DELETE FROM agent_calls');
    await calls.placeDueCalls(TEN_AM());
    await send(dialled[1].hangup_url, { CallUUID: 'plivo-1', CallStatus: 'completed', Duration: '0', HangupCauseName: 'No Answer' });
    assert.equal((await last()).status, 'not_answered');
  } finally {
    server.close();
    for (const name of ['PLIVO_AUTH_ID', 'PLIVO_AUTH_TOKEN', 'PLIVO_FROM_NUMBER', 'VOICE_PUBLIC_URL', 'PLIVO_API_URL']) delete process.env[name];
  }
});
