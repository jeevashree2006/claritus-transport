/**
 * Automated reminder calls (FRD FR-TR-130 to FR-TR-193).
 *
 *  no answer to a WhatsApp enquiry for "wait" minutes -> phone the transporter in their language
 *  language not known   -> "press 1, 2 or 3" first; the choice is saved for WhatsApp too
 *  call answered        -> the enquiry goes on WhatsApp again; the reply is read by the existing chat
 *  no answer / busy     -> tried again after the retry gap, up to the maximum number of tries
 *
 * placeDueCalls() and followUpCalls() are steps of the agent's worker, so only one server runs them. A calling
 * company's webhook (or the simulator in test mode) drives a call with openCall, pressKey and finishCall.
 * A row is marked 'placed' BEFORE the company is asked to dial: after a crash it is closed, never dialled again.
 */
import { pool } from '../../config/db.js';
import { AppError } from '../../utils/AppError.js';
import { logger } from '../../utils/logger.js';
import { dayRange, periodRange } from '../../utils/period.js';
import { recordAudit } from '../audit-logs/audit-logs.service.js';
import { STAGE } from '../requirements/requirements.stages.js';
import { getSection, getSetting } from '../settings/settings.service.js';
import * as chat from './agent.chat.js';
import { KEY_REPEAT, KEY_STOP, LANGUAGE_KEYS, languageQuestion, loadMessage, stoppedMessage } from './agent.calls.text.js';
import { agentConfig, isWhatsAppTestMode } from './agent.config.js';
import { normaliseMobile } from './agent.reader.js';
import * as svc from './agent.service.js';
import { placeCall, voiceStatus } from './voice.client.js';
import { dial as dialPlivo, prepareSpeech } from './voice.plivo.js';

const MAX_ENQUIRY_AGE_HOURS = 48; // turning calls on must never phone people about old enquiries
const NO_RESULT_MINUTES = 10; // the company never told us how the call ended
const TRIED = ['placed', 'answered', 'not_answered', 'busy', 'failed']; // a cancelled call was never dialled

const callSettings = () => getSection('calls');

/** True inside the calling hours, in the business time zone. */
const inHours = (s, clock) => clock >= s.from && clock < s.to;

async function businessClock(now) {
  return dayRange(await getSetting('general.timeZone'), now); // { date, clock }
}

/** What makes an enquiry still worth a call, in SQL (c = agent_contacts, r = requirements, t = transporters, p = permissions). */
const STILL_NEEDED = `c.purpose = 'quote' AND c.status = 'waiting' AND c.replied_at IS NULL
  AND r.status = 'open' AND r.current_stage = ${STAGE.QUOTATIONS} AND r.loading_date >= ? AND t.is_active = 1
  AND p.allowed = 1 AND (? = 0 OR p.pilot = 1)`;

/** Unanswered enquiries that may be called about, with how often each was tried. */
async function openEnquiries(s, today, transporterId = null) {
  const [rows] = await pool.query(
    `SELECT c.id AS contactId, c.requirement_id AS requirementId, c.transporter_id AS transporterId, t.mobile, t.name,
            (c.created_at <= NOW() - INTERVAL ? MINUTE) AS waited,
            (SELECT COUNT(*) FROM agent_call_loads l JOIN agent_calls k ON k.id = l.call_id
              WHERE l.contact_id = c.id AND l.dropped = 0 AND k.status IN (?)) AS tries,
            (SELECT COALESCE(MAX(l.attempt), 0) FROM agent_call_loads l WHERE l.contact_id = c.id) AS lastAttempt,
            EXISTS (SELECT 1 FROM agent_call_loads l JOIN agent_calls k ON k.id = l.call_id
                     WHERE l.contact_id = c.id AND l.dropped = 0
                       AND (k.status IN ('answered', 'failed') OR k.ended_at > NOW() - INTERVAL ? MINUTE)) AS blocked
       FROM agent_contacts c
       JOIN requirements r ON r.id = c.requirement_id
       JOIN transporters t ON t.id = c.transporter_id
       JOIN agent_call_permissions p ON p.transporter_id = t.id
      WHERE ${STILL_NEEDED} AND c.created_at > NOW() - INTERVAL ${MAX_ENQUIRY_AGE_HOURS} HOUR
        ${transporterId ? 'AND c.transporter_id = ?' : ''}
        AND NOT EXISTS (SELECT 1 FROM agent_calls k WHERE k.transporter_id = c.transporter_id AND k.status IN ('queued', 'placed'))
      ORDER BY r.loading_date, c.id`,
    [s.waitMinutes, TRIED, s.retryGapMinutes, today, s.pilotOnly ? 1 : 0, ...(transporterId ? [transporterId] : [])]
  );
  return rows.filter((x) => !Number(x.blocked) && Number(x.tries) < s.maxTries);
}

/** Saves one call and the enquiries it covers. Returns its id, or null when another run was first. */
async function createCall(loads) {
  const [first] = loads;
  const { name, testMode } = voiceStatus();
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [res] = await conn.query('INSERT INTO agent_calls (transporter_id, phone, provider, test_mode) VALUES (?, ?, ?, ?)', [
      first.transporterId,
      normaliseMobile(first.mobile) || String(first.mobile || '').slice(0, 20),
      name,
      testMode ? 1 : 0,
    ]);
    await conn.query('INSERT INTO agent_call_loads (call_id, contact_id, requirement_id, attempt) VALUES ?', [
      loads.map((l) => [res.insertId, l.contactId, l.requirementId, Number(l.lastAttempt) + 1]),
    ]);
    await conn.commit();
    return res.insertId;
  } catch (error) {
    await conn.rollback();
    if (error.code === 'ER_DUP_ENTRY') return null;
    throw error;
  } finally {
    conn.release();
  }
}

async function callRow(id) {
  const [[call]] = await pool.query(
    'SELECT k.*, t.name FROM agent_calls k JOIN transporters t ON t.id = k.transporter_id WHERE k.id = ?',
    [id]
  );
  if (!call) throw new AppError('Call not found.', 404);
  return call;
}

/** The enquiries a call covers, soonest loading date first. */
async function loadsOf(callId) {
  const [rows] = await pool.query(
    `SELECT l.contact_id AS contactId, l.requirement_id AS requirementId, l.attempt, r.requirement_no AS requirementNo, r.current_stage AS stage,
            DATE_FORMAT(r.loading_date, '%Y-%m-%d') AS date, lf.name AS \`from\`, lt.name AS \`to\`
       FROM agent_call_loads l
       JOIN requirements r ON r.id = l.requirement_id
       JOIN locations lf ON lf.id = r.from_location_id
       JOIN locations lt ON lt.id = r.to_location_id
      WHERE l.call_id = ? AND l.dropped = 0 ORDER BY r.loading_date, l.contact_id`,
    [callId]
  );
  return rows;
}

/** One line in the history (and so the audit log) of every requirement the call is about. */
async function logCall(call, loads, action, text) {
  for (const l of loads) {
    await svc.addHistory(pool, { id: l.requirementId }, STAGE.QUOTATIONS, action, `${call.test_mode ? '[Test call] ' : ''}${text}`);
  }
}

const cancel = (id, reason) =>
  pool.query("UPDATE agent_calls SET status = 'cancelled', note = ?, ended_at = NOW() WHERE id = ? AND status = 'queued'", [reason, id]);

async function fail(call, loads, reason) {
  const note = String(reason).slice(0, 300);
  const [upd] = await pool.query("UPDATE agent_calls SET status = 'failed', note = ?, ended_at = NOW() WHERE id = ? AND status IN ('queued', 'placed')", [
    note,
    call.id,
  ]);
  if (!upd.affectedRows) return;
  logger.warn(`[agent:call] Call ${call.id} failed: ${note}`);
  await logCall(call, loads, 'agent_call_failed', `Call to ${call.name} failed: ${note}`);
}

/** Everything that may be spoken on a call, so the speech is ready before it is placed. */
function speechFor(loads, lang) {
  const message = (l) => ({ lang: l, text: loadMessage(loads, l).text });
  return lang ? [message(lang)] : [...languageQuestion(), ...Object.values(LANGUAGE_KEYS).map(message)];
}

/** Checks everything once more and dials. */
async function dial(callId, now) {
  const call = await callRow(callId);
  if (call.status !== 'queued') return;
  const all = await loadsOf(callId);

  const s = await callSettings();
  const { date, clock } = await businessClock(now);
  if (!s.enabled) return void (await cancel(callId, 'Automatic calling was turned off'));
  if (!inHours(s, clock)) return void (await cancel(callId, 'Outside the calling hours'));

  // Final check just before dialling: they may have answered, or the load may have moved on.
  const [needed] = all.length
    ? await pool.query(
        `SELECT c.id FROM agent_contacts c JOIN requirements r ON r.id = c.requirement_id JOIN transporters t ON t.id = c.transporter_id
           JOIN agent_call_permissions p ON p.transporter_id = t.id
          WHERE c.id IN (?) AND ${STILL_NEEDED}`,
        [all.map((l) => l.contactId), date, s.pilotOnly ? 1 : 0]
      )
    : [[]];
  const ids = new Set(needed.map((x) => x.id));
  const loads = all.filter((l) => ids.has(l.contactId));
  if (!loads.length) {
    await cancel(callId, 'No longer needed: they answered, the load moved on, or calls are not allowed');
    return;
  }
  const gone = all.filter((l) => !ids.has(l.contactId)).map((l) => l.contactId);
  if (gone.length) await pool.query('UPDATE agent_call_loads SET dropped = 1 WHERE call_id = ? AND contact_id IN (?)', [callId, gone]);

  if (!normaliseMobile(call.phone)) return void (await fail(call, loads, `"${call.phone}" is not a valid mobile number. Correct it on the Transporters page`));

  const [[pref]] = await pool.query('SELECT language FROM agent_transporter_prefs WHERE transporter_id = ?', [call.transporter_id]);
  const [claim] = await pool.query("UPDATE agent_calls SET status = 'placed', language = ?, placed_at = NOW() WHERE id = ? AND status = 'queued'", [
    pref?.language || null,
    callId,
  ]);
  if (!claim.affectedRows) return;
  try {
    const { id } = await placeCall({ to: call.phone, callId, parts: speechFor(loads, pref?.language) });
    await pool.query('UPDATE agent_calls SET provider_call_id = ? WHERE id = ?', [id, callId]);
    await logCall(call, loads, 'agent_call', `No WhatsApp reply from ${call.name}; reminder call ${loads[0].attempt} placed`);
  } catch (error) {
    await fail(call, loads, error.message);
  }
}

/** Calls whose result never arrived. In test mode nobody was dialled, so it counts as not answered. */
async function closeLostCalls() {
  const [lost] = await pool.query(
    `SELECT id, test_mode, answered_at FROM agent_calls WHERE status = 'placed' AND placed_at < NOW() - INTERVAL ${NO_RESULT_MINUTES} MINUTE`
  );
  for (const k of lost) {
    if (k.answered_at) await finishCall(k.id, { outcome: 'answered' });
    else if (k.test_mode) await finishCall(k.id, { outcome: 'not_answered', note: 'Test mode: nobody was dialled' });
    else await finishCall(k.id, { outcome: 'failed', note: 'The calling company did not report a result' });
  }
}

/** One call that goes wrong must not hold up the others. */
const problem = (id) => (error) => logger.error(`[agent:call] Call ${id}: ${error.message}`);

/** Worker step: phones everyone who is due. `now` is for tests. */
export async function placeDueCalls(now = new Date()) {
  await closeLostCalls();
  // Saved but not dialled before a restart: checked again and dialled, or cancelled.
  const [left] = await pool.query("SELECT id FROM agent_calls WHERE status = 'queued' ORDER BY id LIMIT 50");
  for (const { id } of left) await dial(id, now).catch(problem(id));

  const s = await callSettings();
  if (!s.enabled) return;
  const { date, clock } = await businessClock(now);
  if (!inHours(s, clock)) return;

  const byTransporter = new Map();
  for (const x of await openEnquiries(s, date)) {
    if (!byTransporter.has(x.transporterId)) byTransporter.set(x.transporterId, []);
    byTransporter.get(x.transporterId).push(x);
  }
  for (const loads of byTransporter.values()) {
    if (!loads.some((l) => Number(l.waited))) continue; // one is due: the call covers all their unanswered loads
    const id = await createCall(loads);
    if (id) await dial(id, now).catch(problem(id));
  }
}

/* ------------------------------------------------------------------ during the call */

const prompt = (kind, parts, expectsKey = true) => ({ kind, parts, expectsKey });

/** The load message in `lang`; what was said is saved with the call. */
async function sayLoads(call, lang) {
  const { text, missing } = loadMessage(await loadsOf(call.id), lang);
  const note = missing.length ? `No ${lang === 'ta' ? 'Tamil' : 'Telugu'} spoken name yet for ${missing.join(', ')}`.slice(0, 300) : null;
  await pool.query('UPDATE agent_calls SET message_text = ?, note = COALESCE(?, note) WHERE id = ?', [text, note, call.id]);
  return prompt('message', [{ lang, text }]);
}

/** Language question, or the default language once it was asked twice without a valid answer. */
async function askLanguage(call) {
  if (call.language_asked >= 2) return sayLoads(call, (await callSettings()).defaultLanguage); // not saved as their choice
  await pool.query('UPDATE agent_calls SET language_asked = language_asked + 1 WHERE id = ?', [call.id]);
  return prompt('language', languageQuestion());
}

async function liveCall(callId) {
  const call = await callRow(callId);
  if (call.status !== 'placed') throw new AppError('This call has already ended.', 409);
  return call;
}

/** The transporter picked up: what to play first. Asking again (a provider retry) plays the same thing. */
export async function openCall(callId) {
  const call = await liveCall(callId);
  await pool.query('UPDATE agent_calls SET answered_at = COALESCE(answered_at, NOW()) WHERE id = ?', [callId]);
  if (call.language) return sayLoads(call, call.language);
  if (call.language_asked) return prompt('language', languageQuestion());
  return askLanguage(call);
}

/** A key was pressed ('' = nothing pressed in time): what to play next, or null to hang up. */
export async function pressKey(callId, key) {
  const call = await liveCall(callId);
  const k = /^[0-9*#]$/.test(String(key)) ? String(key) : '';
  if (k) await pool.query("UPDATE agent_calls SET key_pressed = LEFT(CONCAT(COALESCE(key_pressed, ''), ?), 10) WHERE id = ?", [k, callId]);

  if (!call.language && !call.message_text) {
    const lang = LANGUAGE_KEYS[k];
    if (!lang) return askLanguage(call);
    await pool.query('UPDATE agent_calls SET language = ? WHERE id = ?', [lang, callId]);
    await chat.setLang(call.transporter_id, lang);
    await logCall(call, await loadsOf(callId), 'agent_language', `${call.name} chose ${{ ta: 'Tamil', te: 'Telugu', en: 'English' }[lang]} on the call`);
    return sayLoads(call, lang);
  }
  const lang = call.language || (await callSettings()).defaultLanguage;
  if (k === KEY_REPEAT) return sayLoads(call, lang);
  if (k === KEY_STOP) {
    await stopCalls(call);
    return prompt('stopped', [{ lang, text: stoppedMessage(lang) }], false);
  }
  // Any other key (or the same key reported twice) plays the message again; no key ends the call.
  return k ? sayLoads(call, lang) : null;
}

const RESULT_TEXT = { answered: 'was answered', not_answered: 'was not answered', busy: 'found the line busy', failed: 'failed' };

/**
 * How the call ended. Only the first report counts, so a repeated one changes nothing. `ifOpened` replaces the outcome
 * when they had picked up: a calling company's report doesn't always say so.
 */
export async function finishCall(callId, { outcome: reported, durationSeconds = null, note = null, ifOpened = null }) {
  const call = await callRow(callId);
  const outcome = (call.answered_at && ifOpened) || reported;
  if (!Object.hasOwn(RESULT_TEXT, outcome)) throw new AppError('Unknown call result.', 400);
  const loads = await loadsOf(callId);
  if (outcome === 'failed') return fail(call, loads, note || 'The calling company could not place the call');
  const [upd] = await pool.query(
    `UPDATE agent_calls SET status = ?, duration_seconds = ?, note = COALESCE(?, note), ended_at = NOW(),
            answered_at = IF(? = 'answered', COALESCE(answered_at, placed_at), answered_at) WHERE id = ? AND status = 'placed'`,
    [outcome, durationSeconds, note, outcome, callId]
  );
  if (!upd.affectedRows) return undefined;
  await logCall(call, loads, 'agent_call_result', `The reminder call to ${call.name} ${RESULT_TEXT[outcome]}${note ? ` (${note})` : ''}`);
  if (outcome === 'answered') svc.kickWorker(); // the WhatsApp enquiry goes out now
  return undefined;
}

/* ------------------------------------------------------------------ after the call */

/** Worker step: after an answered call the enquiry goes on WhatsApp again, unless they answered it meanwhile. */
export async function followUpCalls() {
  const [due] = await pool.query("SELECT id FROM agent_calls WHERE status = 'answered' AND followed_up_at IS NULL ORDER BY id LIMIT 50");
  for (const { id } of due) await followUp(id).catch(problem(id));
}

async function followUp(id) {
  const call = await callRow(id);
  // A test call must never send a real WhatsApp message.
  const allowed = !call.test_mode || isWhatsAppTestMode();
  const lang = call.language || (await callSettings()).defaultLanguage;
  const loads = await loadsOf(id);
  const requirements = new Map();
  for (const l of loads) requirements.set(l.requirementId, await svc.loadRequirement(pool, l.requirementId));

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [claim] = await conn.query('UPDATE agent_calls SET followed_up_at = NOW() WHERE id = ? AND followed_up_at IS NULL', [id]);
    if (claim.affectedRows && allowed) {
      for (const l of loads) await chat.sendEnquiryAfterCall(conn, { contactId: l.contactId, r: requirements.get(l.requirementId), lang });
    }
    await conn.commit();
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}

/* ------------------------------------------------------------------ permission */

const permissionView = (p) => ({
  allowed: Boolean(p?.allowed),
  pilot: Boolean(p?.pilot),
  note: p?.note || '',
  changedBy: p ? p.changedBy || 'The transporter, during a call' : null,
  changedAt: p?.changed_at || null,
});

export async function getPermission(transporterId) {
  const [[p]] = await pool.query(
    'SELECT p.*, u.name AS changedBy FROM agent_call_permissions p LEFT JOIN users u ON u.id = p.changed_by WHERE p.transporter_id = ?',
    [transporterId]
  );
  return permissionView(p);
}

async function savePermission(transporterId, { allowed, pilot, note }, { req = null, user = null, name }) {
  const before = await getPermission(transporterId);
  await pool.query(
    `INSERT INTO agent_call_permissions (transporter_id, allowed, pilot, note, changed_by, changed_at) VALUES (?, ?, ?, ?, ?, NOW())
     ON DUPLICATE KEY UPDATE allowed = VALUES(allowed), pilot = VALUES(pilot), note = VALUES(note), changed_by = VALUES(changed_by), changed_at = NOW()`,
    [transporterId, allowed ? 1 : 0, pilot ? 1 : 0, note || null, req?.user?.id || null]
  );
  await recordAudit({
    req,
    user,
    module: 'transporters',
    action: allowed ? 'calls_allowed' : 'calls_stopped',
    summary: `Reminder calls to ${name} ${allowed ? `allowed${pilot ? ' (pilot)' : ''}` : 'stopped'}`,
    recordType: 'transporters',
    recordId: transporterId,
    recordLabel: name,
    oldValues: { allowed: before.allowed, pilot: before.pilot, note: before.note },
    newValues: { allowed: Boolean(allowed), pilot: Boolean(pilot), note: note || '' },
  });
}

/** Admin: allow (with how they agreed) or stop calls to a transporter. */
export async function setPermission(transporterId, { allowed, pilot, note }, req) {
  if (typeof allowed !== 'boolean' || typeof pilot !== 'boolean') throw new AppError('Choose whether calls are allowed.', 400);
  const text = String(note || '').trim().slice(0, 300);
  if (allowed && !text) throw new AppError('Write how and when the transporter agreed to be called.', 400);
  const [[t]] = await pool.query('SELECT id, name FROM transporters WHERE id = ?', [transporterId]);
  if (!t) throw new AppError('Transporter not found.', 404);
  await savePermission(t.id, { allowed, pilot: allowed && pilot, note: text }, { req, name: t.name });
  return getPermission(t.id);
}

/**
 * Admin: allow calls to every active transporter with a WhatsApp number at once. A transporter who already has a
 * permission record is left as it is, so someone who was stopped (or pressed the stop key) stays stopped.
 */
export async function allowAllTransporters(req) {
  const [result] = await pool.query(
    `INSERT INTO agent_call_permissions (transporter_id, allowed, pilot, note, changed_by, changed_at)
     SELECT t.id, 1, 0, ?, ?, NOW() FROM transporters t
      WHERE t.is_active = 1 AND t.whatsapp IS NOT NULL AND t.whatsapp <> ''
        AND NOT EXISTS (SELECT 1 FROM agent_call_permissions p WHERE p.transporter_id = t.id)`,
    ['Agreed to reminder calls (confirmed by the administrator for all transporters)', req?.user?.id || null]
  );
  const added = result.affectedRows;
  if (added) {
    await recordAudit({ req, module: 'transporters', action: 'calls_allowed', summary: `Reminder calls allowed for ${added} transporters at once`, recordType: 'reminder_call' });
  }
  return added;
}

const stopCalls = (call) =>
  savePermission(
    call.transporter_id,
    { allowed: false, pilot: false, note: `Pressed ${KEY_STOP} on a call to stop calls` },
    { user: { name: 'Reminder call' }, name: call.name }
  );

/* ------------------------------------------------------------------ screen data */

/** Calls about one requirement, newest first (Agent workflow page). */
export async function callsFor(requirementId) {
  const [rows] = await pool.query(
    `SELECT k.*, l.attempt, l.dropped, t.name FROM agent_call_loads l JOIN agent_calls k ON k.id = l.call_id
       JOIN transporters t ON t.id = k.transporter_id WHERE l.requirement_id = ? ORDER BY k.id DESC`,
    [requirementId]
  );
  return rows.map((k) => ({
    id: k.id,
    transporter: k.name,
    attempt: k.attempt,
    status: k.dropped ? 'cancelled' : k.status,
    language: k.language,
    keyPressed: k.key_pressed,
    message: k.message_text,
    note: k.note,
    testMode: Boolean(k.test_mode),
    canSimulate: Boolean(k.test_mode) && k.status === 'placed' && isWhatsAppTestMode(),
    durationSeconds: k.duration_seconds,
    at: k.placed_at || k.created_at,
  }));
}

/** Settings page: how calling is set up, what needs attention, and this month's results. */
export async function callsOverview() {
  const s = await callSettings();
  const voice = voiceStatus();
  const window = agentConfig.quoteWindowMinutes;
  const warnings = [];
  if (voice.error) warnings.push(`${voice.error}. No calls can be placed.`);
  if (s.waitMinutes >= window) {
    warnings.push(`Calls start ${s.waitMinutes} minutes after the enquiry, but quotations can close after ${window} minutes. Loads can move on before anyone is called.`);
  } else if (s.maxTries > 1 && s.waitMinutes + s.retryGapMinutes >= window) {
    warnings.push(`The second try comes ${s.waitMinutes + s.retryGapMinutes} minutes after the enquiry or later, but quotations can close after ${window} minutes.`);
  }
  if (s.from >= s.to) warnings.push('The calling hours end before they start, so no calls are placed.');
  if (!agentConfig.workerEnabled) warnings.push('The agent is off on this server (AGENT_WORKER=off), so it places no calls.');

  const { from } = periodRange('this_month', { timeZone: await getSetting('general.timeZone'), fyStartMonth: 4 });
  const [[n]] = await pool.query(
    `SELECT COUNT(*) AS made, COALESCE(SUM(k.status = 'answered'), 0) AS answered, COALESCE(SUM(k.status = 'failed'), 0) AS failed,
            COALESCE(SUM(k.status = 'answered' AND EXISTS (SELECT 1 FROM agent_call_loads l JOIN agent_contacts c ON c.id = l.contact_id
              WHERE l.call_id = k.id AND l.dropped = 0 AND c.replied_at >= k.answered_at)), 0) AS replied
       FROM agent_calls k WHERE k.status IN (?) AND k.placed_at >= ?`,
    [TRIED, from]
  );
  const [[p]] = await pool.query('SELECT COALESCE(SUM(allowed), 0) AS allowed, COALESCE(SUM(pilot), 0) AS pilot FROM agent_call_permissions');
  return {
    enabled: s.enabled,
    testMode: voice.testMode,
    canTestCall: voice.name === 'plivo' && !voice.error,
    warnings,
    allowed: Number(p.allowed),
    pilot: Number(p.pilot),
    month: { made: Number(n.made), answered: Number(n.answered), failed: Number(n.failed), replied: Number(n.replied) },
  };
}

/** Test mode only: act as the transporter's phone. Returns what they would hear. */
export async function simulateCall(callId, { action, key = '' }) {
  const call = await callRow(callId);
  if (!call.test_mode || !isWhatsAppTestMode()) throw new AppError('Calls can only be simulated in test mode.', 409);
  if (action === 'open') return openCall(callId);
  if (action === 'key') return pressKey(callId, key);
  if (action === 'hang_up') {
    if (!call.answered_at) throw new AppError('Answer the call first.', 409);
    await finishCall(callId, { outcome: 'answered', durationSeconds: Math.round((Date.now() - new Date(call.answered_at).getTime()) / 1000) });
    return null;
  }
  if (['not_answered', 'busy', 'failed'].includes(action)) {
    await finishCall(callId, { outcome: action });
    return null;
  }
  throw new AppError('Unknown action.', 400);
}

/* ------------------------------------------------------------------ test call (Settings page) */

/** A made-up load, spoken in `lang`. */
export function testCallParts(lang) {
  const date = new Date(Date.now() + 24 * 3600 * 1000).toISOString().slice(0, 10);
  return [{ lang, text: loadMessage([{ from: 'Chennai', to: 'Salem', date }], lang).text }];
}

/** Admin: really calls one number with a made-up load, to hear the voice. No transporter or requirement is touched. */
export async function placeTestCall({ mobile, lang }, req) {
  const { name, error } = voiceStatus();
  if (name !== 'plivo' || error) throw new AppError(error || 'No calling company is connected, so nobody can be called.', 409);
  const to = normaliseMobile(mobile);
  if (!to) throw new AppError('Enter a valid 10-digit mobile number.', 400);
  if (!Object.values(LANGUAGE_KEYS).includes(lang)) throw new AppError('Choose a language.', 400);
  try {
    await prepareSpeech(testCallParts(lang));
    await dialPlivo({ to, path: `test-${lang}` });
  } catch (err) {
    throw new AppError(`The test call was not placed. ${err.message}`, 502);
  }
  await recordAudit({ req, module: 'settings', action: 'test_call', summary: `Test call placed to the number ending ${to.slice(-4)}`, recordType: 'reminder_call' });
}
