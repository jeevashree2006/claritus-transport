/**
 * The WhatsApp conversation from the enquiry to the booking (rate and truck details in one message, no driver name
 * or reporting time), against a real database.
 * Run with: npm run test:booking --prefix server
 * It creates and drops its own database, <DB_NAME>_booking_test, on a LOCAL MySQL server only. Nothing is sent.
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
const DB = `${env.db.name}_booking_test`;
Object.assign(process.env, { DB_NAME: DB, NODE_ENV: 'test', LOG_LEVEL: 'silent', WHATSAPP_ACCESS_TOKEN: ' ', WHATSAPP_PHONE_NUMBER_ID: ' ', OPENROUTER_API_KEY: ' ', ANTHROPIC_API_KEY: ' ', VOICE_PROVIDER: 'test', AGENT_WORKER: 'off', AGENT_AUTO_BOOK_DELAY_MINUTES: '0', AGENT_REMINDER_AFTER_MINUTES: '15', AGENT_MAX_REMINDERS: '2', AGENT_REMINDER_HOURS: '0-24', SEED_ADMIN_USERNAME: 'admin', SEED_ADMIN_PASSWORD: 'Admin@123' });
env.db.name = DB;
const admin = () => mysql.createConnection({ host: env.db.host, port: env.db.port, user: env.db.user, password: env.db.password });

let pool, agent, chat, server, base, token;
const q = async (sql, args) => (await pool.query(sql, args))[0];
const placeId = async (name) => (await q('SELECT id FROM locations WHERE name = ?', [name]))[0].id;

let n = 0;
async function load(from, to, stage = 2) {
  n += 1;
  const [v] = await q('SELECT id FROM vehicle_types LIMIT 1');
  const r = await q(
    `INSERT INTO requirements (requirement_no, from_location_id, to_location_id, distance_km, material, quantity_tonnes, vehicle_type_id, loading_date, current_stage, created_by)
     VALUES (?, ?, ?, 340, 'waste paper', 10, ?, CURDATE() + INTERVAL 3 DAY, ?, 1)`,
    [`REQ-8${String(n).padStart(3, '0')}`, await placeId(from), await placeId(to), v.id, stage]
  );
  return (await q('SELECT * FROM requirements WHERE id = ?', [r.insertId]))[0];
}
async function transporter(name, { region = null, routes = null, serves = [], active = 1, whatsapp = '9840000001' } = {}) {
  const r = await q('INSERT INTO transporters (name, contact_person, mobile, whatsapp, region, regular_routes, is_active) VALUES (?, ?, ?, ?, ?, ?, ?)', [name, name, '9840000001', whatsapp, region, routes, active]);
  for (const s of serves) await q('INSERT INTO transporter_destinations (transporter_id, location_id) VALUES (?, ?)', [r.insertId, await placeId(s)]);
  return r.insertId;
}

before(async () => {
  const c = await admin();
  await c.query(`DROP DATABASE IF EXISTS ${mysql.escapeId(DB)}`);
  await c.end();
  const opts = { cwd: serverDir, env: process.env, stdio: 'pipe' };
  execFileSync(process.execPath, ['database/migrate.js'], opts);
  execFileSync(process.execPath, ['database/seed.js'], opts);
  ({ pool } = await import('../../src/config/db.js'));
  agent = await import('../../src/modules/agent/agent.service.js');
  chat = await import('../../src/modules/agent/agent.chat.js');
  const { default: app } = await import('../../src/app.js');
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}/api`;
  token = (await (await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'Admin@123' }) })).json()).data.token;
});
after(async () => {
  server?.closeAllConnections();
  server?.close();
  await pool?.end();
  const c = await admin();
  await c.query(`DROP DATABASE IF EXISTS ${mysql.escapeId(DB)}`);
  await c.end();
});
beforeEach(async () => {
  for (const x of ['agent_messages', 'agent_contacts', 'requirements']) await q(`DELETE FROM ${x}`);
  await q('UPDATE transporters SET is_active = 0');
});

/** A load whose rate is approved, waiting for the truck details. */
async function approved() {
  const t = await transporter(`Transporter ${n}`);
  const r = await load('Madhavaram (MVM)', 'Salem', 5);
  await q('INSERT INTO requirement_rate_approvals (requirement_id, transporter_id, quoted_amount, approved_rate, approved_by) VALUES (?, ?, 40000, 40000, 1)', [r.id, t]);
  await q("INSERT INTO agent_transporter_prefs (transporter_id, language) VALUES (?, 'en')", [t]);
  const c = await q("INSERT INTO agent_contacts (requirement_id, transporter_id, purpose, step, last_asked_at) VALUES (?, ?, 'trip_details', 'vehicle', NOW())", [r.id, t]);
  return { r, contactId: c.insertId };
}
const contact = async (id) => (await q('SELECT * FROM agent_contacts WHERE id = ?', [id]))[0];
const booking = async (r) => (await q('SELECT * FROM requirement_bookings WHERE requirement_id = ?', [r.id]))[0];
const said = async (contactId, body) => {
  const [c] = await q('SELECT requirement_id, transporter_id FROM agent_contacts WHERE id = ?', [contactId]);
  await q("INSERT INTO agent_messages (contact_id, requirement_id, transporter_id, phone, direction, kind, body, status) VALUES (?, ?, ?, '9840000001', 'in', 'reply', ?, 'received')", [contactId, c.requirement_id, c.transporter_id, body]);
  await chat.handleReply({ contactId, body, tap: null });
};
const lastOut = async () => (await q("SELECT body FROM agent_messages WHERE direction = 'out' ORDER BY id DESC LIMIT 1"))[0]?.body;

test('WhatsApp: the truck number, then only the driver number; then it is booked', async () => {
  const { r, contactId } = await approved();
  await said(contactId, 'TN 70 AB 4521');
  assert.equal((await contact(contactId)).step, 'driver_phone');
  assert.match(await lastOut(), /driver's phone number/);
  await said(contactId, '98400 12345');
  const c = await contact(contactId);
  assert.deepEqual([c.status, c.step, c.driver_name, c.reporting_at], ['replied', 'done', null, null]);
  await agent.bookReadyVehicles();
  const b = await booking(r);
  assert.deepEqual([b.vehicle_no, b.driver_mobile, b.driver_name, b.expected_reporting_at], ['TN 70 AB 4521', '9840012345', '', null]);
});

test('WhatsApp: a conversation left at the old name or time question carries on', async () => {
  const { contactId } = await approved();
  await q("UPDATE agent_contacts SET vehicle_no = 'TN 70 AB 4521', step = 'driver_name' WHERE id = ?", [contactId]);
  await said(contactId, 'Ravi 98400 12345');
  let c = await contact(contactId);
  assert.deepEqual([c.step, c.driver_name, c.driver_mobile], ['done', 'Ravi', '9840012345']);
  await q("UPDATE agent_contacts SET step = 'time', status = 'waiting' WHERE id = ?", [contactId]);
  await said(contactId, 'ok');
  c = await contact(contactId);
  assert.deepEqual([c.step, c.status], ['done', 'replied']);
});

test('WhatsApp: something that is not a mobile number is asked again', async () => {
  const { contactId } = await approved();
  await said(contactId, 'TN 70 AB 4521');
  await said(contactId, '12345');
  assert.equal((await contact(contactId)).driver_mobile, null);
  assert.match(await lastOut(), /10-digit/);
});

test('the booking form needs only the vehicle number and the driver mobile', async () => {
  const { r } = await approved();
  const book = (body) => fetch(`${base}/requirements/${r.requirement_no}/booking`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
  const bad = await book({ vehicleNo: 'TN 70 AB 4521' });
  assert.equal(bad.status, 400);
  assert.deepEqual(Object.keys((await bad.json()).data.errors), ['driverMobile']);
  const ok = await book({ vehicleNo: 'TN 70 AB 4521', driverMobile: '98400 12345' });
  assert.ok(ok.ok, `status ${ok.status}`);
  assert.equal((await booking(r)).driver_mobile, '9840012345');
});

/* ---- rate and truck details in one message ---- */

/** An enquiry (10 tonnes, 340 km) that is out with one transporter. */
async function asked(lang = 'en') {
  const t = await transporter(`Asked ${n}`);
  const r = await load('Madhavaram (MVM)', 'Salem', 3);
  await q('INSERT INTO agent_transporter_prefs (transporter_id, language) VALUES (?, ?)', [t, lang]);
  const c = await q("INSERT INTO agent_contacts (requirement_id, transporter_id, purpose, step, last_asked_at) VALUES (?, ?, 'quote', 'enquiry', NOW())", [r.id, t]);
  return { r, t, contactId: c.insertId };
}
const tap = (contactId, id) => chat.handleReply({ contactId, body: '', tap: { id, title: id } });
const outs = async () => (await q("SELECT body, kind, template_params FROM agent_messages WHERE direction = 'out' ORDER BY id"));
const ALL = '1500\n98400 12345\nTN 30 BC 7788\n12 wheel';
const approve = async (r, t, rate) => {
  await q('INSERT INTO requirement_rate_approvals (requirement_id, transporter_id, quoted_amount, approved_rate, approved_by) VALUES (?, ?, ?, ?, 1)', [r.id, t, rate, rate]);
  await q('UPDATE requirements SET current_stage = 5 WHERE id = ?', [r.id]);
};

test('one message asks all four, one answer gives all four, and the rate per ton is multiplied', async () => {
  const { contactId } = await asked();
  await tap(contactId, 'avail_yes');
  assert.equal(await lastOut(), 'Great 👍\nPlease send these 4 details in one message 👇\n\n💰 Your rate per ton\n📞 Driver mobile number\n🔢 Truck number\n🚚 Truck type (10 wheel / 12 wheel)\n\nThank you 🙏');
  await said(contactId, ALL);
  const c = await contact(contactId);
  assert.deepEqual([Number(c.quote_amount), c.driver_mobile, c.vehicle_no, c.vehicle_type, c.step], [15000, '9840012345', 'TN 30 BC 7788', '12 wheel', 'done']);
  assert.match(await lastOut(), /Noted ₹15,000/);
  assert.equal((await outs()).length, 2); // no "please check" message
});

test('only what is missing is asked, however many messages it takes', async () => {
  const { contactId } = await asked('ta');
  await tap(contactId, 'avail_yes');
  await said(contactId, 'TN30BC7788 1500 per ton');
  assert.equal(Number((await contact(contactId)).quote_amount), 15000);
  assert.equal(await lastOut(), 'இதையும் அனுப்புங்க 🙏\n\n📞 டிரைவர் மொபைல் நம்பர்\n🚚 வண்டி டைப் (10 wheel / 12 wheel)');
  await said(contactId, '9840012345');
  await said(contactId, '12');
  const c = await contact(contactId);
  assert.deepEqual([Number(c.quote_amount), c.vehicle_type, c.step], [15000, '12 wheel', 'done']);
  assert.match(await lastOut(), /₹15,000 குறிச்சுக்கிட்டோம்/);
});

test('a big number is asked: per ton or full load; it is not a quotation until they say', async () => {
  const { r, contactId } = await asked();
  await tap(contactId, 'avail_yes');
  await said(contactId, ALL.replace('1500', '48000'));
  assert.equal(await lastOut(), 'Is ₹48,000 per ton, or for the full load?');
  const view = await agent.getAgentView(r.requirement_no);
  assert.equal(view.quotes[0].state, 'check');
  await tap(contactId, 'rate_48000');
  assert.deepEqual([Number((await contact(contactId)).quote_amount), (await contact(contactId)).step], [48000, 'done']);
});

test('a total stays a total, a new rate replaces it, and "no truck" withdraws it', async () => {
  const { contactId } = await asked();
  await tap(contactId, 'avail_yes');
  await said(contactId, 'total 42000');
  assert.equal(Number((await contact(contactId)).quote_amount), 42000);
  await said(contactId, '4000 per ton');
  assert.equal(Number((await contact(contactId)).quote_amount), 40000);
  await said(contactId, 'sorry no truck');
  assert.equal((await contact(contactId)).status, 'declined');
});

test('after approval nothing is asked again: confirmation, then the booking', async () => {
  const { r, t, contactId } = await asked();
  await tap(contactId, 'avail_yes');
  await said(contactId, ALL);
  await approve(r, t, 15000);
  await agent.requestTripDetails();
  const m = (await outs()).at(-1);
  assert.match(m.body, /^Good news 🎉 Your rate of ₹15,000 is confirmed!\nMadhavaram \(MVM\) → Salem, [^\n]+\n🔖 REQ-\d+\n\n🚚 TN 30 BC 7788 · 12 wheel\n📞 Driver: 98400 12345\n\nHave a safe trip 🙏$/);
  assert.equal(m.template_params, null); // a chat message, not a Meta template
  const before = (await outs()).length;
  await agent.bookReadyVehicles();
  assert.deepEqual([(await booking(r)).vehicle_no, (await booking(r)).driver_mobile], ['TN 30 BC 7788', '9840012345']);
  assert.equal((await outs()).length, before); // no second confirmation
});

test('after approval only the missing detail is asked', async () => {
  const { r, t, contactId } = await asked();
  await tap(contactId, 'avail_yes');
  await said(contactId, '1500 TN30BC7788 12 wheel');
  await approve(r, t, 15000);
  await agent.requestTripDetails();
  assert.match(await lastOut(), /🚚 TN 30 BC 7788 · 12 wheel\n\nPlease send 👇\n📞 Driver mobile number$/);
  const [trip] = await q("SELECT id FROM agent_contacts WHERE purpose = 'trip_details'");
  await said(trip.id, '9840012345');
  await agent.bookReadyVehicles();
  assert.equal((await booking(r)).driver_mobile, '9840012345');
});

test('reminders: every 15 minutes, twice, also when the details are missing; the template again if they never wrote', async () => {
  const { contactId } = await asked();
  const later = () => q('UPDATE agent_contacts SET last_asked_at = NOW() - INTERVAL 16 MINUTE');
  await agent.sendDueReminders();
  assert.equal((await outs()).length, 0); // not 15 minutes yet
  for (let i = 0; i < 3; i++) { await later(); await agent.sendDueReminders(); }
  assert.deepEqual((await outs()).map((m) => [m.kind, m.template_params !== null]), [['enquiry', true], ['enquiry', true]]);
  await tap(contactId, 'avail_yes');
  await said(contactId, '1500');
  const count = (await outs()).length;
  for (let i = 0; i < 3; i++) { await later(); await agent.sendDueReminders(); }
  assert.equal((await outs()).length, count + 2);
  assert.match(await lastOut(), /waiting for your details for\nMadhavaram[^\n]+\n\n📞 Driver mobile number\n🔢 Truck number/);
  await said(contactId, '9840012345 TN30BC7788 12 wheel');
  await later(); await agent.sendDueReminders();
  assert.match(await lastOut(), /Noted/);
});
