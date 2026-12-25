/**
 * The WhatsApp conversation with a transporter: language first, then one short question at a time
 * with buttons under it (agent.messages.js). Typing still works everywhere: free text is read by the
 * LLM or the built-in rules (agent.reader.js), and questions are answered from the trip details or
 * passed to the manager whose number is set in Settings > WhatsApp chat (agent.answer.js).
 *
 * Conversation steps (agent_contacts.step)
 *   quote:         language -> enquiry -> rate | rate_typing | confirm_amount | confirm_high | confirm_ton -> done
 *   trip_details:  vehicle -> driver | driver_name -> driver_phone -> time | time_typing -> confirm -> done
 *
 * Stage changes still go through the Requirements module's functions (via agent.service.js), so the
 * stage tables and history stay exactly as the manual flow fills them.
 */
import { pool } from '../../config/db.js';
import { STAGE } from '../requirements/requirements.stages.js';
import { getSetting } from '../settings/settings.service.js';
import { agentConfig, isWhatsAppTestMode } from './agent.config.js';
import {
  answerQuestion,
  looksLikeQuestion,
  requestedLang,
  tripFacts,
  understandRequest,
  wantsCall,
  wantsResend,
} from './agent.answer.js';
import { DEFAULT_LANG, LANGS, LANG_NAME, choicesOf, greetName, isoDate, money, plain, say } from './agent.messages.js';
import { isBackOut, normaliseMobile, readQuote, readTripDetails, ruleQuote } from './agent.reader.js';
import * as svc from './agent.service.js';

const json = (v) => (typeof v === 'string' ? JSON.parse(v) : v);
const pad2 = (n) => String(n).padStart(2, '0');

/* ------------------------------------------------------------------ small helpers */

async function transporterRow(id, db = pool) {
  const [[t]] = await db.query('SELECT id, name, contact_person, mobile, whatsapp FROM transporters WHERE id = ?', [id]);
  return t || null;
}

async function contactRow(id) {
  const [[c]] = await pool.query('SELECT * FROM agent_contacts WHERE id = ?', [id]);
  return c || null;
}

const setStep = (contactId, step) => pool.query('UPDATE agent_contacts SET step = ?, last_asked_at = NOW() WHERE id = ?', [step, contactId]);

/** 'lang_te' -> 'te' for a language button; null for any other id. */
const tapLang = (id) => (/^lang_[a-z]{2}$/.test(String(id || '')) && LANGS.includes(String(id).slice(5)) ? String(id).slice(5) : null);

/** The language a transporter chose; DEFAULT_LANG when they never did. */
export async function langOf(transporterId, db = pool) {
  const [[p]] = await db.query('SELECT language FROM agent_transporter_prefs WHERE transporter_id = ?', [transporterId]);
  return p?.language || DEFAULT_LANG;
}

export async function setLang(transporterId, lang) {
  await pool.query(
    `INSERT INTO agent_transporter_prefs (transporter_id, language, chosen_at) VALUES (?, ?, NOW())
     ON DUPLICATE KEY UPDATE language = VALUES(language), chosen_at = NOW()`,
    [transporterId, lang]
  );
}

const HISTORY_LIMIT = 30; // at most this many of the latest messages are sent to the LLM

/** What the transporter typed in this conversation (button taps left out): the latest HISTORY_LIMIT, oldest first. */
async function freeText(contactId) {
  const [rows] = await pool.query(
    `SELECT body FROM agent_messages WHERE contact_id = ? AND direction = 'in' AND kind = 'reply' ORDER BY id DESC LIMIT ${HISTORY_LIMIT}`,
    [contactId]
  );
  return rows
    .reverse()
    .map((m) => m.body)
    .join('\n');
}

/** Queues one message from agent.messages.js. `lang: null` = bilingual (the language question). */
async function send(db, { c = null, r, t, key, lang, args = [], kind = 'follow_up' }) {
  await svc.queueMessage(db, {
    contactId: c?.id ?? null,
    requirementId: r.id,
    transporterId: t.id,
    kind,
    phone: t.whatsapp,
    text: say(key, lang || DEFAULT_LANG, ...args),
    lang,
  });
}

/** For agent.service.js: one message in the transporter's own language. */
export async function notify(db, { contactId = null, r, transporterId, key, kind = 'ack', args = [] }) {
  const t = await transporterRow(transporterId, db);
  if (!t?.whatsapp) return;
  await send(db, { c: contactId ? { id: contactId } : null, r, t, key, lang: await langOf(t.id, db), args, kind });
}

const SETTINGS_DEFAULT_NAME = 'Transport manager'; // default of whatsapp.managerName
const ENV_DUMMY_MOBILE = '9000000000'; // placeholder in .env.example (+91 90000 00000): never sent to anyone

/**
 * Who transporters are told to call. One contact, in this order:
 *  1. Settings > WhatsApp chat (name and phone the admin set)
 *  2. AGENT_MANAGER_NAME / AGENT_MANAGER_MOBILE in server/.env, when Settings has no phone or no name
 *  3. no phone: transporters are told "our team will call you"
 */
export async function managerContact() {
  const [setName, setPhone] = await Promise.all([getSetting('whatsapp.managerName'), getSetting('whatsapp.managerPhone')]);
  const envName = String(process.env.AGENT_MANAGER_NAME || '').trim();
  const envPhone = String(process.env.AGENT_MANAGER_MOBILE || '').trim();
  const envPhoneReal = envPhone && envPhone.replace(/\D/g, '').slice(-10) !== ENV_DUMMY_MOBILE ? envPhone : '';

  const phone = String(setPhone || '').trim() || envPhoneReal;
  const nameSet = String(setName || '').trim();
  const name = (nameSet && nameSet !== SETTINGS_DEFAULT_NAME ? nameSet : envName || nameSet) || SETTINGS_DEFAULT_NAME;

  const digits = phone.replace(/[^\d+]/g, '');
  const ten = digits.replace(/\D/g, '').slice(-10);
  const shown = !digits ? '' : ten.length === 10 ? `${digits.startsWith('+') ? '+91 ' : ''}${ten.slice(0, 5)} ${ten.slice(5)}` : phone;
  return { name, phone: shown };
}

/**
 * Which button an incoming message is: matched by the WhatsApp button id, or by its title (template
 * quick replies, typed answers, simulated taps) against the last messages we sent with buttons.
 * Button ids (avail_yes, confirm_ok, ...) are the same in every conversation, so when WhatsApp says which
 * message was replied to (`contextWaId`), that exact message decides the conversation; the last messages
 * are only searched when there is no context or it doesn't match. `titleFallback` also matches by title
 * when `buttonId` matches nothing (template quick-reply payloads).
 * Returns { id, title, messageId, contactId, requirementId } or null for free text.
 */
export async function findTap(transporterId, body, buttonId = null, { contextWaId = null, titleFallback = false } = {}) {
  const key = plain(body);
  const match = (rows) => {
    const passes = [buttonId ? 'id' : null, key && (!buttonId || titleFallback) ? 'title' : null].filter(Boolean);
    for (const pass of passes) {
      for (const m of rows) {
        for (const choice of choicesOf(json(m.interactive))) {
          if (pass === 'id' ? choice.id === buttonId : plain(choice.title) === key) {
            return { id: choice.id, title: choice.title, messageId: m.id, contactId: m.contact_id, requirementId: m.requirement_id };
          }
        }
      }
    }
    return null;
  };
  if (contextWaId) {
    const [ctx] = await pool.query(
      `SELECT id, contact_id, requirement_id, interactive FROM agent_messages
        WHERE wa_message_id = ? AND transporter_id = ? AND direction = 'out' AND interactive IS NOT NULL LIMIT 1`,
      [contextWaId, transporterId]
    );
    const hit = match(ctx);
    if (hit) return hit;
  }
  const [rows] = await pool.query(
    `SELECT id, contact_id, requirement_id, interactive FROM agent_messages
      WHERE transporter_id = ? AND direction = 'out' AND interactive IS NOT NULL ORDER BY id DESC LIMIT 8`,
    [transporterId]
  );
  return match(rows);
}

/* ------------------------------------------------------------------ rate suggestions */

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Past approved rates on this route (either direction), same vehicle type, last 12 months -> 4 suggestions. */
export async function rateStats(r) {
  const [rows] = await pool.query(
    `SELECT a.approved_rate FROM requirement_rate_approvals a
       JOIN requirements r2 ON r2.id = a.requirement_id
       JOIN requirements cur ON cur.id = ?
      WHERE r2.id <> cur.id AND r2.status <> 'cancelled' AND r2.vehicle_type_id = cur.vehicle_type_id
        AND a.approved_at >= NOW() - INTERVAL 12 MONTH
        AND ((r2.from_location_id = cur.from_location_id AND r2.to_location_id = cur.to_location_id)
          OR (r2.from_location_id = cur.to_location_id AND r2.to_location_id = cur.from_location_id))
      ORDER BY a.approved_at DESC LIMIT 10`,
    [r.id]
  );
  const rates = rows.map((x) => Number(x.approved_rate)).filter((n) => n > 0);
  if (!rates.length) return null;
  const round = (n) => Math.round(n / 1000) * 1000; // whole thousands read easiest on a phone
  const usual = round(median(rates));
  const suggestions = [...new Set([0.95, 1, 1.05, 1.1].map((f) => round(usual * f)))].filter((n) => n >= agentConfig.minQuoteAmount);
  return suggestions.length ? { min: Math.min(...rates), max: Math.max(...rates), usual, suggestions } : null;
}

/** Above this a typed rate is "too high" to save without asking: past rates x factor, else distance x per-km cap. */
export async function highQuoteLimit(r, stats) {
  const s = stats === undefined ? await rateStats(r) : stats;
  if (s) return Math.round(s.max * agentConfig.highQuoteFactor);
  return Number(r.distance_km) > 0 ? Math.round(Number(r.distance_km) * agentConfig.maxRatePerKm) : null;
}

/* ------------------------------------------------------------------ manager / questions */

async function callMe(base, question, what, { silent = false } = {}) {
  if (silent) return;
  const { r, t } = base;
  const m = await managerContact();
  await send(pool, { ...base, key: 'manager', args: [m.name, m.phone], kind: 'manager' });
  await svc.addHistory(
    pool,
    r,
    r.current_stage,
    'agent_question',
    `${t.name} ${what}${question ? `: "${String(question).slice(0, 160)}"` : ''}. ` +
      (m.phone ? `Sent ${m.name}'s number (${m.phone}) on WhatsApp.` : 'No phone number is set in Settings > WhatsApp chat, so they were told the team will call.')
  );
}

/** Answers from the trip facts when it can; otherwise sends the manager's number. */
async function answer(base, question, extra, { silent = false } = {}) {
  if (silent) return;
  const { r, t, lang } = base;
  const res = await answerQuestion(question, tripFacts(r, extra), lang);
  if (!res.canAnswer) return callMe(base, question, 'asked a question the agent could not answer');
  await send(pool, { ...base, key: 'answer', args: [res.answer], kind: 'answer' });
  await svc.addHistory(pool, r, r.current_stage, 'agent_question', `${t.name} asked: "${String(question).slice(0, 160)}". The AI answered: "${res.answer.slice(0, 200)}"`);
}

const TRUCK_NO_RE = /\b(?!rs)[A-Z]{2}[ \t-]?\d{1,2}[ \t-]?[A-Z]{1,3}[ \t-]?\d{4}\b/i;

// Short typed answers that mean the same as a button ("vandi irukku", "sari", "illa", "naane ottuven").
const TYPED_YES = /^(yes|ya|yeah|yup|ok|okay|k|sari|seri|correct|confirm|done|ready|available|aama|aamam|irukku|iruku|vandi\s+irukku|vandi\s+iruku|vandi\s+ready|avunu|avunandi|sare|undi|vundi|vahanam\s+undi|ஆமா|ஆமாம்|சரி|இருக்கு|வண்டி\s+இருக்கு|అవును|సరే|ఉంది|వాహనం\s+ఉంది)(?![\p{L}\p{M}\p{N}_])/iu;
const TYPED_NO = /^(no|nope|illa|illai|ila|vandi\s+illa|vandi\s+ila|not\s+available|nahi|ledu|kaadu|vahanam\s+ledu|இல்ல|இல்லை|வண்டி\s+இல்ல|లేదు|కాదు|వాహనం\s+లేదు)(?![\p{L}\p{M}\p{N}_])/iu;
const TYPED_CHANGE = /(?<![\p{L}\p{M}\p{N}_])(change|maathu|mathu|maathanum|mathanum|wrong|thappu|marchali|maarchali|మార్చ|తప్పు|மாத்த|தப்பு)(?![\p{L}\p{M}\p{N}_])/iu;
const TYPED_ME = /(?<![\p{L}\p{M}\p{N}_])(naane|nane|naan\s+(otturen|ottuven|varen)|i\s+am\s+driving|i'?m\s+driving|myself|nene|nenu\s+naduputha|నేనే|நானே)(?![\p{L}\p{M}\p{N}_])/iu;

/** A short typed answer to the button question that is waiting, as if they had tapped it; else null. */
function typedTap(c, body) {
  const s = String(body || '').trim();
  if (!s || s.split(/\s+/).length > 5 || /\d{2,}/.test(s)) return null;
  const step = c.step || (c.purpose === 'quote' ? 'enquiry' : 'vehicle');
  if (c.purpose === 'quote') {
    if (step === 'enquiry' || step === 'language') return TYPED_YES.test(s) ? 'avail_yes' : TYPED_NO.test(s) ? 'avail_no' : null;
    if (step === 'confirm_amount' && c.quote_amount) {
      if (TYPED_CHANGE.test(s) || TYPED_NO.test(s)) return 'amt_change';
      if (TYPED_YES.test(s)) return `amt_yes_${Math.round(Number(c.quote_amount) * 1000)}`;
    }
    if ((step === 'confirm_high' || step === 'confirm_ton') && c.quote_amount) {
      if (TYPED_CHANGE.test(s) || TYPED_NO.test(s)) return 'amt_change';
      if (TYPED_YES.test(s)) return `amt_yes_${Math.round(Number(c.quote_amount))}`;
    }
    return null;
  }
  if (step === 'driver') return TYPED_ME.test(s) ? 'driver_me' : null;
  if (step === 'confirm') return TYPED_CHANGE.test(s) || TYPED_NO.test(s) ? 'confirm_change' : TYPED_YES.test(s) ? 'confirm_ok' : null;
  return null;
}

/** The question the conversation is waiting on, sent again (e.g. after a language change or "send again"). */
async function resendStep({ c, r, t, lang }) {
  if (!c || r.status !== 'open') return;
  const base = { c, r, t, lang };
  if (c.purpose === 'quote') {
    if (r.current_stage !== STAGE.QUOTATIONS || c.step === 'done' || c.status === 'declined') return;
    if (c.step === 'rate' || c.step === 'rate_typing') return send(pool, { ...base, key: 'rateAsk', args: [r] });
    if (c.step === 'confirm_amount' && c.quote_amount) return send(pool, { ...base, key: 'confirmAmount', args: [r, Number(c.quote_amount)] });
    if (c.step === 'confirm_high' && c.quote_amount) return send(pool, { ...base, key: 'confirmHigh', args: [r, Number(c.quote_amount)] });
    if (c.step === 'confirm_ton' && c.quote_amount) return sendPerTon(base, Number(c.quote_amount));
    return send(pool, { ...base, key: 'enquiry', args: [r, greetName(t)], kind: 'enquiry' });
  }
  if (r.current_stage === STAGE.BOOKING && c.status !== 'replied') return askTripStep(c, r, t, lang);
}

/** Switches the chat to the language they asked for, says so, and asks the waiting question again in it. */
async function switchLanguage(base, lang, body) {
  const { r, t } = base;
  await setLang(t.id, lang);
  await svc.addHistory(
    pool,
    r,
    r.current_stage,
    'agent_language',
    `${t.name} asked to continue in ${LANG_NAME[lang]}${body ? ` ("${String(body).slice(0, 80)}")` : ''}`
  );
  await send(pool, { ...base, lang, key: 'langSwitched' });
  await resendStep({ ...base, lang });
}

/**
 * Typed requests that work at any step: another language, "call me", "send it again".
 * `useLlm` also asks the LLM what an unclear message wants. Returns true when it handled the message.
 */
async function handleRequest(base, body, { useLlm = false } = {}) {
  if (!body) return false;
  const lang = requestedLang(body);
  if (lang) {
    await switchLanguage(base, lang, body);
    return true;
  }
  if (wantsCall(body)) {
    await callMe(base, body, 'asked for a call');
    return true;
  }
  if (wantsResend(body)) {
    await resendStep(base);
    return true;
  }
  if (!useLlm) return false;
  const req = await understandRequest(body);
  if (req?.intent === 'change_language' && LANGS.includes(req.language)) {
    await switchLanguage(base, req.language, body);
    return true;
  }
  if (req?.intent === 'call_me') {
    await callMe(base, body, 'asked for a call');
    return true;
  }
  if (req?.intent === 'resend') {
    await resendStep(base);
    return true;
  }
  return false;
}

/** Didn't understand: ask the LLM what they want; otherwise show the step's buttons again, once (no loop of "sorry" messages). */
async function nudge(base, step, { silent = false } = {}, body = '') {
  if (silent) return;
  if (await handleRequest(base, body, { useLlm: true })) return;
  const { c, r } = base;
  const [[last]] = await pool.query("SELECT kind FROM agent_messages WHERE contact_id = ? AND direction = 'out' ORDER BY id DESC LIMIT 1", [c.id]);
  if (last?.kind === 'nudge') return;
  if (step === 'rate' || step === 'rate_typing') return send(pool, { ...base, key: 'rateType', kind: 'nudge', args: [r] });
  if (step === 'enquiry' || !step) return send(pool, { ...base, key: 'nudge', kind: 'nudge', args: [['avail_yes', 'avail_no']] });
}

/* ------------------------------------------------------------------ 1. enquiry (quote conversation) */

/**
 * First message of a quote conversation (inside startEnquiry's transaction): the enquiry in the
 * transporter's language, or - if they never chose one - the bilingual language question first.
 */
export async function openQuoteConversation(conn, { contactId, r, transporterId }) {
  const t = await transporterRow(transporterId, conn);
  const [[pref]] = await conn.query('SELECT language FROM agent_transporter_prefs WHERE transporter_id = ?', [t.id]);
  if (pref?.language) {
    await send(conn, { c: { id: contactId }, r, t, key: 'enquiry', lang: pref.language, args: [r, greetName(t)], kind: 'enquiry' });
    await conn.query("UPDATE agent_contacts SET step = 'enquiry' WHERE id = ?", [contactId]);
    return;
  }
  await send(conn, { c: { id: contactId }, r, t, key: 'language', lang: null, kind: 'language' });
  await conn.query(
    'INSERT INTO agent_transporter_prefs (transporter_id, asked_at) VALUES (?, NOW()) ON DUPLICATE KEY UPDATE asked_at = NOW()',
    [t.id]
  );
  await conn.query("UPDATE agent_contacts SET step = 'language' WHERE id = ?", [contactId]);
}

/**
 * After an answered reminder call (agent.calls.js): the enquiry again, in the language used on the call, unless they
 * answered meanwhile. A chat still waiting for a language moves on to the enquiry.
 */
export async function sendEnquiryAfterCall(conn, { contactId, r, lang }) {
  const [[c]] = await conn.query("SELECT * FROM agent_contacts WHERE id = ? AND status = 'waiting' AND replied_at IS NULL FOR UPDATE", [contactId]);
  if (!c || r.status !== 'open' || r.current_stage !== STAGE.QUOTATIONS) return;
  const t = await transporterRow(c.transporter_id, conn);
  await send(conn, { c, r, t, key: 'enquiry', lang, args: [r, greetName(t)], kind: 'enquiry' });
  await conn.query("UPDATE agent_contacts SET step = 'enquiry', last_asked_at = NOW() WHERE id = ?", [c.id]);
}

async function setQuote(base, amount, how) {
  const { c, r, t } = base;
  await pool.query(
    `UPDATE agent_contacts SET quote_amount = ?, status = 'replied', replied_at = COALESCE(replied_at, NOW()),
            vehicle_available = COALESCE(vehicle_available, 1), step = 'done' WHERE id = ?`,
    [amount, c.id]
  );
  await svc.addHistory(pool, r, STAGE.QUOTATIONS, 'agent_quote', `${t.name} quoted ${money(amount)} on WhatsApp (${how})`);
  await syncLateQuote(r, t, amount);
  await send(pool, { ...base, key: 'quoteReceived', args: [r, amount], kind: 'ack' });
}

/**
 * Quotes are normally saved to the Rate approval screen once (autoSaveQuotations). A rate that
 * arrives or changes AFTER that, while the admin is still at Rate approval, is written there too,
 * so the admin never approves an old amount. Only while the requirement is still at Rate approval.
 */
async function syncLateQuote(r, t, amount) {
  if (!(Number(amount) >= agentConfig.minQuoteAmount)) return;
  const [result] = await pool.query(
    `INSERT INTO requirement_quotations (requirement_id, transporter_id, amount, recorded_by)
     SELECT r.id, ?, ?, r.created_by FROM requirements r
      WHERE r.id = ? AND r.status = 'open' AND r.current_stage = ${STAGE.RATE_APPROVAL}
     ON DUPLICATE KEY UPDATE amount = VALUES(amount)`,
    [t.id, amount, r.id]
  );
  if (result.affectedRows > 0) {
    await svc.addHistory(
      pool,
      r,
      STAGE.RATE_APPROVAL,
      'agent_quote_updated',
      `${t.name}'s rate on the Rate approval screen is now ${money(amount)} (sent on WhatsApp after the quotes were saved)`
    );
  }
}

async function decline(base, summary) {
  const { c, r, t } = base;
  await pool.query(
    `UPDATE agent_contacts SET status = 'declined', vehicle_available = IF(?, 0, vehicle_available), quote_amount = NULL,
            replied_at = COALESCE(replied_at, NOW()), reply_summary = ?, step = 'done' WHERE id = ?`,
    [summary === 'No truck available', summary, c.id]
  );
  await svc.addHistory(pool, r, STAGE.QUOTATIONS, 'agent_declined', `${t.name}: ${summary.toLowerCase()} (WhatsApp)`);
  await withdrawSavedQuote(r, t);
  await send(pool, { ...base, key: 'declined', kind: 'ack' });
}

/**
 * The transporter withdrew after their quote was saved. While the rate isn't approved yet,
 * take the quote off the Rate approval screen so they can't be approved. If they were already
 * approved, the admin is told to choose another transporter (nothing is undone automatically).
 */
export async function withdrawSavedQuote(r, t) {
  const [removed] = await pool.query(
    `DELETE q FROM requirement_quotations q
       JOIN requirements r ON r.id = q.requirement_id
      WHERE q.requirement_id = ? AND q.transporter_id = ?
        AND r.status = 'open' AND r.current_stage = ${STAGE.RATE_APPROVAL}`,
    [r.id, t.id]
  );
  if (removed.affectedRows > 0) {
    const [[left]] = await pool.query('SELECT COUNT(*) AS n FROM requirement_quotations WHERE requirement_id = ?', [r.id]);
    await svc.addHistory(
      pool,
      r,
      STAGE.RATE_APPROVAL,
      'agent_quote_withdrawn',
      `${t.name} withdrew on WhatsApp, so their quote was removed from Rate approval` +
        (Number(left.n) ? '' : '. No quotes are left: ask other transporters')
    );
    return;
  }
  // Already approved (Booking or Trip follow-up): only tell the admin.
  const [[approved]] = await pool.query(
    `SELECT r.current_stage AS stage FROM requirement_rate_approvals a JOIN requirements r ON r.id = a.requirement_id
      WHERE a.requirement_id = ? AND a.transporter_id = ? AND r.status = 'open'
        AND r.current_stage IN (${STAGE.BOOKING}, ${STAGE.TRIP_FOLLOWUP})`,
    [r.id, t.id]
  );
  if (approved) {
    await svc.addHistory(
      pool,
      r,
      approved.stage,
      'agent_approved_withdrew',
      `${t.name} was approved but now says they can't do this trip (WhatsApp). Check with them or choose another transporter`
    );
  }
}


/** e.g. "800000" for a 354 km trip: likely a typing slip; ask before saving it. */
async function askHighQuote(base, amount, limit, opts) {
  const { c, r, t } = base;
  await pool.query("UPDATE agent_contacts SET quote_amount = ?, status = 'replied', step = 'confirm_high', last_asked_at = NOW() WHERE id = ?", [
    amount,
    c.id,
  ]);
  await svc.addHistory(
    pool,
    r,
    STAGE.QUOTATIONS,
    'agent_quote_high',
    `${t.name} wrote ${money(amount)} on WhatsApp; far above the usual rate (over ${money(limit)}), asked them to confirm`
  );
  if (!opts.silent) await send(pool, { ...base, key: 'confirmHigh', args: [r, amount] });
}

/** "23 x 1,325 = 30,475 - is that final?" Without `rate`, it is worked back from the total. */
function sendPerTon(base, total, rate, guessed = false) {
  const tonnes = Number(base.r.quantity_tonnes);
  return send(pool, { ...base, key: 'confirmPerTon', args: [base.r, total, rate || Math.round(total / tonnes), tonnes, guessed] });
}

/** A per-tonne rate is saved as a total only after the transporter says it is right. */
async function askPerTon(base, { rate, tonnes }, guessed, opts) {
  const { c, r, t } = base;
  const total = Math.round(rate * tonnes);
  await pool.query("UPDATE agent_contacts SET quote_amount = ?, status = 'replied', step = 'confirm_ton', last_asked_at = NOW() WHERE id = ?", [total, c.id]);
  await svc.addHistory(
    pool,
    r,
    STAGE.QUOTATIONS,
    'agent_quote_per_ton',
    `${t.name} wrote ${money(rate)} on WhatsApp, ${guessed ? 'looks like' : 'as'} a per-tonne rate: ${tonnes} t x ${money(rate)} = ${money(total)}, asked them to confirm`
  );
  if (!opts.silent) await sendPerTon(base, total, rate, guessed);
}

async function onQuote(base, body, tap, opts) {
  const { c, r, t } = base;
  // A late tap on an old enquiry once the rates are past: nothing to do.
  if (r.status !== 'open' || r.current_stage > STAGE.RATE_APPROVAL) return;
  const id = tap?.id || '';

  if (id === 'avail_yes') {
    await pool.query(
      `UPDATE agent_contacts SET vehicle_available = 1, status = IF(status = 'declined', 'replied', IF(status = 'waiting', 'replied', status)),
              replied_at = COALESCE(replied_at, NOW()), reply_summary = 'Has a truck available', step = 'rate', last_asked_at = NOW() WHERE id = ?`,
      [c.id]
    );
    await svc.addHistory(pool, r, STAGE.QUOTATIONS, 'agent_vehicle_available', `${t.name} has a truck available (WhatsApp)`);
    return send(pool, { ...base, key: 'rateAsk', args: [r] });
  }
  if (id === 'avail_no') return decline(base, 'No truck available');
  if (id === 'skip_load') return decline(base, 'Skipped this load');
  if (id === 'call_me') return callMe(base, '', 'asked for a call');
  if (id === 'rate_other' || id === 'amt_change') {
    // "No, change it" on a too-high rate: drop it so it can't be saved before the new one comes.
    if (id === 'amt_change' && ['confirm_high', 'confirm_ton'].includes(c.step)) await pool.query('UPDATE agent_contacts SET quote_amount = NULL WHERE id = ?', [c.id]);
    await setStep(c.id, 'rate_typing');
    return send(pool, { ...base, key: 'rateType', args: [r] });
  }
  const picked = /^(rate|amt_yes)_(\d+)$/.exec(id);
  // An old "Yes, ₹56,000" from an earlier question (the amount was typed again since): ignore it.
  if (picked && id.startsWith('amt_yes_') && !['confirm_amount', 'confirm_high', 'confirm_ton'].includes(c.step)) return;
  if (picked) {
    const value = Number(picked[2]);
    // "Yes, ₹56,000" on an unclear amount: still ask if that is far above the usual rate.
    if (id.startsWith('amt_yes_') && ['confirm_amount', 'confirm_ton'].includes(c.step)) {
      const limit = await highQuoteLimit(r);
      if (limit && value > limit) return askHighQuote(base, value, limit, opts);
    }
    return setQuote(base, value, id.startsWith('rate_') ? 'picked from the list' : 'confirmed');
  }
  if (tap) return; // a button of another step (e.g. an old message): ignore

  // Typed text: read the whole conversation (the latest rate counts).
  const text = await freeText(c.id);
  const read = await readQuote(text, svc.readerContext(r));
  // A bare short number ("48", "₹52") is a rate in thousands the reader may skip: treat it as an amount to confirm.
  const short = /^\s*(?:rs\.?|₹)?\s*(\d{1,3})\s*\/?-?\s*$/i.exec(body);
  let amount = read.amount > 0 ? read.amount : short && Number(short[1]) > 0 ? Number(short[1]) : null;
  // After a decline the old rate is still in the conversation: only an amount in this message brings them back.
  if (amount && c.status === 'declined' && !short) {
    const own = await readQuote(String(body || ''), svc.readerContext(r));
    amount = own.amount > 0 ? own.amount : null;
  }
  await pool.query(
    `UPDATE agent_contacts SET status = IF(status = 'waiting', 'replied', status), replied_at = COALESCE(replied_at, NOW()),
            reply_text = ?, reply_summary = ?, vehicle_available = COALESCE(?, vehicle_available) WHERE id = ?`,
    [text, read.summary, read.vehicleAvailable === null ? null : Number(read.vehicleAvailable), c.id]
  );
  const sameAsStored = Boolean(amount) && Number(c.quote_amount) === amount;
  // A withdrawal after quoting ("sorry, no truck now"): the whole conversation still holds the old rate,
  // so when no new amount came, the latest message is read on its own.
  if (c.status !== 'declined' && (!amount || sameAsStored)) {
    const withdraws = !amount ? read.intent === 'decline' : Boolean(body) && (await readQuote(body, svc.readerContext(r))).intent === 'decline';
    if (withdraws) return opts.silent ? undefined : decline(base, 'Not available');
  }
  // Retyping the amount we asked about ("yes 800000", "56") confirms it.
  if (
    sameAsStored &&
    ['confirm_high', 'confirm_amount', 'confirm_ton'].includes(c.step) &&
    String(body).replace(/[\s,]/g, '').includes(String(amount))
  ) {
    if (opts.silent) return;
    if (c.step !== 'confirm_amount') return setQuote(base, amount, 'confirmed');
    const full = amount * 1000;
    const limit = await highQuoteLimit(r);
    if (limit && full > limit) return askHighQuote(base, full, limit, opts);
    return setQuote(base, full, 'confirmed');
  }
  // They repeated the per-tonne rate instead of saying yes: ask again.
  if (sameAsStored && c.step === 'confirm_ton' && read.perTon && /\d/.test(body)) return opts.silent ? undefined : sendPerTon(base, amount, read.perTon.rate);
  if (amount && !sameAsStored) {
    if (read.perTon) return askPerTon(base, read.perTon, false, opts);
    // "1325" for a whole lorry load is far more likely a per-tonne rate: ask, never assume.
    const tonnes = Number(r.quantity_tonnes);
    if (amount >= 500 && amount < 5000 && tonnes >= 3) return askPerTon(base, { rate: amount, tonnes }, true, opts);
    if (amount < agentConfig.minQuoteAmount) {
      // "56" for a full trip is almost certainly ₹56,000: don't rank it, ask with buttons.
      await pool.query("UPDATE agent_contacts SET quote_amount = ?, status = 'replied', step = 'confirm_amount', last_asked_at = NOW() WHERE id = ?", [
        amount,
        c.id,
      ]);
      await svc.addHistory(pool, r, STAGE.QUOTATIONS, 'agent_quote_unclear', `${t.name} wrote "${amount}" on WhatsApp; amount unclear, asked them to confirm`);
      if (!opts.silent) await send(pool, { ...base, key: 'confirmAmount', args: [r, amount] });
      return;
    }
    const limit = await highQuoteLimit(r);
    if (limit && amount > limit) return askHighQuote(base, amount, limit, opts);
    if (opts.silent) {
      await pool.query("UPDATE agent_contacts SET quote_amount = ?, status = 'replied', step = 'done' WHERE id = ?", [amount, c.id]);
      await syncLateQuote(r, t, amount);
      return;
    }
    return setQuote(base, amount, 'typed');
  }
  if (read.intent === 'question' || looksLikeQuestion(body)) return answer(base, body, { stage: 'we are collecting rates for this load' }, opts);
  if (!amount && c.step !== 'done') return nudge(base, c.step, opts, body);
  if (!amount && !opts.silent) await handleRequest(base, body, { useLlm: true }); // e.g. "call me" after quoting
}

/* ------------------------------------------------------------------ 2. truck details (trip conversation) */

/** First message after the rate approval (template when the chat window is closed). */
export async function openTripConversation(db, { contactId, r, transporterId, rate }) {
  const t = await transporterRow(transporterId, db);
  await send(db, { c: { id: contactId }, r, t, key: 'trip_request', lang: await langOf(t.id, db), args: [r, rate], kind: 'trip_request' });
  await db.query("UPDATE agent_contacts SET step = 'vehicle' WHERE id = ?", [contactId]);
}

/**
 * Used to send "we went with another truck this time" to everyone else who answered with a rate.
 * Switched off on purpose: the other transporters are not told. Set NOTIFY_NOT_PICKED=true to bring it back.
 */
export async function tellNotPicked(db, r, approvedTransporterId) {
  if (process.env.NOTIFY_NOT_PICKED !== 'true') return;
  const [others] = await db.query(
    `SELECT id, transporter_id FROM agent_contacts
      WHERE requirement_id = ? AND purpose = 'quote' AND transporter_id <> ? AND quote_amount IS NOT NULL AND status <> 'declined'`,
    [r.id, approvedTransporterId]
  );
  for (const o of others) await notify(db, { contactId: o.id, r, transporterId: o.transporter_id, key: 'notPicked', kind: 'ack', args: [r] });
}

/** '7', '7.30', '7:30 pm', 'காலை 7', 'evening 5', '18:00' -> 'HH:MM', or null. */
export function parseTime(text) {
  const s = String(text || '').toLowerCase();
  // The number next to am/pm or with minutes wins ("15th 7 am" -> 7, not 15); else the first number that isn't a date ("15th").
  const m =
    s.match(/(?<!\d)(\d{1,2})(?:\s*[.:]\s*(\d{2}))?\s*(a\.?m|p\.?m)(?![a-z])/) ||
    s.match(/(?<!\d)(\d{1,2})\s*[.:]\s*(\d{2})(?!\d)/) ||
    s.match(/(?<!\d)(\d{1,2})(?!\d|\s*(?:st|nd|rd|th)\b)/);
  if (!m) return null;
  let h = Number(m[1]);
  const min = m[2] ? Number(m[2]) : 0;
  if (h > 23 || min > 59) return null;
  const pm = m[3] ? m[3].startsWith('p') : /p\.?m|evening|night|afternoon|மாலை|சாயங்காலம்|ராத்திரி|இரவு|மதியம்|saayangalam|raathiri|madhiyam/.test(s);
  const am = m[3] ? m[3].startsWith('a') : /a\.?m|morning|காலை|kaalai|kalai/.test(s);
  if (pm && h < 12) h += 12;
  if (am && h === 12) h = 0;
  return `${pad2(h)}:${pad2(min)}`;
}

/** Asks for the first detail still missing; with everything in, shows the summary to confirm. */
export async function askTripStep(c, r, t, lang, { again = false } = {}) {
  const base = { c, r, t, lang };
  let step;
  let key;
  let kind = 'follow_up';
  const args = [r];
  if (!c.vehicle_no) {
    step = 'vehicle';
    if (again && (!c.step || c.step === 'vehicle')) {
      const [[a]] = await pool.query('SELECT approved_rate FROM requirement_rate_approvals WHERE requirement_id = ?', [r.id]);
      key = 'trip_request';
      kind = 'trip_request';
      args.push(a?.approved_rate || 0, true);
    } else key = 'askVehicle';
  } else if (!c.driver_name || !c.driver_mobile) {
    // "Another driver": the name, then the number, one question at a time.
    const typing = ['driver_name', 'driver_phone', 'driver_details'].includes(c.step);
    if (typing && c.driver_name) {
      step = 'driver_phone';
      key = 'askDriverPhone';
      args.push(c.driver_name);
    } else if (typing) {
      step = 'driver_name';
      key = 'askDriverName';
    } else {
      step = 'driver';
      key = 'askDriver';
    }
  } else if (!c.reporting_at) {
    step = c.step === 'time_typing' ? 'time_typing' : 'time';
    key = step === 'time_typing' ? 'askTimeType' : 'askTime';
  } else if (!agentConfig.confirmTripDetails) {
    // Everything is in: no "please check" question. The booking is made at once (autoBookVehicles) and the
    // transporter gets "Booking confirmed". Set AGENT_CONFIRM_TRIP_DETAILS=yes to ask them to confirm first.
    await pool.query("UPDATE agent_contacts SET status = 'replied', step = 'done' WHERE id = ?", [c.id]);
    await svc.addHistory(
      pool,
      r,
      STAGE.BOOKING,
      'agent_trip_details',
      `${t.name} sent vehicle ${c.vehicle_no}, driver ${c.driver_name} (${c.driver_mobile}) on WhatsApp`
    );
    svc.kickWorker(); // autoBookVehicles books it and confirms on WhatsApp
    return;
  } else {
    step = 'confirm';
    key = 'confirmTrip';
    args.push(c);
  }
  await setStep(c.id, step);
  await send(pool, { ...base, key, args, kind });
}

/**
 * The approved transporter says they can't do the trip after all ("truck breakdown, can't come").
 * Nothing is cancelled automatically: the conversation stops, the admin is alerted (dashboard and
 * history) and the transporter gets the manager's number.
 */
export async function backedOut(base, body, { silent = false } = {}) {
  const { c, r, t } = base;
  if (c) {
    await pool.query(
      "UPDATE agent_contacts SET status = 'declined', step = 'done', reply_summary = ?, replied_at = COALESCE(replied_at, NOW()) WHERE id = ?",
      [`Can't do the trip: ${String(body).slice(0, 250)}`, c.id]
    );
  }
  await svc.addHistory(
    pool,
    r,
    r.current_stage,
    'agent_backed_out',
    `${t.name} says they can't do this trip: "${String(body).slice(0, 200)}" (WhatsApp). Call them, or choose another transporter.`
  );
  if (!silent) {
    const m = await managerContact();
    await send(pool, { ...base, key: 'manager', args: [m.name, m.phone], kind: 'manager' });
  }
}

/**
 * The driver's name, then the number, typed one at a time (after "Another driver").
 * Read by rules, not the AI reader: a name is letters only, a number a valid 10-digit mobile.
 * A message with both ("Ravi 98765 43210") fills both. Returns true when it already replied.
 */
async function onDriverTyping(base, body, opts) {
  const { c } = base;
  const text = String(body || '').trim();
  const mobile = normaliseMobile(text.replace(/[^\d+]/g, '')) || normaliseMobile((text.match(/(?:\+?91[\s-]*)?[6-9](?:[\s-]*\d){9}/) || [''])[0]);
  const name = text
    .replace(/(?:\+?91[\s-]*)?[6-9](?:[\s-]*\d){9}/g, ' ')
    .replace(/[^\p{L}\p{M}\s.'-]/gu, ' ')
    .replace(/\b(driver|name|is|my|his|her|பேர்|பெயர்|டிரைவர்)\b/giu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const notName = /^(hi|hello|hai|ok|okay|k|yes|no|yeah|sir|madam|anna|bro|thanks|thank you|done|sure|fine|seri|sari|ama|aama|illa|vanakkam|வணக்கம்|சரி|ஆமா|இல்ல)$/iu.test(name);
  const validName = name.length >= 2 && name.length <= 60 && /\p{L}/u.test(name) && !/\d/.test(name) && !notName;
  const asking = c.step === 'driver_phone' ? 'phone' : 'name';

  if (asking === 'name') {
    if (!validName && !mobile) {
      if (looksLikeQuestion(text)) {
        await answer(base, text, { stage: 'collecting the driver name' }, opts);
        return false; // ask the name again below
      }
      if (!opts.silent) await send(pool, { ...base, key: 'askDriverNameAgain' });
      return true;
    }
    await pool.query(
      `UPDATE agent_contacts SET driver_name = COALESCE(?, driver_name), driver_mobile = COALESCE(?, driver_mobile),
              step = 'driver_phone', replied_at = COALESCE(replied_at, NOW()) WHERE id = ?`,
      [validName ? name.slice(0, 120) : null, mobile || null, c.id]
    );
    return false; // askTripStep asks the next missing thing (the number, or the time)
  }

  // Waiting for the number.
  if (!mobile) {
    if (looksLikeQuestion(text)) {
      await answer(base, text, { stage: 'collecting the driver phone number' }, opts);
      return false;
    }
    if (!opts.silent) await send(pool, { ...base, key: 'askDriverPhoneAgain' });
    return true;
  }
  await pool.query(
    `UPDATE agent_contacts SET driver_mobile = ?, driver_name = COALESCE(driver_name, ?),
            replied_at = COALESCE(replied_at, NOW()) WHERE id = ?`,
    [mobile, validName ? name.slice(0, 120) : null, c.id]
  );
  return false;
}

async function onTrip(base, body, tap, opts) {
  const { r, t, lang } = base;
  let c = base.c;
  if (r.status !== 'open' || r.current_stage !== STAGE.BOOKING) return;
  const id = tap?.id || '';
  const atLoading = (hhmm) => `${isoDate(r.loading_date)} ${hhmm}:00`;

  if (id === 'call_me') return callMe(base, '', 'asked for a call');
  // They said earlier they can't do this trip. Real trip details afterwards (a truck number, a tapped button)
  // mean they are coming after all: reopen and carry on. Anything else: they already have the manager's number.
  if (c.status === 'declined') {
    if (!tap && !TRUCK_NO_RE.test(String(body || ''))) return;
    await pool.query("UPDATE agent_contacts SET status = 'waiting', reply_summary = NULL WHERE id = ?", [c.id]);
    c = { ...c, status: 'waiting' };
    base.c = c;
    await svc.addHistory(
      pool,
      r,
      r.current_stage,
      'agent_back_in',
      `${t.name} wrote again after saying they can't do the trip; collecting the truck details again (WhatsApp)`
    );
  }
  // "sorry, truck breakdown, can't come": typed (a tapped "No" on the summary means "change the details").
  if (!tap && body && isBackOut(body)) return backedOut(base, body, opts);
  if (id === 'confirm_ok') {
    if (c.vehicle_no && c.driver_name && c.driver_mobile) {
      await pool.query("UPDATE agent_contacts SET status = 'replied', step = 'done' WHERE id = ?", [c.id]);
      await svc.addHistory(
        pool,
        r,
        STAGE.BOOKING,
        'agent_trip_details',
        `${t.name} confirmed vehicle ${c.vehicle_no}, driver ${c.driver_name} (${c.driver_mobile}) on WhatsApp`
      );
      svc.kickWorker(); // autoBookVehicles books it and confirms on WhatsApp
      return;
    }
    return askTripStep(c, r, t, lang);
  }
  if (id === 'confirm_change') {
    await pool.query(
      "UPDATE agent_contacts SET vehicle_no = NULL, driver_name = NULL, driver_mobile = NULL, reporting_at = NULL, status = 'waiting', step = 'vehicle', last_asked_at = NOW() WHERE id = ?",
      [c.id]
    );
    return send(pool, { ...base, key: 'changeTrip' });
  }
  if (id === 'driver_other') {
    // Another driver: forget a driver picked earlier and ask the name first.
    await pool.query("UPDATE agent_contacts SET driver_name = NULL, driver_mobile = NULL, step = 'driver_name', last_asked_at = NOW() WHERE id = ?", [c.id]);
    return send(pool, { ...base, key: 'askDriverName' });
  }
  if (id === 'time_other') {
    await setStep(c.id, 'time_typing');
    return send(pool, { ...base, key: 'askTimeType' });
  }
  if (id === 'driver_me') {
    const mobile = normaliseMobile(t.mobile) || normaliseMobile(t.whatsapp) || null;
    await pool.query('UPDATE agent_contacts SET driver_name = ?, driver_mobile = ?, replied_at = COALESCE(replied_at, NOW()) WHERE id = ?', [
      String(t.contact_person || t.name).slice(0, 120),
      mobile,
      c.id,
    ]);
    if (!mobile) {
      // No valid mobile on record: ask for it instead of asking "Who is driving?" again.
      if (opts.silent) return;
      await setStep(c.id, 'driver_phone');
      return send(pool, { ...base, key: 'askDriverMobile' });
    }
  } else if (id === 'time_6' || id === 'time_9') {
    await pool.query('UPDATE agent_contacts SET reporting_at = ?, replied_at = COALESCE(replied_at, NOW()) WHERE id = ?', [
      atLoading(id === 'time_6' ? '06:00' : '09:00'),
      c.id,
    ]);
  } else if (tap) {
    return; // a button of another step: ignore
  } else if (c.step === 'driver_name' || c.step === 'driver_details' || c.step === 'driver_phone') {
    const handled = await onDriverTyping(base, body, opts);
    if (handled) return;
  } else if (c.step === 'time_typing' || c.step === 'time') {
    const hhmm = parseTime(body);
    if (hhmm) {
      await pool.query('UPDATE agent_contacts SET reporting_at = ?, replied_at = COALESCE(replied_at, NOW()) WHERE id = ?', [atLoading(hhmm), c.id]);
    } else if (looksLikeQuestion(body)) {
      await answer(base, body, { stage: 'collecting the truck and driver details' }, opts);
    } else if (!opts.silent) {
      return send(pool, { ...base, key: 'askTimeType' });
    }
  } else {
    // Typed details: read the whole conversation (vehicle number, driver name and mobile, time).
    const text = await freeText(c.id);
    const read = await readTripDetails(text, svc.readerContext(r));
    const merged = {
      vehicle_no: read.vehicleNo || c.vehicle_no,
      driver_name: read.driverName || c.driver_name,
      driver_mobile: read.driverMobile || c.driver_mobile,
      reporting_at: read.reportingAt ? `${read.reportingAt}:00` : c.reporting_at,
    };
    const changed =
      merged.vehicle_no !== c.vehicle_no || merged.driver_name !== c.driver_name || merged.driver_mobile !== c.driver_mobile || Boolean(read.reportingAt);
    await pool.query(
      `UPDATE agent_contacts SET replied_at = COALESCE(replied_at, NOW()), reply_text = ?, reply_summary = ?,
              vehicle_no = ?, driver_name = ?, driver_mobile = ?, reporting_at = ? WHERE id = ?`,
      [text, read.summary, merged.vehicle_no, merged.driver_name, merged.driver_mobile, merged.reporting_at, c.id]
    );
    if (!changed && !c.vehicle_no && TYPED_NO.test(String(body || '').trim())) {
      // "No / illa": they have no truck. Thank them and close the conversation (no more questions); the team is
      // told in the history and on the dashboard to choose another transporter.
      await pool.query(
        "UPDATE agent_contacts SET status = 'declined', step = 'done', reply_summary = 'No truck available after the rate was approved', replied_at = COALESCE(replied_at, NOW()) WHERE id = ?",
        [c.id]
      );
      await svc.addHistory(
        pool,
        r,
        r.current_stage,
        'agent_backed_out',
        `${t.name} has no truck for this trip (WhatsApp: "${String(body).slice(0, 100)}"). Choose another transporter.`
      );
      if (opts.silent) return;
      return send(pool, { ...base, key: 'thanks', kind: 'ack' });
    }
    if (!changed && looksLikeQuestion(body)) {
      const [[a]] = await pool.query('SELECT approved_rate FROM requirement_rate_approvals WHERE requirement_id = ?', [r.id]);
      await answer(base, body, { approvedRate: a?.approved_rate, stage: 'rate approved, collecting the truck and driver details' }, opts);
    } else if (!changed && !opts.silent && (await handleRequest(base, body, { useLlm: true }))) {
      return; // language change / call / send again: handled (the waiting question was re-asked if needed)
    }
  }
  if (opts.silent) return;
  c = await contactRow(c.id);
  if (c.status === 'replied') return; // already confirmed
  return askTripStep(c, r, t, lang);
}

/* ------------------------------------------------------------------ entry points */

/**
 * One reply in a conversation (called under the conversation's lock).
 * `silent` re-reads without sending anything (e.g. after a misfiled message was moved).
 */
export async function handleReply({ contactId, body, tap, silent = false }) {
  const c = await contactRow(contactId);
  if (!c) return;
  const r = await svc.loadRequirement(pool, c.requirement_id);
  const t = await transporterRow(c.transporter_id);

  // Typed requests come first, whatever the step: "English la venum", "call pannunga", "marubadi anupunga".
  if (!tap && body && !silent && c.step !== 'language') {
    if (await handleRequest({ c, r, t, lang: await langOf(t.id) }, body)) return;
  }

  // Only a tap or the language's name ("English", "Tamil", "Telugu", "தமிழ்", "తెలుగు") chooses the language.
  const typedLang = c.step === 'language' && !tap && body ? requestedLang(body) : null;
  // A decline or a yes/no ("no truck", "available") is an answer too: it's read below (in English until they choose).
  const answersEnquiry = c.step === 'language' && !tap && body && (typedTap(c, body) || ruleQuote(body).intent === 'decline');
  if (c.step === 'language' && !tap && body && !typedLang && !silent && !answersEnquiry && !/\d{2,}/.test(body) && !looksLikeQuestion(body)) {
    // Not a language choice (and no rate or question to read): ask the language question again, once.
    const [[last]] = await pool.query("SELECT kind FROM agent_messages WHERE contact_id = ? AND direction = 'out' ORDER BY id DESC LIMIT 1", [c.id]);
    if (last?.kind !== 'nudge') await send(pool, { c, r, t, key: 'language', lang: null, kind: 'nudge' });
    return;
  }
  const tappedLang = tapLang(tap?.id);
  if (tappedLang || typedLang) {
    const lang = tappedLang || typedLang;
    await setLang(t.id, lang);
    await svc.addHistory(pool, r, r.current_stage, 'agent_language', `${t.name} chose ${LANG_NAME[lang]} for WhatsApp`);
    if (c.step === 'language') {
      if (c.purpose === 'quote' && r.status === 'open' && r.current_stage === STAGE.QUOTATIONS) {
        await send(pool, { c, r, t, key: 'enquiry', lang, args: [r, greetName(t)], kind: 'enquiry' });
        await setStep(c.id, 'enquiry');
        c.step = 'enquiry';
      }
      // A typed first reply that already has a rate in it is read below; anything else waits for the next answer.
      if (tap || !/\d{2,}/.test(body)) return;
    } else if (tap) return;
  }
  if (answersEnquiry) c.step = 'enquiry'; // read below as the answer to the enquiry (language stays English)

  const base = { c, r, t, lang: await langOf(t.id) };
  const opts = { silent };
  // "vandi irukku", "sari", "naane" typed instead of tapped: same as the button.
  const typed = !tap && !silent ? typedTap(c, body) : null;
  const effectiveTap = tap || (typed ? { id: typed, title: body, typed: true } : null);
  return c.purpose === 'quote' ? onQuote(base, body, effectiveTap, opts) : onTrip(base, body, effectiveTap, opts);
}

/**
 * A message that belongs to no open conversation: POD buttons, "Call me" and questions about a trip
 * that is on the road or at the Delivery step. Returns the requirement id when the agent did something with it, else false.
 */
export async function handleNoContact({ transporterId, body, tap, requirementId = null }) {
  let reqId = tap?.requirementId || requirementId;
  if (!reqId) {
    const [[trip]] = await pool.query(
      `SELECT r.id FROM requirements r JOIN requirement_bookings b ON b.requirement_id = r.id
        WHERE b.transporter_id = ? AND r.status = 'open' AND r.current_stage IN (${STAGE.TRIP_FOLLOWUP}, ${STAGE.DELIVERY})
        ORDER BY r.current_stage DESC, b.booked_at DESC LIMIT 1`,
      [transporterId]
    );
    reqId = trip?.id;
  }
  if (!reqId) return false;
  const r = await svc.loadRequirement(pool, reqId);
  const t = await transporterRow(transporterId);
  const base = { c: null, r, t, lang: await langOf(t.id) };
  const id = tap?.id || '';

  if (tapLang(id)) {
    await setLang(t.id, tapLang(id));
    return r.id;
  }
  if (id === 'pod_now' || id === 'pod_again') {
    await send(pool, { ...base, key: 'podSendHere' });
    await svc.addHistory(pool, r, r.current_stage, 'agent_pod_tap', `${t.name} says they are sending the POD now (WhatsApp)`);
    return r.id;
  }
  if (id === 'pod_tomorrow') {
    await send(pool, { ...base, key: 'podTomorrow' });
    await svc.addHistory(pool, r, r.current_stage, 'agent_pod_tap', `${t.name} will send the POD tomorrow (WhatsApp)`);
    return r.id;
  }
  if (id === 'call_me') {
    await callMe(base, '', 'asked for a call');
    return r.id;
  }
  if (!tap && (await handleRequest(base, body))) return r.id; // typed language change / call request
  // Booked, and now they can't come ("truck breakdown, can't come"): tell the admin.
  if (!tap && body && r.current_stage === STAGE.TRIP_FOLLOWUP && isBackOut(body)) {
    await backedOut(base, body);
    return r.id;
  }
  if (!tap && looksLikeQuestion(body)) {
    const [[x]] = await pool.query(
      `SELECT a.approved_rate, b.vehicle_no FROM requirements r
         LEFT JOIN requirement_rate_approvals a ON a.requirement_id = r.id
         LEFT JOIN requirement_bookings b ON b.requirement_id = r.id WHERE r.id = ?`,
      [r.id]
    );
    const stage = r.current_stage === STAGE.DELIVERY ? 'delivered; waiting for the signed POD' : 'booked and on the road';
    await answer(base, body, { approvedRate: x?.approved_rate, vehicleNo: x?.vehicle_no, stage });
    return r.id;
  }
  return false;
}

/** Reminder for a conversation with no answer: the question it is waiting on, again. Returns the transporter's name. */
/**
 * One reminder. Returns { name, sent }: sent is false when another worker sent this reminder already,
 * or when WhatsApp would drop it (24 hours without a message from them, and the question has no
 * approved template) - then the admin is told to call instead, and no more reminders are tried.
 */
export async function remindContact(c, r) {
  const t = await transporterRow(c.transporter_id);
  const lang = await langOf(t.id);
  // Claimed with the count we read: a second worker (or a double click) can't send the same reminder again.
  const [claim] = await pool.query(
    'UPDATE agent_contacts SET reminders_sent = reminders_sent + 1, last_asked_at = NOW() WHERE id = ? AND reminders_sent = ?',
    [c.id, c.reminders_sent]
  );
  if (!claim.affectedRows) return { name: t.name, sent: false };
  // Truck-details questions after the first one are plain text: outside the 24-hour window they're dropped.
  const usesTemplate = c.purpose !== 'trip_details' || !c.vehicle_no;
  if (!usesTemplate && !isWhatsAppTestMode() && !(await svc.hasOpenWindow(t.id))) {
    await pool.query('UPDATE agent_contacts SET reminders_sent = GREATEST(reminders_sent, ?) WHERE id = ?', [agentConfig.maxReminders, c.id]);
    await svc.addHistory(
      pool,
      r,
      r.current_stage,
      'agent_needs_call',
      `${t.name} hasn't written for a day, so WhatsApp won't deliver a reminder. Call them for the remaining truck details.`
    );
    return { name: t.name, sent: false };
  }
  if (c.step === 'language') await send(pool, { c, r, t, key: 'language', lang: null, kind: 'language' });
  else if (c.purpose === 'quote') await send(pool, { c, r, t, key: 'reminder', lang, args: [r], kind: 'reminder' });
  else await askTripStep(c, r, t, lang, { again: true });
  return { name: t.name, sent: true };
}

/** The languages a list of transporters chose (for the screen). */
export async function languagesOf(transporterIds) {
  if (!transporterIds.length) return new Map();
  const [rows] = await pool.query('SELECT transporter_id, language FROM agent_transporter_prefs WHERE transporter_id IN (?)', [transporterIds]);
  return new Map(rows.filter((x) => LANGS.includes(x.language)).map((x) => [x.transporter_id, x.language]));
}
