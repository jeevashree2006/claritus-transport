/**
 * Who is sent an enquiry, against a real database: only the transporters of that route.
 * Run with: npm run test:routes --prefix server
 * It creates and drops its own database, <DB_NAME>_routes_test, on a LOCAL MySQL server only. Nothing is sent.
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
const DB = `${env.db.name}_routes_test`;
Object.assign(process.env, { DB_NAME: DB, NODE_ENV: 'test', LOG_LEVEL: 'silent', WHATSAPP_ACCESS_TOKEN: ' ', WHATSAPP_PHONE_NUMBER_ID: ' ', OPENROUTER_API_KEY: ' ', ANTHROPIC_API_KEY: ' ', VOICE_PROVIDER: 'test', AGENT_WORKER: 'off' });
env.db.name = DB;
const admin = () => mysql.createConnection({ host: env.db.host, port: env.db.port, user: env.db.user, password: env.db.password });

let pool, agent, selectTransporters;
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
const picked = async (from, to) => (await selectTransporters(pool, await load(from, to))).picks.map((p) => p.name);

before(async () => {
  const c = await admin();
  await c.query(`DROP DATABASE IF EXISTS ${mysql.escapeId(DB)}`);
  await c.end();
  const opts = { cwd: serverDir, env: process.env, stdio: 'pipe' };
  execFileSync(process.execPath, ['database/migrate.js'], opts);
  execFileSync(process.execPath, ['database/seed.js'], opts);
  ({ pool } = await import('../../src/config/db.js'));
  agent = await import('../../src/modules/agent/agent.service.js');
  ({ selectTransporters } = await import('../../src/modules/agent/agent.selection.js'));
});
after(async () => {
  await pool?.end();
  const c = await admin();
  await c.query(`DROP DATABASE IF EXISTS ${mysql.escapeId(DB)}`);
  await c.end();
});
beforeEach(async () => {
  await q('DELETE FROM requirements');
  await q('UPDATE transporters SET is_active = 0');
});

test('only transporters who load from the region and serve the destination are asked', async () => {
  await transporter('Right route', { region: 'KDR/MVM', serves: ['Salem'] });
  await transporter('Other destination', { region: 'KDR/MVM', serves: ['Hosur'] });
  await transporter('Other region', { region: 'CBE', serves: ['Salem'] });
  await transporter('No route details');
  assert.deepEqual(await picked('Madhavaram (MVM)', 'Salem'), ['Right route']);
});

test('a transporter with region BLR is asked for every Bangalore loading area', async () => {
  await transporter('Bangalore man', { region: 'BLR', serves: ['Salem'] });
  assert.deepEqual(await picked('Hoskote (BLR)', 'Salem'), ['Bangalore man']);
});

test('one who did the route before is asked, also from another loading point of the region and in reverse', async () => {
  const id = await transporter('Did it');
  await transporter('Never did it');
  const old = await load('Hoskote (BLR)', 'Salem', 6);
  const cols = (await q("SELECT COLUMN_NAME c, DATA_TYPE t FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'requirement_bookings' AND is_nullable = 'NO' AND column_default IS NULL AND extra NOT LIKE '%auto_increment%'"));
  const row = Object.fromEntries(cols.map(({ c, t }) => [c, /char|text/.test(t) ? 'x' : /date|time/.test(t) ? new Date() : 1]));
  await q('INSERT INTO requirement_bookings SET ?', [{ ...row, requirement_id: old.id, transporter_id: id }]);
  assert.deepEqual(await picked('Hoskote (BLR)', 'Salem'), ['Did it']);
  assert.deepEqual(await picked('Electronic City (BLR)', 'Salem'), ['Did it']);
  assert.deepEqual(await picked('Salem', 'Hoskote (BLR)'), ['Did it']);
  assert.deepEqual(await picked('Hoskote (BLR)', 'Hosur'), []);
});

test('inactive transporters and those without WhatsApp are never asked', async () => {
  await transporter('Inactive', { region: 'CBE', serves: ['Salem'], active: 0 });
  await transporter('No WhatsApp', { region: 'CBE', serves: ['Salem'], whatsapp: '' });
  assert.deepEqual(await picked('Coimbatore (CBE)', 'Salem'), []);
});

test('starting the enquiry contacts only the route, and nobody when no one runs it', async () => {
  const id = await transporter('Coimbatore man', { region: 'CBE', serves: ['Salem'] });
  await transporter('Not this route', { region: 'TNJ', serves: ['Salem'] });
  const yes = await load('Coimbatore (CBE)', 'Salem');
  await agent.startEnquiry(yes.requirement_no);
  assert.deepEqual((await q('SELECT transporter_id t FROM agent_contacts WHERE requirement_id = ?', [yes.id])).map((c) => c.t), [id]);

  const no = await load('Coimbatore (CBE)', 'Hosur');
  await agent.startEnquiry(no.requirement_no);
  assert.equal((await q('SELECT * FROM agent_contacts WHERE requirement_id = ?', [no.id])).length, 0);
  const [run] = await q('SELECT * FROM agent_runs WHERE requirement_id = ?', [no.id]);
  assert.equal(run.status, 'no_transporter');
  assert.match(run.note, /Coimbatore \(CBE\) to Hosur/);
});
