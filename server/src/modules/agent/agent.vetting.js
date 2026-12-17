/**
 * Transporter check (vetting) for the quotes on one requirement.
 *
 * Before the admin approves the lowest quote, every quoting transporter is cross-checked
 * against their own past trips with us - read-only, from real records only. It shows facts
 * and flags; it never scores, ranks or rejects anyone (FRD FR-TR-009 / AC-22). The admin
 * still decides, and must give a reason to approve a transporter marked "Check first".
 *
 * Use cases (one fact each):
 *   track_record  trips with us in total and on this route (either direction), last trip
 *   backing_out   rate approved but no vehicle sent / vehicle details sent late
 *   on_time       loaded later than the expected reporting time (same rule as Success rate)
 *   transit       departed -> reached much slower than usual on that route
 *   damage        damage / shortage claims on delivered trips
 *   pod           POD rejected, or verified long after unloading
 *   price         quote vs their own last rate and vs the usual rate on the route
 *   responsive    share of enquiries answered with a rate, reply time, declines
 *   consistency   gap since the last trip
 *   profile       active, bank details approved, route in their regular routes
 *
 * Status per transporter (plain rules, not a score):
 *   new     no trips with us yet          check   one or more warnings          proven  trips, no warnings
 */
import { logger } from '../../utils/logger.js';
import { pool } from '../../config/db.js';
import { AppError } from '../../utils/AppError.js';
import { lateShiftMinutes } from '../../utils/period.js';
import { getSetting } from '../settings/settings.service.js';
import { agentConfig, isLlmEnabled } from './agent.config.js';
import { askLLM } from './agent.reader.js';

const DAY = 24 * 60 * 60 * 1000;
const money = (n) => `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const hoursBetween = (a, b) => (new Date(b) - new Date(a)) / 3600000;
const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const sameRoute = (row, r) =>
  (row.from_location_id === r.from_location_id && row.to_location_id === r.to_location_id) ||
  (row.from_location_id === r.to_location_id && row.to_location_id === r.from_location_id);

async function thresholds() {
  const keys = ['historyMonths', 'lowQuotePercent', 'vehicleDetailsHours', 'podDays', 'minReplyRate', 'inactiveMonths'];
  const values = await Promise.all(keys.map((k) => getSetting(`vetting.${k}`)));
  const [delayMinutes, timeZone] = await Promise.all([getSetting('trips.delayThresholdMinutes'), getSetting('general.timeZone')]);
  return { ...Object.fromEntries(keys.map((k, i) => [k, Number(values[i])])), delayMinutes: Number(delayMinutes), timeZone };
}

async function loadRequirement(ref) {
  const byNo = /^REQ-\d+$/i.test(String(ref));
  const [rows] = await pool.query(
    `SELECT r.id, r.requirement_no, r.from_location_id, r.to_location_id, r.vehicle_type_id, r.current_stage, r.status,
            lf.name AS fromName, lt.name AS toName, vt.name AS vehicleName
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

/**
 * The quotes to check: saved quotations, or (before they are saved) every WhatsApp quote - unclear
 * amounts too ("56" for ₹56,000), because the admin can still approve those with a typed rate.
 */
async function loadQuotes(r) {
  const [saved] = await pool.query(
    'SELECT transporter_id AS transporterId, amount FROM requirement_quotations WHERE requirement_id = ? ORDER BY amount',
    [r.id]
  );
  if (saved.length) return { basis: 'quotations', quotes: saved.map((q) => ({ ...q, amount: Number(q.amount), unclear: false })) };
  const [agent] = await pool.query(
    `SELECT transporter_id AS transporterId, quote_amount AS amount FROM agent_contacts
      WHERE requirement_id = ? AND purpose = 'quote' AND quote_amount IS NOT NULL
      ORDER BY quote_amount`,
    [r.id]
  );
  return {
    basis: agent.length ? 'whatsapp' : 'none',
    quotes: agent.map((q) => ({ ...q, amount: Number(q.amount), unclear: Number(q.amount) < agentConfig.minQuoteAmount })),
  };
}

/* ------------------------------------------------------------------ data */

async function loadHistory(r, ids, t) {
  const since = new Date(Date.now() - t.historyMonths * 30 * DAY);
  const lateShift = lateShiftMinutes(t.delayMinutes, t.timeZone);

  const [[transporters], [trips], [approvals], [pods], [enquiries], [routeRates]] = await Promise.all([
    pool.query('SELECT id, name, city, is_active, bank_status, regular_routes FROM transporters WHERE id IN (?)', [ids]),
    // Every booked trip (same late rule as the Success rate page).
    pool.query(
      `SELECT b.transporter_id, b.requirement_id, b.booked_at, b.expected_reporting_at,
              r.from_location_id, r.to_location_id, r.vehicle_type_id, r.status,
              (b.expected_reporting_at IS NOT NULL AND (
                 (ml.id IS NOT NULL AND ml.occurred_at > b.expected_reporting_at + INTERVAL ? MINUTE)
              OR (ml.id IS NULL AND r.current_stage <= 6 AND r.status = 'open' AND UTC_TIMESTAMP() > b.expected_reporting_at + INTERVAL ? MINUTE)
              )) AS late,
              ml.occurred_at AS loaded_at, md.occurred_at AS departed_at, mr.occurred_at AS reached_at, mu.occurred_at AS unloaded_at,
              d.damage_amount, d.verified_at
         FROM requirement_bookings b
         JOIN requirements r ON r.id = b.requirement_id AND r.status <> 'cancelled'
         LEFT JOIN requirement_milestones ml ON ml.requirement_id = b.requirement_id AND ml.milestone = 'loaded'
         LEFT JOIN requirement_milestones md ON md.requirement_id = b.requirement_id AND md.milestone = 'departed'
         LEFT JOIN requirement_milestones mr ON mr.requirement_id = b.requirement_id AND mr.milestone = 'reached'
         LEFT JOIN requirement_milestones mu ON mu.requirement_id = b.requirement_id AND mu.milestone = 'unloaded'
         LEFT JOIN requirement_deliveries d ON d.requirement_id = b.requirement_id
        WHERE b.requirement_id <> ? AND b.booked_at >= ?`,
      [lateShift, lateShift, r.id, since]
    ),
    pool.query(
      `SELECT a.transporter_id, a.requirement_id, a.approved_at, a.approved_rate, r.status, r.from_location_id,
              r.to_location_id, r.vehicle_type_id, r.loading_date, b.booked_at
         FROM requirement_rate_approvals a
         JOIN requirements r ON r.id = a.requirement_id AND r.status <> 'cancelled' -- cancelled by us, not the transporter
         LEFT JOIN requirement_bookings b ON b.requirement_id = a.requirement_id
        WHERE a.transporter_id IN (?) AND a.requirement_id <> ? AND a.approved_at >= ?
        ORDER BY a.approved_at DESC`,
      [ids, r.id, since]
    ),
    pool.query(
      `SELECT b.transporter_id, doc.review_status, doc.ai_verdict
         FROM agent_documents doc JOIN requirement_bookings b ON b.requirement_id = doc.requirement_id
        WHERE doc.kind = 'pod' AND b.transporter_id IN (?) AND doc.requirement_id <> ? AND doc.uploaded_at >= ?`,
      [ids, r.id, since]
    ),
    pool.query(
      `SELECT er.transporter_id, er.requirement_id,
              (q.id IS NOT NULL OR c.quote_amount IS NOT NULL) AS quoted,
              (c.status = 'declined') AS declined,
              TIMESTAMPDIFF(MINUTE, c.created_at, c.replied_at) AS reply_minutes
         FROM requirement_enquiry_recipients er
         LEFT JOIN requirement_quotations q ON q.requirement_id = er.requirement_id AND q.transporter_id = er.transporter_id
         LEFT JOIN agent_contacts c ON c.requirement_id = er.requirement_id AND c.transporter_id = er.transporter_id AND c.purpose = 'quote'
        WHERE er.transporter_id IN (?) AND er.requirement_id <> ? AND er.sent_at >= ?`,
      [ids, r.id, since]
    ),
    // Usual rate on this route (either direction), same vehicle type, any transporter.
    pool.query(
      `SELECT a.approved_rate FROM requirement_rate_approvals a JOIN requirements r2 ON r2.id = a.requirement_id
        WHERE r2.id <> ? AND r2.status <> 'cancelled' AND r2.vehicle_type_id = ? AND a.approved_at >= ?
          AND ((r2.from_location_id = ? AND r2.to_location_id = ?) OR (r2.from_location_id = ? AND r2.to_location_id = ?))`,
      [r.id, r.vehicle_type_id, since, r.from_location_id, r.to_location_id, r.to_location_id, r.from_location_id]
    ),
  ]);
  return { transporters, trips, approvals, pods, enquiries, routeRates: routeRates.map((x) => Number(x.approved_rate)) };
}

/* ------------------------------------------------------------------ the 10 checks */

function checkTransporter({ quote, t, r, data, all, now }) {
  const facts = [];
  const add = (key, title, status, text) => facts.push({ key, title, status, text });
  const id = quote.transporterId;
  const tr = data.transporters.find((x) => x.id === id) || {};
  const trips = data.trips.filter((x) => x.transporter_id === id);
  const routeTrips = trips.filter((x) => sameRoute(x, r));
  const lastTrip = trips.reduce((m, x) => (!m || new Date(x.booked_at) > new Date(m) ? x.booked_at : m), null);

  // 1. Track record
  if (!trips.length) add('track_record', 'Track record', 'info', `No trips with us in the last ${t.historyMonths} months – first trip would be a trial`);
  else
    add(
      'track_record',
      'Track record',
      'ok',
      `${plural(trips.length, 'trip')} with us${routeTrips.length ? `, ${routeTrips.length} on this route` : ', none on this route'} · last on ${fmtDate(lastTrip)}`
    );

  // 2. Backing out after approval
  // Vehicle details are due within the grace hours after the approval AND after the loading day starts,
  // whichever is later - an approval days before loading isn't "late" just because a day has passed.
  const graceMs = t.vehicleDetailsHours * 3600000;
  const dueBy = (a) => {
    const loadingDay = a.loading_date ? new Date(a.loading_date).getTime() : 0; // DATE -> local midnight
    return Math.max(new Date(a.approved_at).getTime(), loadingDay) + graceMs;
  };
  const approvals = data.approvals.filter((a) => a.transporter_id === id);
  // Backed out: no vehicle and either the trip was closed without one, or the deadline has passed.
  const backedOut = approvals.filter((a) => !a.booked_at && (a.status === 'closed' || now.getTime() > dueBy(a))).length;
  const slow = approvals.filter((a) => a.booked_at && new Date(a.booked_at).getTime() > dueBy(a)).length;
  const judged = approvals.filter((a) => a.booked_at || a.status === 'closed' || now.getTime() > dueBy(a)).length;
  if (!judged) add('backing_out', 'After approval', 'info', approvals.length ? 'Approved trips not due yet' : 'No approved rates yet to judge');
  else if (backedOut)
    add('backing_out', 'After approval', 'warn', `Did not send a vehicle after ${plural(backedOut, 'approved rate')} (of ${judged})`);
  else if (slow >= 2 || (slow && slow / judged >= 0.5))
    add(
      'backing_out',
      'After approval',
      'warn',
      `Vehicle details came more than ${t.vehicleDetailsHours} h into the loading day on ${slow} of ${judged} trips`
    );
  else if (judged < approvals.length)
    add('backing_out', 'After approval', 'ok', `Sent a vehicle every time (${plural(judged, 'approval')}; ${approvals.length - judged} not due yet)`);
  else add('backing_out', 'After approval', 'ok', `Sent a vehicle every time (${plural(approvals.length, 'approval')})`);

  // 3. On-time reporting
  // Only trips that are due: already loaded, or past the reporting time + threshold (then late).
  const timed = trips.filter((x) => x.expected_reporting_at && (x.loaded_at || Number(x.late)));
  const late = timed.filter((x) => Number(x.late)).length;
  if (!timed.length) add('on_time', 'On-time loading', 'info', 'No loaded trips with a reporting time yet');
  else if (late) add('on_time', 'On-time loading', 'warn', `Late at loading on ${late} of ${timed.length} trips (more than ${t.delayMinutes} min)`);
  else add('on_time', 'On-time loading', 'ok', `On time on all ${plural(timed.length, 'trip')}`);

  // 4. Transit delays: departed -> reached much slower than the usual time on that route
  let slowTransit = 0;
  let timedTransit = 0;
  for (const x of trips) {
    if (!x.departed_at || !x.reached_at) continue;
    const hours = hoursBetween(x.departed_at, x.reached_at);
    const peers = all.trips
      .filter((y) => y.departed_at && y.reached_at && sameRoute(y, x))
      .map((y) => hoursBetween(y.departed_at, y.reached_at));
    const usual = median(peers);
    if (usual == null || peers.length < 2) continue;
    timedTransit += 1;
    if (hours > usual * 1.5 && hours - usual > 2) slowTransit += 1;
  }
  if (!timedTransit) add('transit', 'Transit time', 'info', 'Not enough trips on comparable routes to judge');
  else if (slowTransit) add('transit', 'Transit time', 'warn', `Much slower than usual on ${slowTransit} of ${timedTransit} trips`);
  else add('transit', 'Transit time', 'ok', `Normal transit time on ${plural(timedTransit, 'trip')}`);

  // 5. Damage and shortage
  const delivered = trips.filter((x) => x.verified_at);
  const damaged = delivered.filter((x) => Number(x.damage_amount) > 0);
  const damageSum = damaged.reduce((s, x) => s + Number(x.damage_amount), 0);
  if (!delivered.length) add('damage', 'Damage / shortage', 'info', 'No delivered trips yet');
  else if (damaged.length)
    add('damage', 'Damage / shortage', 'warn', `${money(damageSum)} damage on ${damaged.length} of ${plural(delivered.length, 'delivered trip')}`);
  else add('damage', 'Damage / shortage', 'ok', `No damage on ${plural(delivered.length, 'delivered trip')}`);

  // 6. POD discipline
  const pods = data.pods.filter((p) => p.transporter_id === id);
  const rejected = pods.filter((p) => p.review_status === 'rejected').length;
  const podLate = delivered.filter((x) => x.unloaded_at && hoursBetween(x.unloaded_at, x.verified_at) > t.podDays * 24).length;
  if (!delivered.length && !pods.length) add('pod', 'POD', 'info', 'No POD history yet');
  else if (rejected || podLate)
    add(
      'pod',
      'POD',
      'warn',
      [rejected && `POD rejected ${rejected === 1 ? 'once' : `${rejected} times`}`, podLate && `POD verified after ${t.podDays}+ days on ${podLate} trips`]
        .filter(Boolean)
        .join(' · ')
    );
  else add('pod', 'POD', 'ok', `PODs in order on ${plural(delivered.length, 'trip')}`);

  // 7. Price sanity
  const usualRate = data.routeRates.length ? data.routeRates.reduce((s, x) => s + x, 0) / data.routeRates.length : null;
  const ownLast = approvals.find((a) => sameRoute(a, r) && a.vehicle_type_id === r.vehicle_type_id);
  const bits = [];
  let priceStatus = 'ok';
  if (quote.unclear) {
    // "56" on WhatsApp: the real amount isn't known yet, so it can't be compared.
    add(
      'price',
      'Price',
      'info',
      `Amount unclear on WhatsApp ("${quote.amount}") – confirm the full rate${usualRate ? `; usual rate on this route is ${money(usualRate)}` : ''}`
    );
  } else if (usualRate) {
    const diff = Math.round(((quote.amount - usualRate) / usualRate) * 100);
    if (diff <= -t.lowQuotePercent) {
      priceStatus = 'warn';
      bits.push(`${Math.abs(diff)}% below the usual ${money(usualRate)} on this route – confirm they can do it`);
    } else bits.push(`${diff === 0 ? 'Same as' : `${Math.abs(diff)}% ${diff < 0 ? 'below' : 'above'}`} the usual ${money(usualRate)} on this route`);
  }
  if (ownLast && !quote.unclear) bits.push(`their last rate here was ${money(ownLast.approved_rate)}`);
  if (quote.unclear) {
    // price fact already added above
  } else if (!bits.length) add('price', 'Price', 'info', `No earlier approved rates on this route for a ${r.vehicleName} to compare`);
  else add('price', 'Price', priceStatus, bits.join('; ').replace(/^./, (c) => c.toUpperCase()));

  // 8. Responsiveness
  const enq = data.enquiries.filter((e) => e.transporter_id === id);
  const quoted = enq.filter((e) => Number(e.quoted)).length;
  const declined = enq.filter((e) => Number(e.declined)).length;
  const replyTimes = enq.map((e) => e.reply_minutes).filter((m) => m != null && m >= 0);
  const avgReply = replyTimes.length ? Math.round(replyTimes.reduce((s, x) => s + x, 0) / replyTimes.length) : null;
  const replyRate = enq.length ? Math.round((quoted / enq.length) * 100) : null;
  const replyText = avgReply == null ? '' : avgReply < 60 ? `, usually within ${Math.max(avgReply, 1)} min` : `, usually within ${Math.round(avgReply / 60)} h`;
  if (!enq.length) add('responsive', 'Responsiveness', 'info', 'No earlier enquiries');
  else if (replyRate < t.minReplyRate)
    add(
      'responsive',
      'Responsiveness',
      enq.length >= 3 ? 'warn' : 'info', // too few enquiries to judge fairly
      `Quoted on only ${quoted} of ${enq.length} ${enq.length === 1 ? 'enquiry' : 'enquiries'}${declined ? ` (${declined} declined)` : ''}`
    );
  else add('responsive', 'Responsiveness', 'ok', `Quoted on ${quoted} of ${enq.length} enquiries${replyText}${declined ? `, ${declined} declined` : ''}`);

  // 9. Consistency
  if (lastTrip && (now - new Date(lastTrip)) / (30 * DAY) > t.inactiveMonths)
    add('consistency', 'Recent activity', 'warn', `No trip with us since ${fmtDate(lastTrip)}`);
  else if (lastTrip) {
    const recent = trips.filter((x) => now - new Date(x.booked_at) <= 90 * DAY).length;
    add('consistency', 'Recent activity', 'ok', `${plural(recent, 'trip')} in the last 90 days`);
  } else add('consistency', 'Recent activity', 'info', 'No trips yet');

  // 10. Profile and compliance
  const routesText = String(tr.regular_routes || '').toLowerCase();
  const knowsRoute = routesText && (routesText.includes(r.fromName.toLowerCase()) || routesText.includes(r.toName.toLowerCase()));
  // Inactive is a warning; missing bank details only affect payment paperwork, so they are a note.
  const routeNote = knowsRoute ? ', lists this route as a regular route' : '';
  if (!tr.is_active) add('profile', 'Profile', 'warn', 'Marked inactive on the Transporters page');
  else if (tr.bank_status !== 'approved')
    add('profile', 'Profile', 'info', `Active${routeNote}; bank details not approved yet, so payment will need approval`);
  else add('profile', 'Profile', 'ok', `Active, bank details approved${routeNote}`);

  const warnings = facts.filter((f) => f.status === 'warn');
  const status = !trips.length ? 'new' : warnings.length ? 'check' : 'proven';
  return {
    transporterId: id,
    name: tr.name,
    city: tr.city,
    amount: quote.amount,
    unclear: Boolean(quote.unclear),
    status,
    statusLabel: { new: 'New', check: 'Check first', proven: 'Proven' }[status],
    trips: trips.length,
    routeTrips: routeTrips.length,
    warnings: warnings.length,
    facts,
  };
}

/* ------------------------------------------------------------------ comparison + AI summary */

function compare(all) {
  const candidates = all.filter((c) => !c.unclear); // an unclear "56" can't be compared on price
  const [lowest, next] = candidates;
  if (!lowest) return null;
  const record = (c) =>
    c.status === 'new'
      ? 'no trips with us yet'
      : c.status === 'proven'
        ? `a clean record over ${plural(c.trips, 'trip')}`
        : `${plural(c.warnings, 'warning')} (${c.facts.filter((f) => f.status === 'warn').map((f) => f.title.toLowerCase()).join(', ')})`;
  if (!next) return `${lowest.name} is the only quote, with ${record(lowest)}.`;
  const saving = next.amount - lowest.amount;
  return (
    `${lowest.name} is lowest${saving > 0 ? `, saving ${money(saving)} over ${next.name}` : ''}, with ${record(lowest)}. ` +
    `${next.name} has ${record(next)}.`
  );
}

const summaries = new Map(); // fingerprint -> { text } | { pending: true }

const SUMMARY_SCHEMA = {
  type: 'object',
  properties: { summary: { type: 'string', description: 'Two short sentences, plain English' } },
  required: ['summary'],
  additionalProperties: false,
};

function requestSummary(key, r, candidates) {
  const known = summaries.get(key);
  // A failed (or stuck) attempt is tried again after a minute; a written summary is kept.
  if (known && (known.text || Date.now() - known.at < 60000)) return;
  summaries.set(key, { pending: true, at: Date.now() });
  const facts = candidates
    .map((c) => `${c.name} quoted ${money(c.amount)} (${c.statusLabel}):\n${c.facts.map((f) => `- [${f.status}] ${f.title}: ${f.text}`).join('\n')}`)
    .join('\n\n');
  askLLM(
    `Requirement ${r.requirement_no}: ${r.fromName} to ${r.toName}, ${r.vehicleName}.\n` +
      `Facts from our own trip records, lowest quote first:\n\n${facts}\n\n` +
      'In two short sentences, tell the transport coordinator what matters before approving the lowest quote. ' +
      'Use only these facts. Do not recommend rejecting anyone and do not invent numbers.',
    SUMMARY_SCHEMA,
    { system: 'You help a transport coordinator in India review transporter quotes. Be factual, brief and neutral.', maxTokens: 800 }
  )
    .then((out) => summaries.set(key, { text: String(out.summary || '').slice(0, 600), at: Date.now() }))
    .catch((error) => {
      logger.warn(`[agent:vetting] AI summary failed: ${error.message}`);
      summaries.set(key, { failed: true, at: Date.now() });
    });
  if (summaries.size > 200) summaries.delete(summaries.keys().next().value);
}

/* ------------------------------------------------------------------ public */

/**
 * Used by the rate approval (server side, so it can't be skipped): the transporter's check result
 * when it is "Check first" - approving them then needs a written reason - otherwise null.
 * If the check itself fails the approval is not blocked (logged instead).
 */
export async function flaggedForApproval(ref, transporterId) {
  try {
    const v = await vetRequirement(ref, { summary: false });
    const c = v.candidates.find((x) => x.transporterId === transporterId);
    return c?.status === 'check' ? c : null;
  } catch (error) {
    logger.warn(`[agent:vetting] Check before approval failed for ${ref}: ${error.message}`);
    // The check couldn't run: ask for a reason, as for a flagged transporter (safer than approving unchecked).
    if (error.statusCode === 404) return null;
    return { name: 'This transporter', status: 'check', checkFailed: true };
  }
}

/** Transporter check for every quote on a requirement, lowest first. */
export async function vetRequirement(ref, { summary: withSummary = true } = {}) {
  const r = await loadRequirement(ref);
  const { basis, quotes } = await loadQuotes(r);
  const t = await thresholds();
  if (!quotes.length) return { requirementNo: r.requirement_no, basis, candidates: [], comparison: null, summary: null, thresholds: t };

  const ids = quotes.map((q) => q.transporterId);
  const data = await loadHistory(r, ids, t);
  const all = { trips: data.trips }; // every transporter's trips: used for "usual transit time"
  const now = new Date();
  const candidates = quotes
    .map((quote) => checkTransporter({ quote, t, r, data, all, now }))
    // Clear quotes lowest first; unclear amounts ("56") after them.
    .sort((a, b) => Number(a.unclear) - Number(b.unclear) || a.amount - b.amount || a.name.localeCompare(b.name));
  candidates.forEach((c, i) => (c.rank = i + 1));

  const comparison = compare(candidates);
  let summary = null;
  if (withSummary && isLlmEnabled()) {
    const key = `${r.id}:${JSON.stringify(candidates.map((c) => [c.transporterId, c.amount, c.facts.map((f) => f.status + f.text)]))}`;
    requestSummary(key, r, candidates);
    const s = summaries.get(key);
    summary = s?.text ? { text: s.text, by: 'ai' } : s?.pending ? { pending: true } : null;
  }

  return {
    requirementNo: r.requirement_no,
    basis,
    lowestTransporterId: candidates.find((c) => !c.unclear)?.transporterId ?? null,
    candidates,
    comparison,
    summary,
    thresholds: t,
  };
}
