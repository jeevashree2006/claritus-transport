/**
 * The AI agent. It works next to the Requirements module and uses its stage functions, so
 * every stage table and the history stay exactly as the manual flow fills them.
 *
 *  new requirement (Enquiry stage) -> pick transporters from past trips -> WhatsApp enquiry
 *  replies -> read the rate (Claude, or rules) -> shown ranked, lowest first, on the Quotations step
 *  no reply -> reminder after AGENT_REMINDER_AFTER_MINUTES (at most AGENT_MAX_REMINDERS)
 *  admin approves a rate (manually) -> agent asks that transporter for vehicle + driver details
 *  details arrive -> shown on the Booking step, ready to book
 */
import { pool } from '../../config/db.js';
import { AppError } from '../../utils/AppError.js';
import * as requirements from '../requirements/requirements.service.js';
import { STAGE, STAGES } from '../requirements/requirements.stages.js';
import { agentConfig, isLlmEnabled, isWhatsAppTestMode, llmLabel, llmShortLabel } from './agent.config.js';
import { answerQuestion, readDeliveryDocument, readQuote, readTripDetails } from './agent.reader.js';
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
const day = (d) =>
  new Date(`${sqlDate(d)}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

/* ------------------------------------------------------------------ helpers */

async function loadRequirement(db, ref) {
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
    [byNo ? String(ref).toUpperCase() : Number(ref)]
  );
  if (!rows[0]) throw new AppError('Requirement not found.', 404);
  return rows[0];
}

const routeOf = (r) => `${r.fromName} to ${r.toName}`;

function readerContext(r) {
  return {
    requirementNo: r.requirement_no,
    route: `${routeOf(r)}${r.distance_km ? ` (${r.distance_km} km)` : ''}`,
    material: r.material,
    quantity: tonnes(r.quantity_tonnes),
    vehicle: r.vehicleName,
    loadingDate: sqlDate(r.loading_date),
    today: sqlDate(new Date()),
  };
}

async function addHistory(db, r, stage, action, message) {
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

/* ------------------------------------------------------------------ message texts */

const TEXTS = {
  enquiry: (r, name) => ({
    body:
      `Hello ${name}, new transport enquiry ${r.requirement_no} from Claritas:\n` +
      `Route: ${routeOf(r)}${r.distance_km ? ` (${r.distance_km} km)` : ''}\n` +
      `Material: ${r.material}, ${tonnes(r.quantity_tonnes)}\n` +
      `Vehicle: ${r.vehicleName}\n` +
      `Loading date: ${day(r.loading_date)}\n` +
      'Please reply with your rate (including all charges) and whether a vehicle is available.',
    params: [
      r.requirement_no,
      routeOf(r),
      r.distance_km ? `${r.distance_km} km` : 'distance to be confirmed',
      r.material,
      tonnes(r.quantity_tonnes),
      r.vehicleName,
      day(r.loading_date),
    ],
  }),
  reminder: (r) => ({
    body:
      `Reminder: we haven't received your rate for enquiry ${r.requirement_no} ` +
      `(${routeOf(r)}, ${r.vehicleName}, loading ${day(r.loading_date)}). Please reply with your rate and vehicle availability.`,
    params: [r.requirement_no, routeOf(r), day(r.loading_date)],
  }),
  quoteReceived: (r, amount) => ({
    body: `Thank you, we received your rate of ${money(amount)} for ${r.requirement_no}. We'll confirm shortly.`,
  }),
  confirmAmount: (r, amount) => ({
    body:
      `Thank you. For ${r.requirement_no} (${routeOf(r)}) we received "${amount}". ` +
      `Did you mean ${money(amount * 1000)}? Please reply with your full rate in rupees, including all charges.`,
  }),
  trip_request: (r, rate, again = false) => ({
    body:
      `${again ? 'Reminder: ' : 'Good news! '}Your rate of ${money(rate)} for ${r.requirement_no} (${routeOf(r)}) is approved. ` +
      `Please send the vehicle number, driver name, driver mobile number and reporting time for loading on ${day(r.loading_date)}.`,
    params: [r.requirement_no, routeOf(r), money(rate), day(r.loading_date)],
  }),
  missing: (r, missing) => ({
    body: `Thank you. For ${r.requirement_no}, please also send the ${missing.join(' and ')}.`,
  }),
  podRequest: (r, again = false) => ({
    body:
      `${again ? 'Reminder: ' : ''}For ${r.requirement_no} (${routeOf(r)}), please send a clear photo or PDF of the signed and ` +
      'stamped received copy (POD) here, showing the POD number, vehicle number, quantity, date, receiver signature and stamp.',
    params: [r.requirement_no, routeOf(r)],
  }),
  podReceived: (r) => ({
    body: `Thank you, we received the POD for ${r.requirement_no}. We will check it and confirm.`,
  }),
  podRejected: (r, note) => ({
    body:
      `The POD sent for ${r.requirement_no} (${routeOf(r)}) could not be accepted${note ? `: ${note}` : ''}. ` +
      'Please send a clear photo of the correct signed and stamped received copy.',
    params: [r.requirement_no, routeOf(r)],
  }),
  podVerified: (r) => ({
    body: `The POD for ${r.requirement_no} (${routeOf(r)}) is verified. The payment will be processed after the final approval. Thank you.`,
  }),
  podWrongType: (r) => ({
    body: `For ${r.requirement_no}, please send the POD as a photo (JPG/PNG) or a PDF.`,
  }),
  podTooLarge: (r) => ({
    body: `For ${r.requirement_no}, the file is larger than 8 MB. Please send a smaller photo of the POD.`,
  }),
  bookingConfirmed: (r, c) => ({
    body:
      `Booking confirmed for ${r.requirement_no} (${routeOf(r)}): vehicle ${c.vehicle_no}, driver ${c.driver_name} (${c.driver_mobile}). ` +
      `Please report for loading on ${day(r.loading_date)}. Thank you.`,
  }),
};

async function queueMessage(db, { contactId, requirementId, transporterId, kind, phone, text }) {
  await db.query(
    `INSERT INTO agent_messages
       (contact_id, requirement_id, transporter_id, direction, kind, phone, body, template_params, status, next_attempt_at)
     VALUES (?, ?, ?, 'out', ?, ?, ?, ?, 'queued', NOW())`,
    [contactId, requirementId, transporterId, kind, phone, text.body, text.params ? JSON.stringify(text.params) : null]
  );
  kickWorker();
}

/* ------------------------------------------------------------------ 1. enquiry */

const busy = new Set(); // requirement ids being started, so two triggers never double-send

/**
 * Picks transporters and sends the enquiry for a requirement at the Enquiry stage.
 * `userId` is who started it (manual button) - otherwise the requirement's creator is recorded.
 */
export async function startEnquiry(ref, { userId = null } = {}) {
  const r = await loadRequirement(pool, ref);
  if (busy.has(r.id)) return;
  busy.add(r.id);
  try {
    if (r.status !== 'open' || r.current_stage !== STAGE.ENQUIRY) {
      await setRun(pool, r.id, 'manual', { note: 'Enquiry was already handled by hand' });
      return;
    }

    const { picks, basis, summary: why } = await selectTransporters(pool, r);
    if (!picks.length) {
      const note = 'No active transporter with a WhatsApp number. Add one on the Transporters page, then start the agent again.';
      await setRun(pool, r.id, 'no_transporter', { basis, note });
      await addHistory(pool, r, STAGE.ENQUIRY, 'agent_no_transporter', note);
      return;
    }

    // The Requirements module records the enquiry and moves the requirement to Quotations.
    await requirements.sendEnquiry(r.requirement_no, { transporterIds: picks.map((p) => p.id) }, userId || r.created_by);

    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      for (const [i, p] of picks.entries()) {
        const [res] = await conn.query(
          `INSERT INTO agent_contacts (requirement_id, transporter_id, purpose, pick_order, reason, last_asked_at)
           VALUES (?, ?, 'quote', ?, ?, NOW())`,
          [r.id, p.id, i + 1, p.reason]
        );
        await queueMessage(conn, {
          contactId: res.insertId,
          requirementId: r.id,
          transporterId: p.id,
          kind: 'enquiry',
          phone: p.whatsapp,
          text: TEXTS.enquiry(r, p.name),
        });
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
    if (!(error instanceof AppError) || error.statusCode >= 500) console.error(`[agent] Enquiry for ${r.requirement_no} failed:`, error);
    await setRun(pool, r.id, 'failed', { note: String(error.message).slice(0, 300) }).catch(() => {});
    throw error;
  } finally {
    busy.delete(r.id);
  }
}

/* ------------------------------------------------------------------ 2. sending (queue + retries) */

async function hasOpenWindow(transporterId) {
  if (!transporterId) return false;
  const [rows] = await pool.query(
    `SELECT 1 FROM agent_messages WHERE transporter_id = ? AND direction = 'in'
        AND created_at >= NOW() - INTERVAL 23 HOUR LIMIT 1`,
    [transporterId]
  );
  return rows.length > 0;
}

async function sendQueued() {
  const [due] = await pool.query(
    `SELECT id, transporter_id, kind, phone, body, template_params, attempts FROM agent_messages
      WHERE direction = 'out' AND status = 'queued' AND next_attempt_at <= NOW()
      ORDER BY id LIMIT 25`
  );
  for (const m of due) {
    const [claim] = await pool.query("UPDATE agent_messages SET status = 'sending' WHERE id = ? AND status = 'queued'", [m.id]);
    if (!claim.affectedRows) continue;
    const attempts = m.attempts + 1;
    try {
      const params = typeof m.template_params === 'string' ? JSON.parse(m.template_params) : m.template_params;
      const sent = await sendMessage({
        to: m.phone,
        body: m.body,
        kind: m.kind,
        templateParams: params,
        withinWindow: await hasOpenWindow(m.transporter_id),
      });
      await pool.query(
        `UPDATE agent_messages SET status = 'sent', attempts = ?, wa_message_id = ?, test_mode = ?, status_at = NOW(),
                last_error = ?, next_attempt_at = NULL WHERE id = ?`,
        [attempts, sent.id, sent.testMode ? 1 : 0, sent.unconfirmed ? UNCONFIRMED_NOTE : null, m.id]
      );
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
      console.warn(`[agent] Message ${m.id} ${giveUp ? 'failed' : 'will be retried'}: ${error.message}`);
    }
  }
}

/** Delivery receipts from the WhatsApp webhook: sent -> delivered -> read (never backwards). */
const RANK = { queued: 0, sending: 1, sent: 2, delivered: 3, read: 4 };
export async function applyStatusUpdate({ id, status, error }) {
  const [rows] = await pool.query("SELECT id, status FROM agent_messages WHERE wa_message_id = ? AND direction = 'out'", [id]);
  const m = rows[0];
  if (!m) return;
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
      ORDER BY c.last_asked_at DESC, (c.purpose = 'trip_details') DESC, c.id DESC`,
    [transporterId]
  );
  if (requirementId) return open.find((c) => c.requirement_id === requirementId) || null;
  if (open.length <= 1) return open[0] || null;

  const mentioned = String(body).match(/\bREQ[\s-]?0*(\d+)\b/i);
  if (mentioned) {
    const hit = open.find((c) => Number(String(c.requirement_no).replace(/\D/g, '')) === Number(mentioned[1]));
    if (hit) return hit;
  }
  return open[0];
}

/**
 * One incoming WhatsApp message. Stores it, finds which enquiry it answers and updates
 * the quote or trip details. Returns { stored, contactId }.
 */
export async function handleIncoming({ from, text, waId = null, contextWaId = null, requirementId = null }) {
  const body = String(text || '').trim();
  const [transporters] = await pool.query(
    "SELECT id, name, whatsapp FROM transporters WHERE RIGHT(REGEXP_REPLACE(whatsapp, '[^0-9]', ''), 10) = ? ORDER BY is_active DESC LIMIT 1",
    [last10(from)]
  );
  const t = transporters[0] || null;
  const contact = t ? await findContact(t.id, { contextWaId, requirementId, body }) : null;

  const [ins] = await pool.query(
    `INSERT IGNORE INTO agent_messages (contact_id, requirement_id, transporter_id, direction, kind, phone, body, status, wa_message_id, status_at)
     VALUES (?, ?, ?, 'in', 'reply', ?, ?, 'received', ?, NOW())`,
    [contact?.id || null, contact?.requirement_id || null, t?.id || null, String(from), body || '(no text)', waId]
  );
  if (!ins.affectedRows) return { stored: false, contactId: null }; // duplicate delivery from Meta
  if (!contact || !body) {
    if (t && body) await replyToQuestion(t, null, body);
    return { stored: true, contactId: null };
  }

  await withLock(contact.id, () => (contact.purpose === 'quote' ? onQuoteReply(contact.id) : onTripDetailsReply(contact.id)));
  await replyToQuestion(t, contact, body);
  return { stored: true, contactId: contact.id };
}

/* ------------------------------------------------------------------ questions from transporters */

// Only an amount ("50000", "₹23,500/-", "60k", "1.2 lakh"): a rate, never a question - no LLM call needed.
const ONLY_AMOUNT_RE = /^\s*(?:₹|rs\.?|inr)?\s*[\d.,]+\s*(?:k|thousand|lakh|lakhs|lac|l)?\s*\/?-?\s*$/i;

/** What the agent knows about this transporter's enquiry, as plain lines for the question reader. */
async function questionFacts(t, contact) {
  const { manager } = agentConfig;
  const lines = [`Transporter: ${t.name}`, `Manager for anything else: ${manager.name}, ${manager.mobile}`, `Today: ${day(new Date())}`];
  if (!contact) return [...lines, 'This transporter has no open enquiry with us right now.'].join('\n');

  const [[c]] = await pool.query('SELECT * FROM agent_contacts WHERE id = ?', [contact.id]);
  const r = await loadRequirement(pool, c.requirement_id);
  const [[extra]] = await pool.query('SELECT delivery_date FROM requirements WHERE id = ?', [r.id]);
  const stage = STAGES.find((s) => s.no === r.current_stage);
  lines.push(
    `Enquiry: ${r.requirement_no}`,
    `Route: ${routeOf(r)}${r.distance_km ? `, about ${r.distance_km} km` : ''}`,
    `Material: ${r.material}, ${tonnes(r.quantity_tonnes)}`,
    `Vehicle needed: ${r.vehicleName}`,
    `Loading date: ${day(r.loading_date)}`,
    `Delivery date: ${extra?.delivery_date ? day(extra.delivery_date) : 'not fixed yet'}`,
    `Current step: ${r.status === 'open' ? stage?.label || 'closed' : 'closed'}`
  );
  if (c.purpose === 'quote') {
    lines.push(
      c.quote_amount
        ? `Their quote: ${money(c.quote_amount)} (received; not approved yet - the company decides)`
        : 'Their quote: not received yet'
    );
  } else {
    lines.push(
      'Their rate is approved and the trip is booked with them.',
      `Vehicle details received: ${[c.vehicle_no, c.driver_name, c.driver_mobile].every(Boolean) ? `yes (${c.vehicle_no}, driver ${c.driver_name})` : 'not complete yet - we need vehicle number, driver name and driver mobile'}`
    );
  }
  return lines.join('\n');
}

/**
 * After a transporter's message is handled as usual: if it asks something, answer it when the
 * enquiry's details hold the answer; otherwise tell them to contact the manager.
 */
async function replyToQuestion(t, contact, body) {
  if (ONLY_AMOUNT_RE.test(body)) return;
  try {
    const facts = await questionFacts(t, contact);
    const q = await answerQuestion(body, facts);
    if (!q.isQuestion) return;

    const { manager } = agentConfig;
    const reqNo = contact ? (await loadRequirement(pool, contact.requirement_id)).requirement_no : null;
    const text = q.canAnswer
      ? q.answer
      : `Thank you for your message${reqNo ? ` about ${reqNo}` : ''}. For this, please contact ${manager.name} at ${manager.mobile}.`;
    await queueMessage(pool, {
      contactId: contact?.id || null,
      requirementId: contact?.requirement_id || null,
      transporterId: t.id,
      kind: q.canAnswer ? 'answer' : 'to_manager',
      phone: t.whatsapp,
      text: { body: text },
    });
    if (contact) {
      const r = await loadRequirement(pool, contact.requirement_id);
      const asked = body.length > 120 ? `${body.slice(0, 117)}...` : body;
      await addHistory(
        pool,
        r,
        r.current_stage,
        q.canAnswer ? 'agent_answered' : 'agent_to_manager',
        q.canAnswer ? `${t.name} asked "${asked}"; answered on WhatsApp` : `${t.name} asked "${asked}"; referred to the manager (${manager.mobile})`
      );
    }
  } catch (error) {
    console.error(`[agent] Could not reply to a question from ${t.name}:`, error.message);
  }
}

async function contactWithMessages(contactId) {
  const [[c]] = await pool.query('SELECT * FROM agent_contacts WHERE id = ?', [contactId]);
  const [msgs] = await pool.query(
    "SELECT body FROM agent_messages WHERE contact_id = ? AND direction = 'in' ORDER BY id",
    [contactId]
  );
  return { c, text: msgs.map((m) => m.body).join('\n') };
}

async function onQuoteReply(contactId) {
  const { c, text } = await contactWithMessages(contactId);
  const r = await loadRequirement(pool, c.requirement_id);
  const read = await readQuote(text, readerContext(r));
  const amount = read.amount > 0 ? read.amount : null;
  const status = amount ? 'replied' : read.intent === 'decline' ? 'declined' : 'replied';
  await pool.query(
    `UPDATE agent_contacts SET status = ?, replied_at = COALESCE(replied_at, NOW()), reply_text = ?, reply_summary = ?,
            quote_amount = COALESCE(?, quote_amount), vehicle_available = ? WHERE id = ?`,
    [status, text, read.summary, amount, read.vehicleAvailable === null ? null : Number(read.vehicleAvailable), c.id]
  );
  if (amount && Number(c.quote_amount) !== amount) {
    const [[t]] = await pool.query('SELECT name, whatsapp FROM transporters WHERE id = ?', [c.transporter_id]);
    const base = { contactId: c.id, requirementId: r.id, transporterId: c.transporter_id, phone: t.whatsapp };
    if (amount < agentConfig.minQuoteAmount) {
      // "56" for a full trip is almost certainly ₹56,000: don't rank it, ask them to confirm.
      await addHistory(pool, r, STAGE.QUOTATIONS, 'agent_quote_unclear', `${t.name} wrote "${amount}" on WhatsApp; amount unclear, asked them to confirm`);
      await pool.query('UPDATE agent_contacts SET last_asked_at = NOW() WHERE id = ?', [c.id]);
      await queueMessage(pool, { ...base, kind: 'follow_up', text: TEXTS.confirmAmount(r, amount) });
    } else {
      await addHistory(pool, r, STAGE.QUOTATIONS, 'agent_quote', `${t.name} quoted ${money(amount)} on WhatsApp`);
      await queueMessage(pool, { ...base, kind: 'ack', text: TEXTS.quoteReceived(r, amount) });
    }
  }
}

const FIELD_LABELS = { vehicle_no: 'vehicle number', driver_name: 'driver name', driver_mobile: 'driver mobile number' };

async function onTripDetailsReply(contactId) {
  const { c, text } = await contactWithMessages(contactId);
  const r = await loadRequirement(pool, c.requirement_id);
  const read = await readTripDetails(text, readerContext(r));
  const merged = {
    vehicle_no: read.vehicleNo || c.vehicle_no,
    driver_name: read.driverName || c.driver_name,
    driver_mobile: read.driverMobile || c.driver_mobile,
    reporting_at: read.reportingAt ? `${read.reportingAt}:00` : c.reporting_at,
  };
  const missing = Object.keys(FIELD_LABELS).filter((k) => !merged[k]);
  const wasComplete = c.status === 'replied';
  await pool.query(
    `UPDATE agent_contacts SET status = ?, replied_at = COALESCE(replied_at, NOW()), reply_text = ?, reply_summary = ?,
            vehicle_no = ?, driver_name = ?, driver_mobile = ?, reporting_at = ? WHERE id = ?`,
    [missing.length ? 'waiting' : 'replied', text, read.summary, merged.vehicle_no, merged.driver_name, merged.driver_mobile, merged.reporting_at, c.id]
  );

  const [[t]] = await pool.query('SELECT name, whatsapp FROM transporters WHERE id = ?', [c.transporter_id]);
  const base = { contactId: c.id, requirementId: r.id, transporterId: c.transporter_id, phone: t.whatsapp };
  if (missing.length) {
    await pool.query('UPDATE agent_contacts SET last_asked_at = NOW() WHERE id = ?', [c.id]);
    await queueMessage(pool, { ...base, kind: 'follow_up', text: TEXTS.missing(r, missing.map((k) => FIELD_LABELS[k])) });
  } else if (!wasComplete) {
    await addHistory(
      pool,
      r,
      STAGE.BOOKING,
      'agent_trip_details',
      `${t.name} sent vehicle ${merged.vehicle_no}, driver ${merged.driver_name} (${merged.driver_mobile}) on WhatsApp`
    );
    kickWorker(); // autoBookVehicles books it and confirms on WhatsApp
  }
}

/**
 * Books the vehicle through the Requirements module (same as "Book vehicle") once the approved
 * transporter has sent the vehicle number, driver name and driver mobile on WhatsApp. The booking is
 * stored in requirement_bookings and the requirement moves to Trip follow-up.
 */
async function autoBookVehicles() {
  const [ready] = await pool.query(
    `SELECT c.*, t.whatsapp FROM agent_contacts c
       JOIN requirements r ON r.id = c.requirement_id
       JOIN transporters t ON t.id = c.transporter_id
      WHERE c.purpose = 'trip_details' AND c.status = 'replied' AND r.status = 'open' AND r.current_stage = ${STAGE.BOOKING}
        AND c.vehicle_no IS NOT NULL AND c.driver_name IS NOT NULL AND c.driver_mobile IS NOT NULL
      LIMIT 20`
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
          expectedReportingAt: at
            ? `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}:${pad(at.getMinutes())}:00`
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
    await queueMessage(pool, {
      contactId: c.id,
      requirementId: r.id,
      transporterId: c.transporter_id,
      kind: 'ack',
      phone: c.whatsapp,
      text: TEXTS.bookingConfirmed(r, c),
    });
  }
}

/** Reads a conversation's replies again (e.g. after a misfiled message was moved to it). */
export async function rereadConversation(contactId) {
  const [[c]] = await pool.query('SELECT id, purpose FROM agent_contacts WHERE id = ?', [contactId]);
  if (!c) throw new AppError('Conversation not found.', 404);
  await withLock(c.id, () => (c.purpose === 'quote' ? onQuoteReply(c.id) : onTripDetailsReply(c.id)));
}

/* ------------------------------------------------------------------ 4. reminders */

async function remind(contact, r) {
  const [[t]] = await pool.query('SELECT name, whatsapp FROM transporters WHERE id = ?', [contact.transporter_id]);
  let text;
  if (contact.purpose === 'quote') text = TEXTS.reminder(r);
  else {
    const [[a]] = await pool.query('SELECT approved_rate FROM requirement_rate_approvals WHERE requirement_id = ?', [r.id]);
    text = TEXTS.trip_request(r, a?.approved_rate || 0, true);
  }
  await pool.query('UPDATE agent_contacts SET reminders_sent = reminders_sent + 1, last_asked_at = NOW() WHERE id = ?', [contact.id]);
  await queueMessage(pool, {
    contactId: contact.id,
    requirementId: r.id,
    transporterId: contact.transporter_id,
    kind: contact.purpose === 'quote' ? 'reminder' : 'trip_request',
    phone: t.whatsapp,
    text,
  });
  return t.name;
}

/** Automatic reminders for conversations with no reply. */
async function sendDueReminders() {
  const [due] = await pool.query(
    `SELECT c.* FROM agent_contacts c JOIN requirements r ON r.id = c.requirement_id
      WHERE c.status = 'waiting' AND r.status = 'open' AND c.reminders_sent < ?
        AND ((c.purpose = 'quote' AND c.replied_at IS NULL AND r.current_stage = ${STAGE.QUOTATIONS}
              AND c.last_asked_at <= NOW() - INTERVAL ? MINUTE)
          OR (c.purpose = 'trip_details' AND r.current_stage = ${STAGE.BOOKING}
              AND c.last_asked_at <= NOW() - INTERVAL ? MINUTE))
      LIMIT 50`,
    [agentConfig.maxReminders, agentConfig.reminderAfterMinutes, agentConfig.tripReminderAfterMinutes]
  );
  for (const c of due) {
    const r = await loadRequirement(pool, c.requirement_id);
    const name = await remind(c, r);
    await addHistory(pool, r, r.current_stage, 'agent_reminder', `No reply from ${name}; reminder ${c.reminders_sent + 1} sent on WhatsApp`);
  }
}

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
  const names = [];
  for (const c of waiting) names.push(await remind(c, r));
  await addHistory(pool, r, r.current_stage, 'agent_reminder', `Reminder sent on WhatsApp to ${names.join(', ')}`);
  return getAgentView(r.id);
}

/* ------------------------------------------------------------------ 4b. saving the quotations */

const isClearQuote = (c) => c.quote_amount !== null && Number(c.quote_amount) >= agentConfig.minQuoteAmount;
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
      LIMIT 20`,
    [agentConfig.quoteWindowMinutes]
  );
  for (const row of due) {
    const [contacts] = await pool.query(
      `SELECT c.transporter_id, c.status, c.quote_amount, t.name FROM agent_contacts c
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

/** For every newly approved rate, ask the transporter for the vehicle and driver details. */
async function requestTripDetails() {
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
    await queueMessage(pool, {
      contactId: res.insertId,
      requirementId: r.id,
      transporterId: row.transporter_id,
      kind: 'trip_request',
      phone: row.whatsapp,
      text: TEXTS.trip_request(r, row.approved_rate),
    });
    await addHistory(pool, r, STAGE.BOOKING, 'agent_trip_request', `Asked ${row.name} on WhatsApp for the vehicle and driver details`);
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
export async function handleIncomingMedia({ from, waId, mediaId = null, mime, fileName, caption = '', buffer = null, requirementId = null }) {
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

  const base = { contactId: null, requirementId: r.id, transporterId: t.id, phone: t.whatsapp };
  const type = String(mime || '').split(';')[0].trim().toLowerCase();
  if (!DOCUMENT_TYPES[type]) {
    await queueMessage(pool, { ...base, kind: 'follow_up', text: TEXTS.podWrongType(r) });
    return { stored: false, requirementId: r.id };
  }
  const file = buffer ? { buffer } : await downloadMedia(mediaId);
  if (file.buffer.length > MAX_DOCUMENT_BYTES) {
    await queueMessage(pool, { ...base, kind: 'follow_up', text: TEXTS.podTooLarge(r) });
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
  await queueMessage(pool, { ...base, kind: 'ack', text: TEXTS.podReceived(r) });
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
      LIMIT 20`
  );
  for (const row of rows) {
    const [[asked]] = await pool.query(
      `SELECT COUNT(*) AS n, MAX(created_at) AS lastAt, (MAX(created_at) <= NOW() - INTERVAL ? MINUTE) AS due
         FROM agent_messages WHERE requirement_id = ? AND direction = 'out' AND kind = 'pod_request'
          AND (? IS NULL OR created_at >= ?)`,
      [agentConfig.tripReminderAfterMinutes, row.id, row.lastRejected, row.lastRejected]
    );
    const n = Number(asked.n);
    if (n > 0 && (!Number(asked.due) || n > agentConfig.maxReminders)) continue;
    const r = await loadRequirement(pool, row.id);
    await queueMessage(pool, {
      contactId: null,
      requirementId: r.id,
      transporterId: row.transporter_id,
      kind: 'pod_request',
      phone: row.whatsapp,
      text: TEXTS.podRequest(r, n > 0),
    });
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
      console.warn(`[agent] Document ${d.id} check failed: ${error.message}`);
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
    const base = { contactId: null, requirementId: r.id, transporterId: t.id, phone: t.whatsapp };
    if (status === 'rejected') {
      await queueMessage(pool, { ...base, kind: 'pod_request', text: TEXTS.podRejected(r, note) });
      await addHistory(pool, r, STAGE.DELIVERY, 'agent_pod_request', `Asked ${t.name} on WhatsApp for a correct POD`);
    } else if (d.review_status !== 'verified') {
      await queueMessage(pool, { ...base, kind: 'ack', text: TEXTS.podVerified(r) });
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

  const approvedRate = Number(x.approved_rate);
  const deduction = Number(x.damage);
  const bankReady = x.bank_status === 'approved' && Boolean(x.account_number && x.ifsc && x.account_holder);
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
      settlement: { approvedRate, deduction, payable: Math.max(approvedRate - deduction, 0) },
      problems,
      approval: saved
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
      .catch((error) => console.error(`[agent] checkDocuments failed: ${error.message}`))
      .finally(() => {
        checkingDocuments = false;
      });
  }
  if (running) {
    again = true;
    return;
  }
  running = true;
  try {
    do {
      again = false;
      for (const step of [
        startNewRequirements,
        autoSaveQuotations,
        requestTripDetails,
        autoBookVehicles,
        requestPods,
        sendDueReminders,
        sendQueued,
      ]) {
        try {
          await step();
        } catch (error) {
          console.error(`[agent] ${step.name} failed: ${error.message}`);
        }
      }
    } while (again);
  } finally {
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
  console.log(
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
                 AND kind IN ('enquiry','reminder','trip_request') GROUP BY contact_id) x ON x.id = m.id`,
      [r.id]
    ),
    pool.query(
      `SELECT m.id, m.direction, m.kind, m.body, m.status, m.last_error, m.created_at AS at, t.name AS transporter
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
      amount: c.quote_amount === null ? null : Number(c.quote_amount),
      vehicleAvailable: c.vehicle_available === null ? null : Boolean(c.vehicle_available),
      state:
        c.quote_amount !== null
          ? Number(c.quote_amount) < agentConfig.minQuoteAmount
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
  const local = (d) => (d ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}` : '');
  const tripDetails = tc
    ? {
        transporterId: tc.transporter_id,
        name: tc.name,
        complete: tc.status === 'replied',
        vehicleNo: tc.vehicle_no || '',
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
      .filter((m) => m.direction === 'out' && m.kind === 'pod_request')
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
    log: log.map(({ last_error: lastError, ...m }) => ({
      ...m,
      statusLabel: m.direction === 'in' ? 'Received' : labelFor({ status: m.status, last_error: lastError }),
    })),
  };
}

/** "Start AI agent" button for requirements the agent didn't handle automatically. */
export async function startManually(ref, userId) {
  const r = await loadRequirement(pool, ref);
  if (r.status !== 'open' || r.current_stage !== STAGE.ENQUIRY) {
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
  if (!result.contactId) throw new AppError('The reply was stored, but there is no open enquiry for it to answer.', 409);
  return getAgentView(r.id);
}
