/**
 * The AI agent. It works next to the Requirements module and uses its stage functions, so
 * every stage table and the history stay exactly as the manual flow fills them.
 *
 *  new requirement (Enquiry stage) -> pick transporters from past trips -> WhatsApp enquiry
 *  replies -> read the rate (Claude, or rules) -> shown ranked, lowest first, on the Quotations step
 *  no reply -> reminder after AGENT_REMINDER_AFTER_MINUTES (at most AGENT_MAX_REMINDERS)
 *  admin approves a rate (manually) -> agent asks that transporter for vehicle + driver details
 *  details arrive -> shown on the Booking step, ready to book
 *
 * The conversation itself (language, buttons, one question at a time, questions to the manager) is in
 * agent.chat.js; every text the agent sends, in Tamil and English, is in agent.messages.js.
 */
import { logger } from '../../utils/logger.js';
import { pool } from '../../config/db.js';
import { AppError } from '../../utils/AppError.js';
import * as requirements from '../requirements/requirements.service.js';
import { applyReportStatus, sendDailyReportIfDue } from '../daily-report/daily-report.service.js';
import { STAGE } from '../requirements/requirements.stages.js';
import { loadSettlement } from '../requirements/requirements.settlement.js';
import { followUpCalls, placeDueCalls } from './agent.calls.js';
import * as chat from './agent.chat.js';
import { agentConfig, isLlmEnabled, isWhatsAppTestMode, llmLabel, llmShortLabel } from './agent.config.js';
import { choicesOf } from './agent.messages.js';
import { isBackOut, readDeliveryDocument, ruleQuote } from './agent.reader.js';
import { selectTransporters } from './agent.selection.js';
import { WhatsAppError, downloadMedia, last10, sendMessage } from './whatsapp.client.js';

const MAX_SEND_ATTEMPTS = 6;
const RETRY_MINUTES = [0.5, 2, 10, 30, 120];
// Stored on a message sent as plain text because the template isn't approved yet: WhatsApp accepted it,
// but it only arrives if the transporter wrote in the last 24 hours (the webhook confirms or fails it).
// Written by the Delivery form when the admin ticks "POD checked outside the app (paper copy)".
// Must match client/src/modules/requirements/components/stages/DeliveryForm.jsx.
const PAPER_POD_NOTE = 'POD checked on paper (not uploaded)';
const UNCONFIRMED_NOTE =
  'Sent as plain text because the WhatsApp template is not approved yet. It only arrives if the transporter wrote to you in the last 24 hours.';

const money = (n) => `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const tonnes = (n) => `${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })} tonnes`;
// DATE columns arrive as Date objects at local midnight (or as 'YYYY-MM-DD' strings).
const pad2 = (n) => String(n).padStart(2, '0');
const sqlDate = (d) =>
  d instanceof Date ? `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}` : String(d).slice(0, 10);

/* ------------------------------------------------------------------ helpers */

export async function loadRequirement(db, ref) {
  const byNo = /^REQ-\d+$/i.test(String(ref));
  const [rows] = await db.query(
    `SELECT r.id, r.requirement_no, r.from_location_id, r.to_location_id, r.distance_km, r.material, r.quantity_tonnes,
            r.loading_date, r.current_stage, r.status, r.created_by, lf.name AS fromName, lt.name AS toName,
            vt.name AS vehicleName
       FROM requirements r
       JOIN locations lf ON lf.id = r.from_location_id
       JOIN locations lt ON lt.id = r.to_location_id
       JOIN vehicle_types vt ON vt.id = r.vehicle_type_id
      WHERE ${byNo ? 'r.requirement_no = ?' : 'r.id = ?'} LIMIT 1`,
    [byNo ? String(ref).toUpperCase() : /^\d+$/.test(String(ref)) ? Number(ref) : 0]
  );
  if (!rows[0]) throw new AppError('Requirement not found.', 404);
  return rows[0];
}

const routeOf = (r) => `${r.fromName} to ${r.toName}`;

export function readerContext(r) {
  return {
    requirementNo: r.requirement_no,
    route: `${routeOf(r)}${r.distance_km ? ` (${r.distance_km} km)` : ''}`,
    material: r.material,
    quantity: tonnes(r.quantity_tonnes),
    quantityTonnes: Number(r.quantity_tonnes),
    vehicle: r.vehicleName,
    loadingDate: sqlDate(r.loading_date),
    today: sqlDate(new Date()),
  };
}

export async function addHistory(db, r, stage, action, message) {
  await db.query('INSERT INTO requirement_history (requirement_id, stage, action, message, created_by) VALUES (?, ?, ?, ?, NULL)', [
    r.id,
    stage,
    action,
    `AI agent: ${message}`.slice(0, 500),
  ]);
}

async function setRun(db, requirementId, status, { basis = null, note = null } = {}) {
  await db.query(
    `INSERT INTO agent_runs (requirement_id, status, basis, note) VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE status = VALUES(status), basis = VALUES(basis), note = VALUES(note)`,
    [requirementId, status, basis, note]
  );
}

/* ------------------------------------------------------------------ queue */

/**
 * Queues one outgoing WhatsApp message. `text` comes from agent.messages.js say(): { body, params, interactive }.
 * `lang` is the language it is written in (null for the bilingual language question).
 */
export async function queueMessage(db, { contactId, requirementId, transporterId, kind, phone, text, lang = null }) {
  await db.query(
    `INSERT INTO agent_messages
       (contact_id, requirement_id, transporter_id, direction, kind, lang, phone, body, template_params, interactive, status, next_attempt_at)
     VALUES (?, ?, ?, 'out', ?, ?, ?, ?, ?, ?, 'queued', NOW())`,
    [
      contactId,
      requirementId,
      transporterId,
      kind,
      lang,
      phone,
      text.body,
      text.params ? JSON.stringify(text.params) : null,
      text.interactive ? JSON.stringify(text.interactive) : null,
    ]
  );
  kickWorker();
}

/* ------------------------------------------------------------------ 1. enquiry */

const busy = new Set(); // requirement ids being started, so two triggers never double-send

/** True when the enquiry was recorded but the agent's start failed before any WhatsApp conversation was saved. */
async function needsEnquiryResend(requirementId) {
  const [[x]] = await pool.query(
    `SELECT (SELECT status FROM agent_runs WHERE requirement_id = ?) AS run,
            (SELECT COUNT(*) FROM agent_contacts WHERE requirement_id = ? AND purpose = 'quote') AS contacts,
            (SELECT COUNT(*) FROM requirement_quotations WHERE requirement_id = ?) AS quotes`,
    [requirementId, requirementId, requirementId]
  );
  return x.run === 'failed' && Number(x.contacts) === 0 && Number(x.quotes) === 0;
}

/**
 * Picks transporters and sends the enquiry for a requirement at the Enquiry stage.
 * `userId` is who started it (manual button) - otherwise the requirement's creator is recorded.
 */
export async function startEnquiry(ref, { userId = null } = {}) {
  const r = await loadRequirement(pool, ref);
  if (busy.has(r.id)) return;
  busy.add(r.id);
  try {
    // A previous start may have recorded the enquiry (stage moved to Quotations) but failed before the
    // WhatsApp conversations were saved: then only the WhatsApp part is redone, to the same transporters.
    const recovering = r.status === 'open' && r.current_stage === STAGE.QUOTATIONS && (await needsEnquiryResend(r.id));
    if (!recovering && (r.status !== 'open' || r.current_stage !== STAGE.ENQUIRY)) {
      await setRun(pool, r.id, 'manual', { note: 'Enquiry was already handled by hand' });
      return;
    }

    let picks, basis, why;
    if (recovering) {
      const [rows] = await pool.query(
        `SELECT t.id, t.name FROM requirement_enquiry_recipients e JOIN transporters t ON t.id = e.transporter_id
          WHERE e.requirement_id = ? AND t.is_active = 1 ORDER BY e.transporter_id`,
        [r.id]
      );
      picks = rows.map((t) => ({ ...t, reason: 'Enquiry recorded earlier; WhatsApp sent again after a failed start' }));
      basis = 'none'; // agent_runs.basis has no 'resend' value
      why = 'resent after a failed start';
    } else {
      ({ picks, basis, summary: why } = await selectTransporters(pool, r));
    }
    if (!picks.length) {
      const note = `${why || 'No active transporter with a WhatsApp number'}. Add or edit transporters on the Transporters page (region and destinations), then start the agent again.`;
      await setRun(pool, r.id, 'no_transporter', { basis, note });
      await addHistory(pool, r, STAGE.ENQUIRY, 'agent_no_transporter', note);
      return;
    }

    // The Requirements module records the enquiry and moves the requirement to Quotations.
    if (!recovering) {
      await requirements.sendEnquiry(r.requirement_no, { transporterIds: picks.map((p) => p.id) }, userId || r.created_by);
    }

    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      for (const [i, p] of picks.entries()) {
        const [res] = await conn.query(
          `INSERT INTO agent_contacts (requirement_id, transporter_id, purpose, pick_order, reason, last_asked_at)
           VALUES (?, ?, 'quote', ?, ?, NOW())`,
          [r.id, p.id, i + 1, p.reason]
        );
        // The enquiry in their language, or first the language question (Tamil / English).
        await chat.openQuoteConversation(conn, { contactId: res.insertId, r, transporterId: p.id });
      }
      await setRun(conn, r.id, 'enquiry_sent', { basis, note: why });
      await addHistory(conn, r, STAGE.ENQUIRY, 'agent_enquiry', `WhatsApp enquiry going to ${picks.map((p) => p.name).join(', ')} (${why})`);
      await conn.commit();
    } catch (error) {
      await conn.rollback();
      throw error;
    } finally {
      conn.release();
    }
  } catch (error) {
    if (!(error instanceof AppError) || error.statusCode >= 500) logger.error(`[agent] Enquiry for ${r.requirement_no} failed:`, error);
    await setRun(pool, r.id, 'failed', { note: String(error.message).slice(0, 300) }).catch(() => {});
    throw error;
  } finally {
    busy.delete(r.id);
  }
}

/* ------------------------------------------------------------------ 1b. more transporters (Quotations step) */

/**
 * Transporters who were NOT sent the enquiry, for the "Other transporters" list on the Quotations step.
 * Active, with a WhatsApp number; those who did this route before first, then by total trips.
 */
export async function listOtherTransporters(ref) {
  const r = await loadRequirement(pool, ref);
  const [rows] = await pool.query(
    `SELECT t.id, t.name, t.city,
            COALESCE(rt.trips, 0) AS routeTrips, COALESCE(al.trips, 0) AS allTrips
       FROM transporters t
       LEFT JOIN (
         SELECT b.transporter_id, COUNT(*) AS trips
           FROM requirement_bookings b JOIN requirements q ON q.id = b.requirement_id
          WHERE (q.from_location_id = ? AND q.to_location_id = ?) OR (q.from_location_id = ? AND q.to_location_id = ?)
          GROUP BY b.transporter_id
       ) rt ON rt.transporter_id = t.id
       LEFT JOIN (SELECT transporter_id, COUNT(*) AS trips FROM requirement_bookings GROUP BY transporter_id) al
              ON al.transporter_id = t.id
      WHERE t.is_active = 1 AND t.whatsapp IS NOT NULL AND TRIM(t.whatsapp) <> ''
        AND t.id NOT IN (SELECT transporter_id FROM requirement_enquiry_recipients WHERE requirement_id = ?)
      ORDER BY routeTrips DESC, allTrips DESC, t.name`,
    [r.from_location_id, r.to_location_id, r.to_location_id, r.from_location_id, r.id]
  );
  return rows.map((t) => ({
    id: t.id,
    name: t.name,
    city: t.city || '',
    routeTrips: Number(t.routeTrips),
    allTrips: Number(t.allTrips),
  }));
}

/**
 * The admin adds transporters at the Quotations step: they are recorded as enquiry recipients
 * (so their quote can be saved) and the AI agent sends them the same WhatsApp enquiry.
 * Their replies then show in the Quotations step like everyone else's.
 */
export async function inviteMoreTransporters(ref, transporterIds, userId) {
  const r = await loadRequirement(pool, ref);
  if (r.status !== 'open' || r.current_stage !== STAGE.QUOTATIONS) {
    throw new AppError('More transporters can be asked only at the Quotations step.', 409);
  }
  const ids = [...new Set((Array.isArray(transporterIds) ? transporterIds : []).map(Number))].filter(
    (n) => Number.isInteger(n) && n > 0
  );
  if (!ids.length) throw new AppError('Choose at least one transporter.', 400);
  if (ids.length > 20) throw new AppError('Choose up to 20 transporters at a time.', 400);

  const [found] = await pool.query(
    `SELECT t.id, t.name FROM transporters t
      WHERE t.id IN (?) AND t.is_active = 1 AND t.whatsapp IS NOT NULL AND TRIM(t.whatsapp) <> ''
        AND t.id NOT IN (SELECT transporter_id FROM requirement_enquiry_recipients WHERE requirement_id = ?)`,
    [ids, r.id]
  );
  if (found.length !== ids.length) {
    throw new AppError('One of the chosen transporters was already asked, is inactive or has no WhatsApp number.', 400);
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const sentAt = new Date();
    await conn.query(
      'INSERT INTO requirement_enquiry_recipients (requirement_id, transporter_id, sent_by, sent_at) VALUES ?',
      [found.map((t) => [r.id, t.id, userId, sentAt])]
    );
    const [[{ last }]] = await conn.query(
      "SELECT COALESCE(MAX(pick_order), 0) AS last FROM agent_contacts WHERE requirement_id = ? AND purpose = 'quote'",
      [r.id]
    );
    for (const [i, t] of found.entries()) {
      const [res] = await conn.query(
        `INSERT INTO agent_contacts (requirement_id, transporter_id, purpose, pick_order, reason, last_asked_at)
         VALUES (?, ?, 'quote', ?, ?, NOW())`,
        [r.id, t.id, Number(last) + i + 1, 'Added by the admin at the Quotations step']
      );
      await chat.openQuoteConversation(conn, { contactId: res.insertId, r, transporterId: t.id });
    }
    await conn.query(
      `INSERT INTO requirement_history (requirement_id, stage, action, message, created_by) VALUES (?, ?, ?, ?, ?)`,
      [r.id, STAGE.QUOTATIONS, 'enquiry_sent_more', `Enquiry also sent to ${found.map((t) => t.name).join(', ')} (added by the admin)`.slice(0, 500), userId]
    );
    await conn.commit();
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
  kickWorker();
  return { added: found.map((t) => ({ id: t.id, name: t.name })) };
}

/* ------------------------------------------------------------------ 2. sending (queue + retries) */

export async function hasOpenWindow(transporterId) {
  if (!transporterId) return false;
  const [rows] = await pool.query(
    `SELECT 1 FROM agent_messages WHERE transporter_id = ? AND direction = 'in'
        AND created_at >= NOW() - INTERVAL 23 HOUR LIMIT 1`,
    [transporterId]
  );
  return rows.length > 0;
}

// Sending: messages to different transporters go out in parallel (AGENT_SEND_PARALLEL lanes, default 5);
// each transporter's own messages stay in order in one lane. The queue is emptied in one go (up to
// SEND_ROUNDS x SEND_BATCH per tick) instead of 25 messages every worker interval.
const SEND_BATCH = 200;
const SEND_ROUNDS = 10;
const SEND_PARALLEL = Math.max(1, Math.min(Number(process.env.AGENT_SEND_PARALLEL) || 5, 20));

/** Sends one queued message. Returns false when it has to wait for a retry (the rest of its lane waits too). */
/** Marks a claimed message as not sent (no 'skipped' status exists, so it is 'failed' with the reason). */
const skipMessage = (m, reason) =>
  pool.query("UPDATE agent_messages SET status = 'failed', last_error = ?, status_at = NOW(), next_attempt_at = NULL WHERE id = ?", [
    `Not sent: ${reason}`.slice(0, 300),
    m.id,
  ]);

/** An enquiry or reminder is only worth sending while the requirement still waits for rates from this conversation. */
async function stillWanted(m) {
  if (!['enquiry', 'reminder'].includes(m.kind) || !m.requirement_id) return true;
  const [[x]] = await pool.query(
    `SELECT r.status, r.current_stage, c.status AS contactStatus FROM requirements r
       LEFT JOIN agent_contacts c ON c.id = ? WHERE r.id = ?`,
    [m.contact_id, m.requirement_id]
  );
  if (!x) return false;
  return x.status === 'open' && x.current_stage === STAGE.QUOTATIONS && !['declined', 'closed'].includes(x.contactStatus);
}

async function sendOne(m) {
  const [claim] = await pool.query("UPDATE agent_messages SET status = 'sending', status_at = NOW() WHERE id = ? AND status = 'queued'", [m.id]);
  if (!claim.affectedRows) return true;
  const attempts = m.attempts + 1;
  let sent;
  try {
    if (!(await stillWanted(m))) {
      await skipMessage(m, 'the requirement moved on before it went out');
      return true;
    }
    const params = typeof m.template_params === 'string' ? JSON.parse(m.template_params) : m.template_params;
    const interactive = typeof m.interactive === 'string' ? JSON.parse(m.interactive) : m.interactive;
    const withinWindow = await hasOpenWindow(m.transporter_id);
    // Plain text (no template) outside the 24-hour window is dropped by WhatsApp: don't send it.
    if (!params && !withinWindow && !isWhatsAppTestMode()) {
      await skipMessage(m, 'the transporter has not written in the last 24 hours, and this message has no approved template');
      return true;
    }
    sent = await sendMessage({
      to: m.phone,
      body: m.body,
      kind: m.kind,
      templateParams: params,
      interactive,
      lang: m.lang || 'en',
      withinWindow,
    });
  } catch (error) {
    const retry = error instanceof WhatsAppError ? error.retryable : true;
    const giveUp = !retry || attempts >= MAX_SEND_ATTEMPTS;
    const wait = RETRY_MINUTES[Math.min(attempts - 1, RETRY_MINUTES.length - 1)];
    await pool.query(
      `UPDATE agent_messages SET status = ?, attempts = ?, last_error = ?, status_at = NOW(),
              next_attempt_at = ${giveUp ? 'NULL' : 'NOW() + INTERVAL ? SECOND'} WHERE id = ?`,
      giveUp
        ? ['failed', attempts, String(error.message).slice(0, 300), m.id]
        : ['queued', attempts, String(error.message).slice(0, 300), Math.round(wait * 60), m.id]
    );
    logger.warn(`[agent] Message ${m.id} ${giveUp ? 'failed' : 'will be retried'}: ${error.message}`);
    return giveUp; // a message waiting for a retry holds back the later ones to the same number (order matters)
  }
  // WhatsApp has the message: from here on a database error must never queue it again (it would be sent twice).
  // The WhatsApp id is saved first, so delivery receipts can still find the row.
  try {
    // Tried a few times: a row left at 'sending' without the id would be queued (and sent) again later.
    for (let i = 0; ; i++) {
      try {
        await pool.query("UPDATE agent_messages SET status = 'sent', wa_message_id = ?, status_at = NOW(), next_attempt_at = NULL WHERE id = ?", [
          sent.id,
          m.id,
        ]);
        break;
      } catch (error) {
        if (i >= 4) throw error;
        await new Promise((res) => setTimeout(res, 500 * (i + 1)));
      }
    }
    await pool.query(
      "UPDATE agent_messages SET attempts = ?, test_mode = ?, last_error = IF(status = 'sent', ?, last_error) WHERE id = ?",
      [attempts, sent.testMode ? 1 : 0, sent.unconfirmed ? UNCONFIRMED_NOTE : null, m.id]
    );
  } catch (error) {
    logger.error(`[agent] Message ${m.id} was sent (WhatsApp id ${sent.id}) but could not be marked as sent: ${error.message}`);
  }
  return true;
}

async function sendQueued() {
  // 'sending' left behind by a restart goes back to the queue after 10 minutes - only when WhatsApp's id was
  // never saved (a row with an id did go out), and only for messages from the last day (older ones are stale).
  await pool.query(
    `UPDATE agent_messages SET status = 'queued', next_attempt_at = NOW()
      WHERE direction = 'out' AND status = 'sending' AND wa_message_id IS NULL
        AND (status_at IS NULL OR status_at < NOW() - INTERVAL 10 MINUTE)
        AND created_at > NOW() - INTERVAL 1 DAY`
  );
  for (let round = 0; round < SEND_ROUNDS; round++) {
    // A number with an older message still waiting (retry not due yet, or being sent) waits too, so the order stays.
    const [due] = await pool.query(
      `SELECT m.id, m.contact_id, m.requirement_id, m.transporter_id, m.kind, m.lang, m.phone, m.body, m.template_params, m.interactive, m.attempts
         FROM agent_messages m
        WHERE m.direction = 'out' AND m.status = 'queued' AND m.next_attempt_at <= NOW()
          AND NOT EXISTS (SELECT 1 FROM agent_messages o
                           WHERE o.direction = 'out' AND o.phone = m.phone AND o.id < m.id
                             AND ((o.status = 'sending' AND o.wa_message_id IS NULL AND o.created_at > NOW() - INTERVAL 1 DAY)
                               OR (o.status = 'queued' AND o.next_attempt_at > NOW())))
        ORDER BY m.id LIMIT ${SEND_BATCH}`
    );
    if (!due.length) return;
    // One lane per phone number, oldest message first.
    const lanes = new Map();
    for (const m of due) {
      if (!lanes.has(m.phone)) lanes.set(m.phone, []);
      lanes.get(m.phone).push(m);
    }
    const queue = [...lanes.values()];
    const runLane = async () => {
      for (let lane = queue.shift(); lane; lane = queue.shift()) {
        for (const m of lane) if (!(await sendOne(m))) break;
      }
    };
    await Promise.all(Array.from({ length: Math.min(SEND_PARALLEL, queue.length) }, runLane));
    if (due.length < SEND_BATCH) return;
  }
}

/** Delivery receipts from the WhatsApp webhook: sent -> delivered -> read (never backwards). */
const RANK = { queued: 0, sending: 1, sent: 2, delivered: 3, read: 4 };
export async function applyStatusUpdate({ id, status, error }) {
  const [rows] = await pool.query("SELECT id, status FROM agent_messages WHERE wa_message_id = ? AND direction = 'out'", [id]);
  const m = rows[0];
  if (!m) return applyReportStatus({ id, status, error }); // the daily report isn't part of a conversation
  if (status === 'failed') {
    await pool.query("UPDATE agent_messages SET status = 'failed', last_error = ?, status_at = NOW() WHERE id = ?", [
      String(error || 'WhatsApp could not deliver the message').slice(0, 300),
      m.id,
    ]);
  } else if (RANK[status] !== undefined && RANK[status] > (RANK[m.status] ?? 99)) {
    // Delivered / read: any "not confirmed" note from a plain-text fallback no longer applies.
    await pool.query('UPDATE agent_messages SET status = ?, status_at = NOW(), last_error = NULL WHERE id = ?', [status, m.id]);
  }
}

/* ------------------------------------------------------------------ 3. replies */

const contactLocks = new Map(); // one reply at a time per conversation (messages arrive in bursts)
function withLock(key, fn) {
  const prev = contactLocks.get(key) || Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  contactLocks.set(key, next);
  return next.finally(() => contactLocks.get(key) === next && contactLocks.delete(key));
}

/**
 * The conversation an incoming message belongs to. A transporter can have several open at once
 * (e.g. trip details for one requirement and a new enquiry for another), so, in order:
 *  1. the message they replied to (WhatsApp "reply" context)
 *  2. `requirementId`, when the caller already knows it (simulated replies from a requirement screen)
 *  3. a requirement number written in the text, e.g. "REQ-0006 rate 46000"
 *  4. the open conversation we asked most recently
 */
// Indian vehicle number with its letter series (TN 70 AB 4521, KA01MX1234); "rs 45 0000" is not one.
const VEHICLE_NO_RE = /\b(?!rs)[A-Z]{2}[\s-]?\d{1,2}[\s-]?[A-Z]{1,3}[\s-]?\d{4}\b/i;

async function findContact(transporterId, { contextWaId = null, requirementId = null, body = '' } = {}) {
  if (contextWaId) {
    const [rows] = await pool.query(
      `SELECT c.* FROM agent_messages m JOIN agent_contacts c ON c.id = m.contact_id
        WHERE m.wa_message_id = ? AND c.transporter_id = ?`,
      [contextWaId, transporterId]
    );
    if (rows[0]) return rows[0];
  }
  const [open] = await pool.query(
    `SELECT c.*, r.requirement_no FROM agent_contacts c JOIN requirements r ON r.id = c.requirement_id
      WHERE c.transporter_id = ? AND r.status = 'open'
        AND ((c.purpose = 'trip_details' AND r.current_stage = ${STAGE.BOOKING})
          OR (c.purpose = 'quote' AND r.current_stage IN (${STAGE.QUOTATIONS}, ${STAGE.RATE_APPROVAL})))
      ORDER BY (c.status IN ('declined', 'closed') OR COALESCE(c.step, '') = 'done'
                OR (c.purpose = 'trip_details' AND c.status = 'replied')) ASC,
               c.last_asked_at DESC, (c.purpose = 'trip_details') DESC, c.id DESC`,
    [transporterId]
  );
  if (requirementId) return open.find((c) => c.requirement_id === requirementId) || null;
  if (open.length <= 1) return open[0] || null;

  const mentioned = String(body).match(/\bREQ[\s-]?0*(\d+)\b/i);
  if (mentioned) {
    const hit = open.find((c) => Number(String(c.requirement_no).replace(/\D/g, '')) === Number(mentioned[1]));
    if (hit) return hit;
  }
  const read = ruleQuote(String(body));
  // A rate is a real trip rate (not "reporting 0630" or "8 30"): at least the minimum quote.
  const isRate = read.intent === 'quote' && read.amount >= agentConfig.minQuoteAmount;
  // A vehicle number ("TN 70 AB 4521") answers the latest conversation waiting for one - unless the message also has a rate.
  if (VEHICLE_NO_RE.test(String(body)) && !isRate) {
    const trip = open.find((c) =>
      c.purpose === 'trip_details' ? ['vehicle', 'confirm', null, ''].includes(c.step ?? null) : ['rate', 'details'].includes(c.step) && !c.vehicle_no
    );
    if (trip) return trip;
  }
  // A rate ("make it 48000") or a withdrawal ("sorry, can't do it") belongs to the rate conversation they were in
  // last (also one where they already quoted), not to another load still waiting for an answer.
  // A withdrawal ("truck breakdown, can't come") can be about a booked trip too: the conversation used last wins.
  if (isRate || read.intent === 'decline' || isBackOut(body)) {
    const ids = open.filter((c) => (isRate ? c.purpose === 'quote' : true)).map((c) => c.id);
    if (ids.length) {
      const [[latest]] = await pool.query('SELECT contact_id FROM agent_messages WHERE contact_id IN (?) ORDER BY id DESC LIMIT 1', [ids]);
      const hit = latest && open.find((c) => c.id === latest.contact_id);
      if (hit) return hit;
    }
  }
  return open[0];
}

/**
 * One incoming WhatsApp message: a typed reply or a button tap. Stores it, finds the conversation it
 * answers and lets agent.chat.js act on it. `buttonId` is the id of the tapped button or list row
 * (taps can also be recognised by their title, e.g. template quick replies and simulated replies).
 * Returns { stored, contactId, handled }.
 */
export async function handleIncoming({ from, text, waId = null, contextWaId = null, requirementId = null, buttonId = null, buttonPayload = null }) {
  const body = String(text || '').trim();
  const [transporters] = await pool.query(
    "SELECT id, name, whatsapp FROM transporters WHERE RIGHT(REGEXP_REPLACE(whatsapp, '[^0-9]', ''), 10) = ? ORDER BY is_active DESC LIMIT 1",
    [last10(from)]
  );
  const t = transporters[0] || null;
  // The message replied to (WhatsApp context) decides which conversation a tap belongs to; a template
  // quick reply's payload is tried as a button id, then its title.
  const tap = t
    ? await chat.findTap(t.id, body, buttonId || buttonPayload || null, { contextWaId, titleFallback: !buttonId })
    : null;

  // A tap belongs to the conversation of the message it was under; typed text is matched as before.
  let contact = null;
  if (t && tap?.contactId) [[contact]] = await pool.query('SELECT * FROM agent_contacts WHERE id = ?', [tap.contactId]);
  if (t && !contact && !tap) contact = await findContact(t.id, { contextWaId, requirementId, body });
  contact = contact || null;

  const [ins] = await pool.query(
    `INSERT IGNORE INTO agent_messages (contact_id, requirement_id, transporter_id, direction, kind, phone, body, status, wa_message_id, status_at)
     VALUES (?, ?, ?, 'in', ?, ?, ?, 'received', ?, NOW())`,
    [contact?.id || null, contact?.requirement_id || tap?.requirementId || null, t?.id || null, tap ? 'tap' : 'reply', String(from), body || '(no text)', waId]
  );
  if (!ins.affectedRows) return { stored: false, contactId: null, handled: false }; // duplicate delivery from Meta
  if (!t || !body) return { stored: true, contactId: null, handled: false };

  if (contact) {
    await withLock(contact.id, () => chat.handleReply({ contactId: contact.id, body, tap }));
    return { stored: true, contactId: contact.id, handled: true };
  }
  // No open conversation: POD buttons, "Call me" and questions about a booked trip.
  const handledFor = await withLock(`t${t.id}`, () => chat.handleNoContact({ transporterId: t.id, body, tap, requirementId }));
  // Show the message on the trip it was about.
  if (handledFor && ins.insertId) await pool.query('UPDATE agent_messages SET requirement_id = ? WHERE id = ? AND requirement_id IS NULL', [handledFor, ins.insertId]);
  return { stored: true, contactId: null, handled: Boolean(handledFor) };
}

/* ------------------------------------------------------------------ incoming retries */

const INCOMING_TRIES = 3; // the first try plus two retries (after 1 and 5 minutes)

/**
 * Runs an incoming WhatsApp message (kind 'text' or 'media') through its handler. The webhook has
 * already answered Meta, so a failure would lose the message: it is kept as a 'failed' incoming
 * row with what is needed to run it again, and the worker retries it (retryIncoming).
 */
export async function processIncoming(kind, args, attempt = 0) {
  try {
    return kind === 'media' ? await handleIncomingMedia(args) : await handleIncoming(args);
  } catch (error) {
    logger.error(`[agent:webhook] ${kind} message failed (try ${attempt + 1}): ${error.message}`);
    if (!args?.waId || args.buffer) return null; // test uploads (with a file buffer) aren't retried
    const tries = attempt + 1;
    const retryIn = tries >= INCOMING_TRIES ? null : tries === 1 ? 1 : 5; // minutes; null = give up
    const saved = JSON.stringify({ retry: { kind, args } });
    const note = `${retryIn ? 'Will retry' : 'Gave up'}: ${error.message}`.slice(0, 300);
    try {
      const [upd] = await pool.query(
        `UPDATE agent_messages SET status = 'failed', attempts = ?, last_error = ?, template_params = ?, status_at = NOW(),
                next_attempt_at = IF(? IS NULL, NULL, NOW() + INTERVAL ? MINUTE)
          WHERE wa_message_id = ? AND direction = 'in'`,
        [tries, note, saved, retryIn, retryIn || 0, args.waId]
      );
      if (!upd.affectedRows) {
        // It failed before it was stored: keep it so it can be retried.
        await pool.query(
          `INSERT IGNORE INTO agent_messages (direction, kind, phone, body, status, attempts, last_error, template_params, wa_message_id, next_attempt_at, status_at)
           VALUES ('in', ?, ?, ?, 'failed', ?, ?, ?, ?, IF(? IS NULL, NULL, NOW() + INTERVAL ? MINUTE), NOW())`,
          [
            kind === 'media' ? 'pod' : 'reply',
            String(args.from || ''),
            String(kind === 'media' ? `[file: ${args.fileName || ''}]` : args.text || '(no text)').slice(0, 1000),
            tries,
            note,
            saved,
            args.waId,
            retryIn,
            retryIn || 0,
          ]
        );
      }
    } catch (e) {
      logger.error(`[agent:webhook] could not keep the failed message for a retry: ${e.message}`);
    }
    return null;
  }
}

/** Worker step: runs failed incoming messages again (each one at most INCOMING_TRIES times, within a day). */
async function retryIncoming() {
  const [rows] = await pool.query(
    `SELECT id, contact_id, attempts, template_params, created_at FROM agent_messages
      WHERE direction = 'in' AND status = 'failed' AND next_attempt_at IS NOT NULL AND next_attempt_at <= NOW()
        AND created_at >= NOW() - INTERVAL 1 DAY
      ORDER BY id LIMIT 10`
  );
  for (const m of rows) {
    let saved = null;
    try {
      saved = typeof m.template_params === 'string' ? JSON.parse(m.template_params) : m.template_params;
    } catch {
      saved = null;
    }
    if (!saved?.retry?.args?.waId) {
      await pool.query('UPDATE agent_messages SET next_attempt_at = NULL WHERE id = ?', [m.id]);
      continue;
    }
    // A file that was already saved (the failure came after that) is never saved twice.
    if (saved.retry.kind === 'media' && saved.retry.args.mediaId) {
      const [[doc]] = await pool.query('SELECT id FROM agent_documents WHERE wa_media_id = ? LIMIT 1', [saved.retry.args.mediaId]);
      if (doc) {
        await pool.query("UPDATE agent_messages SET next_attempt_at = NULL, last_error = 'The file was already saved' WHERE id = ?", [m.id]);
        continue;
      }
    }
    // The transporter wrote again since (and that was handled): running this older message now would
    // overrule the newer one (an old rate, a late "no truck"). Keep it as failed, with a note.
    if (saved.retry.kind === 'text') {
      const [[newer]] = await pool.query(
        "SELECT id FROM agent_messages WHERE direction = 'in' AND phone = ? AND id > ? AND status <> 'failed' LIMIT 1",
        [String(saved.retry.args.from || ''), m.id]
      );
      if (newer) {
        await pool.query(
          "UPDATE agent_messages SET next_attempt_at = NULL, last_error = 'Not retried: newer messages from this transporter were handled' WHERE id = ?",
          [m.id]
        );
        continue;
      }
      // The failure came after this conversation's reply was already queued: running it again would send
      // that reply twice. (Enquiries, reminders etc. the worker sent meanwhile don't count.)
      // Without a conversation (trip on the road, "Call me"): replies to that number of the kinds a handler sends.
      const [[replied]] = m.contact_id
        ? await pool.query(
            `SELECT id FROM agent_messages WHERE direction = 'out' AND contact_id = ? AND created_at >= ?
                AND kind NOT IN ('enquiry', 'reminder', 'trip_request', 'pod_request', 'pod_rejected', 'language') LIMIT 1`,
            [m.contact_id, m.created_at]
          )
        : await pool.query(
            `SELECT id FROM agent_messages WHERE direction = 'out' AND contact_id IS NULL AND RIGHT(phone, 10) = RIGHT(?, 10)
                AND created_at >= ? AND kind IN ('manager', 'answer', 'ack') LIMIT 1`,
            [String(saved.retry.args.from || ''), m.created_at]
          );
      if (replied) {
        await pool.query(
          "UPDATE agent_messages SET next_attempt_at = NULL, last_error = 'Not retried: a reply had already been sent' WHERE id = ?",
          [m.id]
        );
        continue;
      }
    }
    // Remove the failed copy (claiming it), so the handler stores the message again as it normally would.
    const [del] = await pool.query("DELETE FROM agent_messages WHERE id = ? AND direction = 'in' AND status = 'failed'", [m.id]);
    if (!del.affectedRows) continue;
    await processIncoming(saved.retry.kind, saved.retry.args, Number(m.attempts) || 1);
  }
}

const FIELD_LABELS = { vehicle_no: 'vehicle number', driver_mobile: 'driver mobile number' };

/**
 * Books the vehicle through the Requirements module (same as "Book vehicle") once the approved
 * transporter has sent the vehicle number and driver mobile on WhatsApp, and
 * AGENT_AUTO_BOOK_DELAY_MINUTES (20) have passed since the last detail came in. The booking is
 * stored in requirement_bookings and the requirement moves to Trip follow-up.
 */
export async function bookReadyVehicles() {
  const [ready] = await pool.query(
    `SELECT c.*, t.whatsapp FROM agent_contacts c
       JOIN requirements r ON r.id = c.requirement_id
       JOIN transporters t ON t.id = c.transporter_id
      WHERE c.purpose = 'trip_details' AND c.status = 'replied' AND r.status = 'open' AND r.current_stage = ${STAGE.BOOKING}
        AND c.vehicle_no IS NOT NULL AND c.driver_mobile IS NOT NULL
        AND c.updated_at <= NOW() - INTERVAL ? MINUTE
      LIMIT 20`,
    [agentConfig.autoBookDelayMinutes]
  );
  for (const c of ready) {
    const r = await loadRequirement(pool, c.requirement_id);
    const pad = (n) => String(n).padStart(2, '0');
    const at = c.reporting_at instanceof Date ? c.reporting_at : null;
    try {
      await requirements.bookVehicle(
        r.requirement_no,
        {
          vehicleNo: c.vehicle_no,
          driverName: c.driver_name,
          driverMobile: c.driver_mobile,
          // Wall-clock DATETIME read as UTC by the pool (timezone 'Z'): its UTC fields are the time the transporter gave.
          expectedReportingAt: at
            ? `${at.getUTCFullYear()}-${pad(at.getUTCMonth() + 1)}-${pad(at.getUTCDate())} ${pad(at.getUTCHours())}:${pad(at.getUTCMinutes())}:00`
            : null,
        },
        r.created_by
      );
    } catch (error) {
      if (error instanceof AppError && error.statusCode === 409) continue; // already booked by hand
      throw error;
    }
    await pool.query("UPDATE agent_contacts SET status = 'closed' WHERE id = ?", [c.id]);
    await addHistory(pool, r, STAGE.BOOKING, 'agent_booked', `booked vehicle ${c.vehicle_no} automatically from the WhatsApp details`);
    // Booked from what they sent with the rate: the approval message already confirmed it.
    if (c.replied_at) await chat.notify(pool, { contactId: c.id, r, transporterId: c.transporter_id, key: 'bookingConfirmed', kind: 'ack', args: [r] });
  }
}

/** Reads a conversation's replies again (e.g. after a misfiled message was moved to it). */
export async function rereadConversation(contactId) {
  const [[c]] = await pool.query('SELECT id FROM agent_contacts WHERE id = ?', [contactId]);
  if (!c) throw new AppError('Conversation not found.', 404);
  await withLock(c.id, () => chat.handleReply({ contactId: c.id, body: '', tap: null, silent: true }));
}

/* ------------------------------------------------------------------ 4. reminders */

/** The question the conversation is waiting on, again (in their language). Returns the transporter's name. */
const remind = (contact, r) => chat.remindContact(contact, r);

/** Between AGENT_REMINDER_HOURS (9-19), India time: nobody gets an enquiry reminder at night. */
function inReminderHours(now = new Date()) {
  const hour = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Kolkata' }).format(now));
  return hour >= agentConfig.reminderHours[0] && hour < agentConfig.reminderHours[1];
}

/** Automatic reminders: no answer yet, or "truck available" with some of the details still missing. */
export async function sendDueReminders() {
  const [due] = await pool.query(
    `SELECT c.* FROM agent_contacts c JOIN requirements r ON r.id = c.requirement_id
      WHERE r.status = 'open' AND c.reminders_sent < ?
        AND ((c.purpose = 'quote' AND ? AND c.last_asked_at <= NOW() - INTERVAL ? MINUTE
              AND ((c.status = 'waiting' AND c.replied_at IS NULL AND r.current_stage = ${STAGE.QUOTATIONS})
                OR (c.status = 'replied' AND c.step IN ('rate', 'rate_typing', 'details')
                    AND r.current_stage IN (${STAGE.QUOTATIONS}, ${STAGE.RATE_APPROVAL}))))
          OR (c.purpose = 'trip_details' AND c.status = 'waiting' AND r.current_stage = ${STAGE.BOOKING}
              AND c.last_asked_at <= NOW() - INTERVAL ? MINUTE))
      LIMIT 50`,
    [agentConfig.maxReminders, inReminderHours(), agentConfig.reminderAfterMinutes, agentConfig.tripReminderAfterMinutes]
  );
  for (const c of due) {
    const r = await loadRequirement(pool, c.requirement_id);
    const { name, sent } = await remind(c, r);
    if (sent) await addHistory(pool, r, r.current_stage, 'agent_reminder', `${c.replied_at ? `Details still missing from ${name}` : `No reply from ${name}`}; reminder ${c.reminders_sent + 1} sent on WhatsApp`);
  }
}

const REMIND_NOW_GAP_MINUTES = 10; // "Send reminder now" skips anyone asked less than this long ago

/** "Send reminder now" button: every transporter on this requirement who hasn't answered. */
export async function remindNow(ref) {
  const r = await loadRequirement(pool, ref);
  const purpose = r.current_stage === STAGE.BOOKING ? 'trip_details' : 'quote';
  const [waiting] = await pool.query(
    `SELECT * FROM agent_contacts WHERE requirement_id = ? AND purpose = ? AND status = 'waiting'
        ${purpose === 'quote' ? 'AND replied_at IS NULL' : ''}`,
    [r.id, purpose]
  );
  if (r.status !== 'open' || (purpose === 'quote' && r.current_stage !== STAGE.QUOTATIONS) || !waiting.length) {
    throw new AppError('There is nobody waiting for a reminder on this requirement.', 409);
  }
  const cutoff = Date.now() - REMIND_NOW_GAP_MINUTES * 60_000;
  const due = waiting.filter((c) => !c.last_asked_at || new Date(c.last_asked_at).getTime() <= cutoff);
  if (!due.length) {
    throw new AppError(`A message went to them less than ${REMIND_NOW_GAP_MINUTES} minutes ago. Give them a little time to answer.`, 409);
  }
  const names = [];
  for (const c of due) {
    const { name, sent } = await remind(c, r);
    if (sent) names.push(name);
  }
  if (names.length) await addHistory(pool, r, r.current_stage, 'agent_reminder', `Reminder sent on WhatsApp to ${names.join(', ')}`);
  return getAgentView(r.id);
}

/* ------------------------------------------------------------------ 4b. saving the quotations */

const UNCLEAR_STEPS = ['confirm_unit', 'confirm_high', 'confirm_ton'];
// A rate waiting for the transporter to confirm it (far too high, or per ton / full load) is not clear yet either; a withdrawn one never is.
const isClearQuote = (c) =>
  c.status !== 'declined' && c.quote_amount !== null && Number(c.quote_amount) >= agentConfig.minQuoteAmount && !UNCLEAR_STEPS.includes(c.step);
// The same test in SQL (on agent_contacts c), so requirements that can't be saved yet don't fill the batch.
const CLEAR_QUOTE_SQL = `(c.status <> 'declined' AND c.quote_amount IS NOT NULL AND c.quote_amount >= ${Number(agentConfig.minQuoteAmount) || 0}
   AND COALESCE(c.step, '') NOT IN ('confirm_unit', 'confirm_high', 'confirm_ton'))`;
const hasAnswered = (c) => isClearQuote(c) || c.status === 'declined';

/**
 * Saves the WhatsApp quotes through the Requirements module (same as "Save quotations"), which moves
 * the requirement to Rate approval for the admin. Happens as soon as every transporter has answered
 * (a clear rate or a decline), or AGENT_QUOTE_WINDOW_MINUTES after the enquiry. Needs at least one
 * clear quote; unclear amounts ("56") are not saved.
 */
async function autoSaveQuotations() {
  const [due] = await pool.query(
    `SELECT r.id, r.requirement_no, r.created_by,
            (MIN(c.created_at) <= NOW() - INTERVAL ? MINUTE) AS timeUp
       FROM requirements r JOIN agent_contacts c ON c.requirement_id = r.id AND c.purpose = 'quote'
      WHERE r.status = 'open' AND r.current_stage = ${STAGE.QUOTATIONS}
      GROUP BY r.id, r.requirement_no, r.created_by
     HAVING SUM(${CLEAR_QUOTE_SQL}) > 0
        AND (timeUp OR SUM(${CLEAR_QUOTE_SQL} OR c.status = 'declined') = COUNT(*))
      ORDER BY r.id
      LIMIT 50`,
    [agentConfig.quoteWindowMinutes]
  );
  for (const row of due) {
    const [contacts] = await pool.query(
      `SELECT c.transporter_id, c.status, c.quote_amount, c.step, t.name FROM agent_contacts c
         JOIN transporters t ON t.id = c.transporter_id WHERE c.requirement_id = ? AND c.purpose = 'quote'`,
      [row.id]
    );
    const clear = contacts.filter(isClearQuote);
    const everyoneAnswered = contacts.every(hasAnswered);
    if (!clear.length || !(everyoneAnswered || Number(row.timeUp))) continue;

    try {
      await requirements.recordQuotations(
        row.requirement_no,
        { quotes: clear.map((c) => ({ transporterId: c.transporter_id, amount: Number(c.quote_amount) })) },
        row.created_by
      );
    } catch (error) {
      if (error instanceof AppError && error.statusCode === 409) continue; // already saved by hand
      throw error;
    }
    // Someone withdrew while this was saving (their "no truck" came in between): take their quote back off.
    const savedIds = clear.map((c) => c.transporter_id);
    const [withdrawn] = await pool.query(
      `SELECT c.transporter_id AS id, t.name FROM agent_contacts c JOIN transporters t ON t.id = c.transporter_id
        WHERE c.requirement_id = ? AND c.purpose = 'quote' AND c.status = 'declined' AND c.transporter_id IN (?)`,
      [row.id, savedIds]
    );
    if (withdrawn.length) {
      const r = await loadRequirement(pool, row.id);
      for (const t of withdrawn) await chat.withdrawSavedQuote(r, t);
    }
    const waiting = contacts.filter((c) => !hasAnswered(c)).map((c) => c.name);
    const why = everyoneAnswered ? 'every transporter answered' : `${agentConfig.quoteWindowMinutes} minutes passed`;
    await addHistory(
      pool,
      row,
      STAGE.QUOTATIONS,
      'agent_quotes_saved',
      `saved ${clear.length} quotation${clear.length > 1 ? 's' : ''} automatically because ${why}` +
        `${waiting.length ? ` (no clear rate from ${waiting.join(', ')})` : ''}. Waiting for the admin to approve a rate.`
    );
  }
}

/* ------------------------------------------------------------------ 5. after rate approval */

/** For every newly approved rate: tell the transporter, and ask only for truck details they haven't sent yet. */
export async function requestTripDetails() {
  const [rows] = await pool.query(
    `SELECT r.id, a.transporter_id, a.approved_rate, t.name, t.whatsapp
       FROM requirements r
       JOIN requirement_rate_approvals a ON a.requirement_id = r.id
       JOIN transporters t ON t.id = a.transporter_id
       LEFT JOIN agent_runs ar ON ar.requirement_id = r.id
       LEFT JOIN agent_contacts c ON c.requirement_id = r.id AND c.purpose = 'trip_details'
      WHERE r.status = 'open' AND r.current_stage = ${STAGE.BOOKING} AND c.id IS NULL
        AND (ar.status IS NULL OR ar.status <> 'skipped')
        AND t.whatsapp IS NOT NULL AND TRIM(t.whatsapp) <> ''
      LIMIT 20`
  );
  for (const row of rows) {
    const r = await loadRequirement(pool, row.id);
    const [res] = await pool.query(
      `INSERT IGNORE INTO agent_contacts (requirement_id, transporter_id, purpose, reason, last_asked_at)
       VALUES (?, ?, 'trip_details', 'Rate approved', NOW())`,
      [r.id, row.transporter_id]
    );
    if (!res.affectedRows) continue;
    // The other transporters' quote conversations are finished.
    await pool.query("UPDATE agent_contacts SET status = 'closed' WHERE requirement_id = ? AND purpose = 'quote' AND status = 'waiting'", [r.id]);
    const { complete } = await chat.openTripConversation(pool, { contactId: res.insertId, r, transporterId: row.transporter_id, rate: row.approved_rate });
    await chat.tellNotPicked(pool, r, row.transporter_id);
    await addHistory(
      pool,
      r,
      STAGE.BOOKING,
      'agent_trip_request',
      complete
        ? `Told ${row.name} on WhatsApp that the rate is confirmed; using the truck and driver they sent with it`
        : `Told ${row.name} on WhatsApp that the rate is confirmed and asked for the missing vehicle and driver details`
    );
    if (!isWhatsAppTestMode() && !(await hasOpenWindow(row.transporter_id))) {
      await addHistory(
        pool,
        r,
        STAGE.BOOKING,
        'agent_needs_call',
        `${row.name} hasn't written for a day, so WhatsApp won't deliver the confirmation. Call them.`
      );
    }
  }
}

/* ------------------------------------------------------------------ 5b. delivery documents (POD) */

export const DOCUMENT_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' };
export const MAX_DOCUMENT_BYTES = 8 * 1024 * 1024;

/** Everything recorded for the trip that a delivery document can be checked against. */
async function expectedDetails(r) {
  const [[x]] = await pool.query(
    `SELECT r.sales_order_ref, r.delivery_date, b.vehicle_no, b.driver_name, b.driver_mobile, t.name AS transporter, a.approved_rate
       FROM requirements r
       LEFT JOIN requirement_bookings b ON b.requirement_id = r.id
       LEFT JOIN requirement_rate_approvals a ON a.requirement_id = r.id
       LEFT JOIN transporters t ON t.id = COALESCE(b.transporter_id, a.transporter_id)
      WHERE r.id = ?`,
    [r.id]
  );
  return {
    requirementNo: r.requirement_no,
    salesOrderRef: x?.sales_order_ref || '',
    from: r.fromName,
    to: r.toName,
    material: r.material,
    quantity: tonnes(r.quantity_tonnes),
    vehicleType: r.vehicleName,
    loadingDate: sqlDate(r.loading_date),
    deliveryDate: x?.delivery_date ? sqlDate(x.delivery_date) : '',
    transporter: x?.transporter || '',
    vehicleNo: x?.vehicle_no || '',
    driverName: x?.driver_name || '',
    driverMobile: x?.driver_mobile || '',
    today: sqlDate(new Date()),
  };
}

/**
 * Stores a delivery document (uploaded on screen, or sent by the transporter on WhatsApp).
 * The AI check runs in the background (checkDocuments).
 */
async function storeDocument(r, { name, mime, buffer, userId = null, source = 'upload', transporterId = null, caption = null, waMediaId = null }) {
  if (!DOCUMENT_TYPES[mime]) throw new AppError('Upload a photo (JPG, PNG, WebP) or a PDF.', 400);
  if (!buffer?.length) throw new AppError('The file is empty.', 400);
  if (buffer.length > MAX_DOCUMENT_BYTES) throw new AppError('The file is larger than 8 MB.', 413);

  const fileName = String(name || `document.${DOCUMENT_TYPES[mime]}`).replace(/[\\/\r\n]/g, '_').slice(0, 200);
  const [res] = await pool.query(
    `INSERT INTO agent_documents
       (requirement_id, kind, source, transporter_id, caption, wa_media_id, file_name, mime_type, size_bytes, content, uploaded_by, ai_status)
     VALUES (?, 'pod', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      r.id,
      source,
      transporterId,
      caption ? String(caption).slice(0, 500) : null,
      waMediaId,
      fileName,
      mime,
      buffer.length,
      buffer,
      userId,
      isLlmEnabled() ? 'pending' : 'skipped',
    ]
  );
  if (source === 'whatsapp') {
    await addHistory(pool, r, STAGE.DELIVERY, 'pod_received', `received the POD on WhatsApp: ${fileName}. Checking it now.`);
  } else {
    await pool.query(
      `INSERT INTO requirement_history (requirement_id, stage, action, message, created_by) VALUES (?, ?, 'pod_uploaded', ?, ?)`,
      [r.id, STAGE.DELIVERY, `Delivery document uploaded: ${fileName}`, userId]
    );
  }
  kickWorker();
  return res.insertId;
}

/** Upload on the Delivery step. */
export async function uploadDocument(ref, { name, mime, buffer }, userId) {
  const r = await loadRequirement(pool, ref);
  if (r.status !== 'open' || r.current_stage !== STAGE.DELIVERY) {
    throw new AppError('Delivery documents can be uploaded at the Delivery step.', 409);
  }
  await storeDocument(r, { name, mime, buffer, userId });
  return getAgentView(r.id);
}

/** The approved transporter's booking for a requirement, with their WhatsApp number. */
async function bookedTransporter(requirementId) {
  const [[b]] = await pool.query(
    `SELECT t.id, t.name, t.whatsapp FROM requirement_bookings b JOIN transporters t ON t.id = b.transporter_id
      WHERE b.requirement_id = ?`,
    [requirementId]
  );
  return b || null;
}

/** False for requirements the agent was told to leave to the manual flow. */
async function agentHandles(requirementId) {
  const [[run]] = await pool.query('SELECT status FROM agent_runs WHERE requirement_id = ?', [requirementId]);
  return !run || run.status !== 'skipped';
}

/**
 * A photo or document the transporter sent on WhatsApp. It is attached to the trip they are
 * delivering (Trip follow-up or Delivery step, booked with them): the one named in the caption
 * ("REQ-0012"), otherwise the latest one. `buffer` is given for simulated messages; otherwise the
 * file is downloaded from WhatsApp. `requirementId` pins the trip (simulated from a requirement screen).
 */
export async function handleIncomingMedia({ from, waId, mediaId = null, mime, fileName, caption = '', buffer = null, requirementId = null, fileSize = null }) {
  const [transporters] = await pool.query(
    "SELECT id, name, whatsapp FROM transporters WHERE RIGHT(REGEXP_REPLACE(whatsapp, '[^0-9]', ''), 10) = ? ORDER BY is_active DESC LIMIT 1",
    [last10(from)]
  );
  const t = transporters[0] || null;

  let r = null;
  if (t) {
    const [trips] = await pool.query(
      `SELECT r.id, r.requirement_no FROM requirements r JOIN requirement_bookings b ON b.requirement_id = r.id
        WHERE b.transporter_id = ? AND r.status = 'open' AND r.current_stage IN (${STAGE.TRIP_FOLLOWUP}, ${STAGE.DELIVERY})
        ORDER BY r.current_stage DESC, b.booked_at DESC`,
      [t.id]
    );
    const named = String(caption).match(/\bREQ[\s-]?0*(\d+)\b/i);
    const pick = requirementId
      ? trips.find((x) => x.id === requirementId)
      : (named && trips.find((x) => Number(x.requirement_no.replace(/\D/g, '')) === Number(named[1]))) || trips[0];
    if (pick) r = await loadRequirement(pool, pick.id);
  }

  // Keep the message itself, like any other WhatsApp message (and ignore Meta's duplicate deliveries).
  const [ins] = await pool.query(
    `INSERT IGNORE INTO agent_messages (requirement_id, transporter_id, direction, kind, phone, body, status, wa_message_id, status_at)
     VALUES (?, ?, 'in', 'pod', ?, ?, 'received', ?, NOW())`,
    [r?.id || null, t?.id || null, String(from), `${caption ? `${caption} ` : ''}[file: ${fileName}]`.slice(0, 1000), waId]
  );
  if (!ins.affectedRows || !t || !r) return { stored: false, requirementId: r?.id || null };

  const type = String(mime || '').split(';')[0].trim().toLowerCase();
  if (!DOCUMENT_TYPES[type]) {
    await chat.notify(pool, { r, transporterId: t.id, key: 'podWrongType', kind: 'follow_up' });
    return { stored: false, requirementId: r.id };
  }
  // The size is checked before the file is read into memory (webhook file_size, then Meta's file_size / Content-Length).
  const file =
    Number(fileSize) > MAX_DOCUMENT_BYTES
      ? { buffer: null, tooLarge: true }
      : buffer
        ? { buffer }
        : await downloadMedia(mediaId, { maxBytes: MAX_DOCUMENT_BYTES });
  if (file.tooLarge || !file.buffer || file.buffer.length > MAX_DOCUMENT_BYTES) {
    await chat.notify(pool, { r, transporterId: t.id, key: 'podTooLarge', kind: 'follow_up' });
    return { stored: false, requirementId: r.id };
  }
  const documentId = await storeDocument(r, {
    name: fileName,
    mime: type,
    buffer: file.buffer,
    source: 'whatsapp',
    transporterId: t.id,
    caption,
    waMediaId: mediaId,
  });
  await chat.notify(pool, { r, transporterId: t.id, key: 'podReceived', kind: 'ack' });
  return { stored: true, requirementId: r.id, documentId };
}

/** Test mode only: pretend the booked transporter sent this file on WhatsApp. */
export async function simulateDocument(ref, { name, mime, buffer, caption = '' }) {
  if (!isWhatsAppTestMode()) throw new AppError('Files can only be simulated in test mode.', 409);
  const r = await loadRequirement(pool, ref);
  if (r.status !== 'open' || ![STAGE.TRIP_FOLLOWUP, STAGE.DELIVERY].includes(r.current_stage)) {
    throw new AppError('The POD can be sent at the Trip follow-up or Delivery step.', 409);
  }
  const t = await bookedTransporter(r.id);
  if (!t) throw new AppError('No vehicle is booked for this requirement.', 409);
  if (!DOCUMENT_TYPES[mime]) throw new AppError('Send a photo (JPG, PNG, WebP) or a PDF.', 400);
  const result = await handleIncomingMedia({
    from: t.whatsapp,
    waId: `test-in-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    mime,
    fileName: name || `pod.${DOCUMENT_TYPES[mime]}`,
    caption,
    buffer,
    requirementId: r.id,
  });
  if (!result.stored) throw new AppError('The file was received but could not be attached to this trip.', 409);
  return getAgentView(r.id);
}

/**
 * At the Delivery step: ask the transporter on WhatsApp for the POD, and remind them while no
 * usable document has arrived (none waiting to be checked or verified). After a rejection the
 * request counts again from the rejection.
 */
async function requestPods() {
  const [rows] = await pool.query(
    `SELECT r.id, b.transporter_id, t.name, t.whatsapp,
            (SELECT MAX(d.reviewed_at) FROM agent_documents d WHERE d.requirement_id = r.id AND d.review_status = 'rejected') AS lastRejected
       FROM requirements r
       JOIN requirement_bookings b ON b.requirement_id = r.id
       JOIN transporters t ON t.id = b.transporter_id
       LEFT JOIN agent_runs ar ON ar.requirement_id = r.id
      WHERE r.status = 'open' AND r.current_stage = ${STAGE.DELIVERY}
        AND (ar.status IS NULL OR ar.status <> 'skipped')
        AND t.whatsapp IS NOT NULL AND TRIM(t.whatsapp) <> ''
        AND NOT EXISTS (SELECT 1 FROM agent_documents d WHERE d.requirement_id = r.id AND d.review_status IN ('pending','verified'))
        AND NOT EXISTS (SELECT 1 FROM agent_messages pm WHERE pm.requirement_id = r.id AND pm.direction = 'out' AND pm.kind IN ('pod_request', 'pod_rejected')
              AND pm.created_at > NOW() - INTERVAL ? MINUTE
              AND NOT EXISTS (SELECT 1 FROM agent_documents d2 WHERE d2.requirement_id = r.id AND d2.review_status = 'rejected' AND d2.reviewed_at > pm.created_at))
        AND (SELECT COUNT(*) FROM agent_messages pm WHERE pm.requirement_id = r.id AND pm.direction = 'out' AND pm.kind IN ('pod_request', 'pod_rejected')
              AND NOT EXISTS (SELECT 1 FROM agent_documents d3 WHERE d3.requirement_id = r.id AND d3.review_status = 'rejected' AND d3.reviewed_at > pm.created_at)) <= ?
      ORDER BY r.id
      LIMIT 50`,
    [agentConfig.tripReminderAfterMinutes, agentConfig.maxReminders]
  );
  for (const row of rows) {
    const [[asked]] = await pool.query(
      `SELECT COUNT(*) AS n, MAX(created_at) AS lastAt, (MAX(created_at) <= NOW() - INTERVAL ? MINUTE) AS due
         FROM agent_messages WHERE requirement_id = ? AND direction = 'out' AND kind IN ('pod_request', 'pod_rejected')
          AND (? IS NULL OR created_at >= ?)`,
      [agentConfig.tripReminderAfterMinutes, row.id, row.lastRejected, row.lastRejected]
    );
    const n = Number(asked.n);
    if (n > 0 && (!Number(asked.due) || n > agentConfig.maxReminders)) continue;
    const r = await loadRequirement(pool, row.id);
    await chat.notify(pool, { r, transporterId: row.transporter_id, key: 'pod_request', kind: 'pod_request', args: [r, n > 0] });
    await addHistory(
      pool,
      r,
      STAGE.DELIVERY,
      n ? 'agent_pod_reminder' : 'agent_pod_request',
      n ? `No POD yet from ${row.name}; reminder ${n} sent on WhatsApp` : `Asked ${row.name} on WhatsApp for the POD`
    );
  }
}

/** Background: the AI reads each new document and checks it against the trip. */
async function checkDocuments() {
  // 'checking' left behind by a restart is picked up again after 5 minutes
  const [docs] = await pool.query(
    `SELECT id, requirement_id, file_name, mime_type, content FROM agent_documents
      WHERE ai_status = 'pending' OR (ai_status = 'checking' AND ai_checked_at < NOW() - INTERVAL 5 MINUTE)
      ORDER BY id LIMIT 3`
  );
  for (const d of docs) {
    const [claim] = await pool.query(
      "UPDATE agent_documents SET ai_status = 'checking', ai_checked_at = NOW() WHERE id = ? AND ai_status IN ('pending','checking')",
      [d.id]
    );
    if (!claim.affectedRows) continue;
    const r = await loadRequirement(pool, d.requirement_id);
    try {
      const result = await readDeliveryDocument(
        { name: d.file_name, mime: d.mime_type, base64: Buffer.from(d.content).toString('base64') },
        await expectedDetails(r)
      );
      await pool.query(
        `UPDATE agent_documents SET ai_status = 'done', ai_verdict = ?, ai_result = ?, ai_error = NULL, ai_model = ?, ai_checked_at = NOW()
          WHERE id = ?`,
        [result.verdict, JSON.stringify(result), llmLabel(), d.id]
      );
      const issues = result.checks.filter((c) => c.status === 'mismatch').map((c) => c.field.replace(/_/g, ' '));
      await addHistory(
        pool,
        r,
        STAGE.DELIVERY,
        'agent_pod_checked',
        result.verdict === 'match'
          ? `checked ${d.file_name}: matches the trip details. Waiting for the admin to verify it.`
          : result.verdict === 'mismatch'
            ? `checked ${d.file_name}: does not match (${issues.join(', ')}). Waiting for the admin.`
            : `checked ${d.file_name}: some details could not be confirmed. Waiting for the admin.`
      );
    } catch (error) {
      logger.warn(`[agent] Document ${d.id} check failed: ${error.message}`);
      await pool.query("UPDATE agent_documents SET ai_status = 'failed', ai_error = ?, ai_checked_at = NOW() WHERE id = ?", [
        String(error.message).slice(0, 300),
        d.id,
      ]);
    }
  }
}

async function loadDocument(requirementRef, documentId) {
  const r = await loadRequirement(pool, requirementRef);
  const [[d]] = await pool.query('SELECT * FROM agent_documents WHERE id = ? AND requirement_id = ?', [documentId, r.id]);
  if (!d) throw new AppError('Document not found.', 404);
  return { r, d };
}

/** The file itself, for the preview on screen. */
export async function getDocumentFile(ref, documentId) {
  const { d } = await loadDocument(ref, documentId);
  return { name: d.file_name, mime: d.mime_type, content: d.content };
}

/** "Check again" - e.g. after the booking details were corrected or the AI call failed. */
export async function recheckDocument(ref, documentId) {
  const { r, d } = await loadDocument(ref, documentId);
  if (!isLlmEnabled()) throw new AppError('No AI reader is configured. Check the document by hand.', 409);
  if (d.ai_status === 'checking') throw new AppError('The AI is already checking this document.', 409);
  await pool.query("UPDATE agent_documents SET ai_status = 'pending', ai_error = NULL WHERE id = ?", [d.id]);
  kickWorker();
  return getAgentView(r.id);
}

/** The admin's own check: verified or rejected, with a note. */
export async function reviewDocument(ref, documentId, { status, note }, userId) {
  const { r, d } = await loadDocument(ref, documentId);
  if (r.status !== 'open' || r.current_stage !== STAGE.DELIVERY) {
    throw new AppError('Documents can be verified at the Delivery step.', 409);
  }
  if (status === 'rejected' && !note) throw new AppError('Say why the document is rejected.', 400);
  await pool.query(
    'UPDATE agent_documents SET review_status = ?, review_note = ?, reviewed_by = ?, reviewed_at = NOW() WHERE id = ?',
    [status, note || null, userId, d.id]
  );
  await pool.query(
    `INSERT INTO requirement_history (requirement_id, stage, action, message, created_by) VALUES (?, ?, ?, ?, ?)`,
    [
      r.id,
      STAGE.DELIVERY,
      status === 'verified' ? 'pod_document_verified' : 'pod_document_rejected',
      `${d.file_name} ${status === 'verified' ? 'verified by the admin' : 'rejected by the admin'}${note ? `: ${note}` : ''}`.slice(0, 500),
      userId,
    ]
  );

  // Tell the transporter on WhatsApp: rejected -> send the correct copy (with the reason); verified -> thanks.
  const t = await bookedTransporter(r.id);
  if (t?.whatsapp && (d.source === 'whatsapp' || (await agentHandles(r.id)))) {
    if (status === 'rejected') {
      await chat.notify(pool, { r, transporterId: t.id, key: 'podRejected', kind: 'pod_rejected', args: [r, note] });
      await addHistory(pool, r, STAGE.DELIVERY, 'agent_pod_request', `Asked ${t.name} on WhatsApp for a correct POD`);
    } else if (d.review_status !== 'verified') {
      await chat.notify(pool, { r, transporterId: t.id, key: 'podVerified', kind: 'ack' });
    }
  }
  return getAgentView(r.id);
}

/* ------------------------------------------------------------------ 5c. final approval (Payment step) */

const maskAccount = (n) => (n ? `${'•'.repeat(Math.max(String(n).length - 4, 0))}${String(n).slice(-4)}` : '');

/**
 * Everything the admin needs for the final approval at the Payment step: the transporter's details
 * from the Transporters page (contact, address, approved bank account), the verified POD, and the
 * settlement (approved rate - damage = payable). `problems` lists what blocks the approval.
 */
async function finalApprovalData(r) {
  const [[x]] = await pool.query(
    `SELECT a.approved_rate, a.transporter_id, dl.pod_number, COALESCE(dl.damage_amount, 0) AS damage,
            dl.damage_note, dl.verified_at AS delivery_verified_at, du.name AS delivery_verified_by,
            t.name, t.contact_person, t.mobile, t.whatsapp, t.city, t.address, t.regular_routes, t.is_active,
            t.account_holder, t.bank_name, t.account_number, t.ifsc, t.bank_status
       FROM requirements r
       JOIN requirement_rate_approvals a ON a.requirement_id = r.id
       JOIN transporters t ON t.id = a.transporter_id
       LEFT JOIN requirement_deliveries dl ON dl.requirement_id = r.id
       LEFT JOIN users du ON du.id = dl.verified_by
      WHERE r.id = ?`,
    [r.id]
  );
  if (!x) throw new AppError('No rate has been approved for this requirement.', 409);
  const [[doc]] = await pool.query(
    `SELECT d.id, d.file_name, d.source, d.ai_verdict, rv.name AS reviewed_by, d.reviewed_at, d.ai_result
       FROM agent_documents d LEFT JOIN users rv ON rv.id = d.reviewed_by
      WHERE d.requirement_id = ? AND d.review_status = 'verified' ORDER BY d.reviewed_at DESC LIMIT 1`,
    [r.id]
  );
  const [[saved]] = await pool.query(
    `SELECT f.*, u.name AS approved_by_name FROM agent_final_approvals f JOIN users u ON u.id = f.approved_by
      WHERE f.requirement_id = ?`,
    [r.id]
  );

  // Tonnage check, tarpaulin and loading charge come in too (see requirements.settlement.js).
  const full = await loadSettlement(pool, r.id);
  const approvedRate = full.grossRate;
  const deduction = full.deduction;
  // 'rejected' = a later change was turned down; the live details (approved earlier) are still in use.
  const bankReady = ['approved', 'rejected'].includes(x.bank_status) && Boolean(x.account_number && x.ifsc && x.account_holder);
  // An approval given for other bank details than the live ones no longer counts: it has to be given again.
  let savedBank = null;
  if (saved) {
    let snap = saved.transporter_snapshot;
    if (typeof snap === 'string') {
      try {
        snap = JSON.parse(snap);
      } catch {
        snap = null;
      }
    }
    savedBank = snap?.bank || {};
  }
  const staleApproval = Boolean(
    saved &&
      (savedBank.accountNumber !== x.account_number ||
        String(savedBank.ifsc || '').toUpperCase() !== String(x.ifsc || '').toUpperCase() ||
        savedBank.accountHolder !== x.account_holder)
  );
  const problems = [];
  if (!bankReady) {
    problems.push(
      x.bank_status === 'pending'
        ? `${x.name}'s bank details are waiting for approval on the Transporters page.`
        : `${x.name} has no approved bank details. Add them on the Transporters page (they need a second person's approval).`
    );
  }
  // A POD checked on paper at the Delivery step (no upload) counts as verified by the person who recorded it.
  const paperPod = !doc && Boolean(x.pod_number) && String(x.damage_note || '').includes(PAPER_POD_NOTE);
  if (!doc && !paperPod) problems.push('No delivery document has been verified at the Delivery step.');
  if (!x.pod_number) problems.push('The POD has not been recorded yet.');
  if (!x.is_active) problems.push(`${x.name} is marked inactive on the Transporters page.`);

  const docResult = typeof doc?.ai_result === 'string' ? JSON.parse(doc.ai_result) : doc?.ai_result;
  return {
    raw: x,
    view: {
      transporter: {
        id: x.transporter_id,
        name: x.name,
        contactPerson: x.contact_person,
        mobile: x.mobile,
        whatsapp: x.whatsapp,
        city: x.city,
        address: x.address,
        regularRoutes: x.regular_routes,
        active: Boolean(x.is_active),
        bank: {
          status: x.bank_status, // none | pending | approved | rejected
          ready: bankReady,
          accountHolder: x.account_holder,
          bankName: x.bank_name,
          accountNumber: maskAccount(x.account_number),
          ifsc: x.ifsc,
        },
      },
      pod: {
        number: x.pod_number,
        documentId: doc?.id || null,
        fileName: doc?.file_name || null,
        source: doc?.source || (paperPod ? 'paper' : null),
        aiVerdict: doc?.ai_verdict || null,
        documentNumber: docResult?.extracted?.document_number || '',
        verifiedBy: doc?.reviewed_by || (paperPod ? x.delivery_verified_by : null),
        verifiedAt: doc?.reviewed_at || (paperPod ? x.delivery_verified_at : null),
        paper: paperPod,
      },
      settlement: { approvedRate, deduction, payable: full.payable },
      problems,
      // true when an earlier approval was for bank details that have since changed
      staleApproval,
      approval: saved && !staleApproval
        ? {
            by: saved.approved_by_name,
            at: saved.approved_at,
            note: saved.note,
            payable: Number(saved.payable),
            podNumber: saved.pod_number,
          }
        : null,
    },
    doc,
  };
}

export async function getFinalApproval(ref) {
  const r = await loadRequirement(pool, ref);
  return (await finalApprovalData(r)).view;
}

/** The admin's final approval: stores what was approved (transporter + bank details, POD, amounts). */
export async function giveFinalApproval(ref, { note }, userId) {
  const r = await loadRequirement(pool, ref);
  if (r.status !== 'open' || r.current_stage !== STAGE.PAYMENT) {
    throw new AppError('The final approval is given at the Payment step.', 409);
  }
  const { raw: x, view, doc } = await finalApprovalData(r);
  if (view.approval) throw new AppError('The final approval has already been given.', 409);
  if (view.problems.length) throw new AppError(view.problems.join(' '), 409);
  // The earlier approval was for bank details that changed since: replace it with this one.
  if (view.staleApproval) await pool.query('DELETE FROM agent_final_approvals WHERE requirement_id = ?', [r.id]);

  const snapshot = {
    name: x.name,
    contactPerson: x.contact_person,
    mobile: x.mobile,
    whatsapp: x.whatsapp,
    city: x.city,
    address: x.address,
    bank: { accountHolder: x.account_holder, bankName: x.bank_name, accountNumber: x.account_number, ifsc: x.ifsc },
  };
  try {
    await pool.query(
      `INSERT INTO agent_final_approvals
         (requirement_id, transporter_id, document_id, pod_number, approved_rate, deduction, payable, transporter_snapshot, note, approved_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        r.id,
        x.transporter_id,
        doc?.id || null,
        x.pod_number,
        view.settlement.approvedRate,
        view.settlement.deduction,
        view.settlement.payable,
        JSON.stringify(snapshot),
        note || null,
        userId,
      ]
    );
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') throw new AppError('The final approval has already been given.', 409);
    throw error;
  }
  await pool.query(
    `INSERT INTO requirement_history (requirement_id, stage, action, message, created_by) VALUES (?, ?, 'final_approval', ?, ?)`,
    [
      r.id,
      STAGE.PAYMENT,
      `Final approval: pay ${money(view.settlement.payable)} to ${x.name} (${x.bank_name}, account ${maskAccount(x.account_number)}), POD ${x.pod_number}${note ? `. ${note}` : ''}`.slice(0, 500),
      userId,
    ]
  );
  return getFinalApproval(r.id);
}

/* ------------------------------------------------------------------ 6. new requirements */

async function startNewRequirements() {
  const [rows] = await pool.query(
    `SELECT r.id FROM requirements r LEFT JOIN agent_runs ar ON ar.requirement_id = r.id
      WHERE ar.requirement_id IS NULL AND r.status = 'open' ORDER BY r.id LIMIT 10`
  );
  for (const { id } of rows) {
    await startEnquiry(id).catch(() => {}); // the failure is stored on the run and shown on screen
  }
}

/* ------------------------------------------------------------------ worker */

let timer = null;
let running = false;
let again = false;

let checkingDocuments = false;

async function tick() {
  // Document checks can take a minute: they run alongside, so WhatsApp messages are never held up.
  if (!checkingDocuments) {
    checkingDocuments = true;
    checkDocuments()
      .catch((error) => logger.error(`[agent] checkDocuments failed: ${error.message}`))
      .finally(() => {
        checkingDocuments = false;
      });
  }
  if (running) {
    again = true;
    return;
  }
  running = true;
  // Only one server's worker runs at a time (two servers on one database would send everything twice).
  let lockConn = null;
  try {
    lockConn = await pool.getConnection();
    // Named per database: a test copy on the same MySQL server must not stop this one's worker.
    const [[got]] = await lockConn.query("SELECT GET_LOCK(CONCAT('claritas_agent_worker:', DATABASE()), 0) AS ok");
    if (!got?.ok) {
      lockConn.release();
      lockConn = null;
      running = false;
      return;
    }
  } catch (error) {
    logger.error(`[agent] worker lock failed: ${error.message}`);
    lockConn?.release();
    running = false;
    return;
  }
  try {
    do {
      again = false;
      for (const step of [
        startNewRequirements,
        autoSaveQuotations,
        requestTripDetails,
        bookReadyVehicles,
        requestPods,
        followUpCalls, // before the reminders, so nobody gets both at once
        sendDueReminders,
        placeDueCalls,
        retryIncoming,
        sendQueued,
        sendDailyReportIfDue,
      ]) {
        try {
          await step();
        } catch (error) {
          logger.error(`[agent] ${step.name} failed: ${error.message}`);
        }
      }
    } while (again);
  } finally {
    try {
      await lockConn.query("SELECT RELEASE_LOCK(CONCAT('claritas_agent_worker:', DATABASE()))");
    } catch {
      // the lock goes with the connection anyway
    }
    lockConn.release();
    running = false;
  }
}

/** Runs the next round right away (after a message was queued). */
export function kickWorker() {
  if (timer) setImmediate(() => tick());
}

export function startWorker() {
  if (timer) return;
  timer = setInterval(tick, agentConfig.workerIntervalSeconds * 1000);
  timer.unref(); // never keeps the process alive on shutdown
  setTimeout(tick, 1500).unref();
  logger.info(
    `[agent] AI agent running: WhatsApp ${isWhatsAppTestMode() ? 'TEST MODE (messages only logged)' : 'live'}, ` +
      `replies read by ${isLlmEnabled() ? llmLabel() : 'built-in rules (no OPENROUTER_API_KEY or ANTHROPIC_API_KEY)'}.`
  );
}

export function stopWorker() {
  clearInterval(timer);
  timer = null;
}

/* ------------------------------------------------------------------ screen data */

const label = { queued: 'Queued', sending: 'Sending', sent: 'Sent', delivered: 'Delivered', read: 'Read', failed: 'Not delivered' };
// A plain-text fallback that WhatsApp accepted but hasn't confirmed shows as "Sent, not confirmed".
const labelFor = (m) => (m.status === 'sent' && m.last_error === UNCONFIRMED_NOTE ? 'Sent, not confirmed' : label[m.status]);

/** Everything the requirement screen shows about the agent. */
export async function getAgentView(ref) {
  const r = await loadRequirement(pool, ref);
  const [[runs], [contacts], [lastOut], [log], [saved], [docs]] = await Promise.all([
    pool.query('SELECT status, basis, note, created_at AS at FROM agent_runs WHERE requirement_id = ?', [r.id]),
    pool.query(
      `SELECT c.*, t.name, t.city, t.whatsapp FROM agent_contacts c JOIN transporters t ON t.id = c.transporter_id
        WHERE c.requirement_id = ? ORDER BY c.purpose, c.pick_order, c.id`,
      [r.id]
    ),
    // latest outgoing message per conversation (delivery tick)
    pool.query(
      `SELECT m.contact_id, m.status, m.last_error, m.test_mode, m.kind FROM agent_messages m
        JOIN (SELECT contact_id, MAX(id) AS id FROM agent_messages WHERE requirement_id = ? AND direction = 'out'
                 AND kind IN ('language','enquiry','reminder','trip_request') GROUP BY contact_id) x ON x.id = m.id`,
      [r.id]
    ),
    pool.query(
      `SELECT m.id, m.direction, m.kind, m.lang, m.body, m.interactive, m.status, m.last_error, m.created_at AS at,
              m.transporter_id AS transporterId, t.name AS transporter
         FROM agent_messages m LEFT JOIN transporters t ON t.id = m.transporter_id
        WHERE m.requirement_id = ? ORDER BY m.id DESC LIMIT 60`,
      [r.id]
    ),
    // quotes already saved on the Quotations step (only these can be approved at Rate approval)
    pool.query('SELECT transporter_id FROM requirement_quotations WHERE requirement_id = ?', [r.id]),
    // delivery documents (without the file itself)
    pool.query(
      `SELECT d.id, d.file_name, d.mime_type, d.size_bytes, d.uploaded_at, up.name AS uploaded_by, d.source, st.name AS sent_by,
              d.caption, d.ai_status, d.ai_verdict, d.ai_result, d.ai_error, d.ai_model, d.ai_checked_at,
              d.review_status, d.review_note, rv.name AS reviewed_by, d.reviewed_at
         FROM agent_documents d
         LEFT JOIN users up ON up.id = d.uploaded_by
         LEFT JOIN transporters st ON st.id = d.transporter_id
         LEFT JOIN users rv ON rv.id = d.reviewed_by
        WHERE d.requirement_id = ? ORDER BY d.id DESC`,
      [r.id]
    ),
  ]);
  const savedIds = new Set(saved.map((s) => s.transporter_id));
  const delivery = new Map(lastOut.map((m) => [m.contact_id, m]));
  const languages = await chat.languagesOf([...new Set(contacts.map((c) => c.transporter_id))]);
  const run = runs[0] || null;

  const toQuote = (c) => {
    const d = delivery.get(c.id);
    const answered = c.replied_at !== null;
    return {
      transporterId: c.transporter_id,
      name: c.name,
      city: c.city,
      reason: c.reason,
      pickOrder: c.pick_order,
      language: languages.get(c.transporter_id) || null, // ta | en | null (not chosen yet)
      step: c.step, // what the chat is waiting for (language, enquiry, rate, ...)
      amount: c.quote_amount === null ? null : Number(c.quote_amount),
      vehicleNo: c.vehicle_no || '',
      vehicleType: c.vehicle_type || '',
      driverMobile: c.driver_mobile || '',
      vehicleAvailable: c.vehicle_available === null ? null : Boolean(c.vehicle_available),
      state:
        c.quote_amount !== null
          ? Number(c.quote_amount) < agentConfig.minQuoteAmount || UNCLEAR_STEPS.includes(c.step)
            ? 'check' // amount too low to be a full-trip rate: the admin should confirm it
            : 'quoted'
          : c.status === 'declined'
            ? 'declined'
            : answered
              ? 'replied'
              : 'no_reply',
      summary: c.reply_summary,
      replyText: c.reply_text,
      repliedAt: c.replied_at,
      lastAskedAt: c.last_asked_at,
      remindersSent: c.reminders_sent,
      saved: savedIds.has(c.transporter_id),
      delivery: d ? { status: d.status, label: labelFor(d), error: d.last_error, testMode: Boolean(d.test_mode) } : null,
    };
  };
  const quotes = contacts.filter((c) => c.purpose === 'quote').map(toQuote);
  // Ranking: lowest quote first, then unclear amounts, replies without a rate, declines, and finally no reply.
  const order = { quoted: 0, check: 1, replied: 2, declined: 3, no_reply: 4 };
  quotes.sort((a, b) => order[a.state] - order[b.state] || (a.amount ?? 0) - (b.amount ?? 0) || (a.pickOrder ?? 99) - (b.pickOrder ?? 99));
  let rank = 0;
  for (const q of quotes) q.rank = q.state === 'quoted' ? ++rank : null;

  const tc = contacts.find((c) => c.purpose === 'trip_details');
  const pad = (n) => String(n).padStart(2, '0');
  // Wall-clock DATETIME read as UTC by the pool (timezone 'Z'): its UTC fields are the wall-clock time.
  const local = (d) => (d ? `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}` : '');
  const tripDetails = tc
    ? {
        transporterId: tc.transporter_id,
        name: tc.name,
        complete: tc.status === 'replied',
        language: languages.get(tc.transporter_id) || null,
        step: tc.step, // vehicle, driver, time, confirm, done
        vehicleNo: tc.vehicle_no || '',
        vehicleType: tc.vehicle_type || '',
        driverName: tc.driver_name || '',
        driverMobile: tc.driver_mobile || '',
        expectedReportingAt: local(tc.reporting_at),
        missing: Object.keys(FIELD_LABELS).filter((k) => !tc[k]).map((k) => FIELD_LABELS[k]),
        summary: tc.reply_summary,
        replyText: tc.reply_text,
        repliedAt: tc.replied_at,
        lastAskedAt: tc.last_asked_at,
        remindersSent: tc.reminders_sent,
        delivery: delivery.get(tc.id) ? { status: delivery.get(tc.id).status, label: labelFor(delivery.get(tc.id)), error: delivery.get(tc.id).last_error } : null,
      }
    : null;

  return {
    requirementNo: r.requirement_no,
    stage: r.current_stage,
    status: r.status,
    testMode: isWhatsAppTestMode(),
    readsWith: isLlmEnabled() ? 'llm' : 'rules',
    readsWithLabel: llmShortLabel(), // which model reads the replies, e.g. "nemotron-3.5-super-vl:free via OpenRouter"
    reminder: {
      afterMinutes: r.current_stage === STAGE.BOOKING ? agentConfig.tripReminderAfterMinutes : agentConfig.reminderAfterMinutes,
      max: agentConfig.maxReminders,
    },
    minQuoteAmount: agentConfig.minQuoteAmount,
    // WhatsApp POD requests at the Delivery step (incl. reminders and requests after a rejection)
    podRequests: log
      .filter((m) => m.direction === 'out' && (m.kind === 'pod_request' || m.kind === 'pod_rejected'))
      .map((m) => ({ at: m.at, status: m.status, transporter: m.transporter })),
    podReminder: { afterMinutes: agentConfig.tripReminderAfterMinutes, max: agentConfig.maxReminders },
    documents: docs.map((d) => ({
      id: d.id,
      fileName: d.file_name,
      mimeType: d.mime_type,
      sizeBytes: d.size_bytes,
      uploadedAt: d.uploaded_at,
      uploadedBy: d.uploaded_by,
      source: d.source, // upload | whatsapp
      sentBy: d.sent_by, // transporter, when it came on WhatsApp
      caption: d.caption,
      ai: {
        status: d.ai_status, // pending | checking | done | failed | skipped
        verdict: d.ai_verdict, // match | mismatch | unclear
        result: typeof d.ai_result === 'string' ? JSON.parse(d.ai_result) : d.ai_result,
        error: d.ai_error,
        model: d.ai_model,
        checkedAt: d.ai_checked_at,
      },
      review: { status: d.review_status, note: d.review_note, by: d.reviewed_by, at: d.reviewed_at },
    })),
    // When the quotations are saved automatically (Quotations step only)
    autoSave: (() => {
      const asked = contacts.filter((c) => c.purpose === 'quote').map((c) => new Date(c.created_at).getTime());
      if (!asked.length) return null;
      return { minutes: agentConfig.quoteWindowMinutes, at: new Date(Math.min(...asked) + agentConfig.quoteWindowMinutes * 60000) };
    })(),
    run: run && { status: run.status, basis: run.basis, note: run.note, at: run.at },
    quotes,
    waitingCount: quotes.filter((q) => q.state === 'no_reply').length,
    tripDetails,
    pending: lastOut.some((m) => m.status === 'queued' || m.status === 'sending'),
    log: log.map(({ last_error: lastError, interactive, ...m }) => ({
      ...m,
      // the buttons or list rows sent under the message (titles), so the screen can show and simulate taps
      buttons: choicesOf(typeof interactive === 'string' ? JSON.parse(interactive) : interactive).map((b) => b.title),
      statusLabel: m.direction === 'in' ? 'Received' : labelFor({ status: m.status, last_error: lastError }),
    })),
  };
}

/** "Start AI agent" button for requirements the agent didn't handle automatically. */
export async function startManually(ref, userId) {
  const r = await loadRequirement(pool, ref);
  const resend = r.status === 'open' && r.current_stage === STAGE.QUOTATIONS && (await needsEnquiryResend(r.id));
  if (!resend && (r.status !== 'open' || r.current_stage !== STAGE.ENQUIRY)) {
    throw new AppError('The agent can only send the enquiry while the requirement is at the Enquiry step.', 409);
  }
  await startEnquiry(r.id, { userId });
  return getAgentView(r.id);
}

/** Test mode only: pretend the transporter wrote this on WhatsApp. */
export async function simulateReply(ref, { transporterId, text }) {
  if (!isWhatsAppTestMode()) throw new AppError('Replies can only be simulated in test mode.', 409);
  const r = await loadRequirement(pool, ref);
  const [[t]] = await pool.query(
    'SELECT t.whatsapp FROM agent_contacts c JOIN transporters t ON t.id = c.transporter_id WHERE c.requirement_id = ? AND c.transporter_id = ? LIMIT 1',
    [r.id, transporterId]
  );
  if (!t) throw new AppError('This transporter has not been contacted for this requirement.', 400);
  const result = await handleIncoming({
    from: t.whatsapp,
    text,
    waId: `test-in-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    requirementId: r.id, // typed on this requirement's screen, so it answers this requirement
  });
  if (!result.contactId && !result.handled) throw new AppError('The reply was stored, but there is nothing open for it to answer.', 409);
  return getAgentView(r.id);
}
