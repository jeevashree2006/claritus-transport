/**
 * Dashboard: live figures for the transport flow, worked out from real records only.
 *
 * Read only. Sources:
 *   requirements, requirement_rate_approvals, requirement_bookings, requirement_milestones,
 *   requirement_deliveries, requirement_payments, locations, vehicle_types   (Requirements module)
 *   transporters                                                              (Transporters module)
 *   app_settings via getSetting                                               (Settings module)
 *
 * Period figures (cards, trip status, stages, recent list) cover requirements created in the
 * chosen period, as do settlement (money), top transporters and activity (sparkline series).
 * Alerts are about what needs attention now, so they cover every open requirement.
 *
 * Trip state of a booked, non-cancelled requirement:
 *   delivered   unloaded (stage 7 or later, or closed)
 *   in transit  loaded but not yet unloaded
 *   delayed     not loaded, and the expected reporting time + late threshold has passed
 *   awaiting    booked, not loaded, still within time
 */
import { pool } from '../../config/db.js';
import { agentConfig } from '../agent/agent.config.js';
import { AppError } from '../../utils/AppError.js';
import { PERIODS, lateShiftMinutes, periodRange } from '../../utils/period.js';
import { STAGES, STAGE_CLOSED } from '../requirements/requirements.stages.js';
import { getSetting } from '../settings/settings.service.js';

const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const money = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const stageLabel = (no) => STAGES.find((s) => s.no === no)?.label || '';

/** Percentages that add up to exactly 100 (largest remainder), for the donut. */
function percentages(counts) {
  const total = counts.reduce((s, c) => s + c, 0);
  if (!total) return counts.map(() => 0);
  const raw = counts.map((c) => (c / total) * 100);
  const floors = raw.map(Math.floor);
  let left = 100 - floors.reduce((s, v) => s + v, 0);
  raw
    .map((v, i) => ({ i, rem: v - Math.floor(v) }))
    .sort((a, b) => b.rem - a.rem)
    .forEach(({ i }) => {
      if (left > 0 && counts[i] > 0) {
        floors[i] += 1;
        left -= 1;
      }
    });
  return floors;
}

function tripState(r) {
  if (!r.booked || r.status === 'cancelled') return null;
  if (r.status === 'closed' || r.stage >= 7) return 'delivered';
  if (r.loaded) return 'in_transit';
  if (r.overdue) return 'delayed';
  return 'awaiting';
}

/** Same wording and colours as the Requirements list (client config/stages.js stageBadge). */
function stageBadge(r) {
  if (r.status === 'cancelled') return { label: 'Cancelled', tone: 'neutral' };
  if (r.status === 'closed' || r.stage >= STAGE_CLOSED) return { label: 'Closed', tone: 'success' };
  return { label: stageLabel(r.stage) || 'Unknown', tone: r.stage >= 5 ? 'info' : 'warning' };
}

export async function getDashboard({ period } = {}) {
  const [timeZone, fyStart, defaultPeriod, delayMinutes] = await Promise.all([
    getSetting('general.timeZone'),
    getSetting('reports.financialYearStartMonth'),
    getSetting('reports.defaultPeriod'),
    getSetting('trips.delayThresholdMinutes'),
  ]);

  const chosen = period || defaultPeriod;
  const periodDef = PERIODS.find((p) => p.value === chosen);
  if (!periodDef) throw new AppError('Choose one of the listed periods.', 400);
  const { from } = periodRange(chosen, { timeZone, fyStartMonth: Number(fyStart) });
  const lateShift = lateShiftMinutes(delayMinutes, timeZone);

  // One row per requirement: period rows for the figures, open rows for the alerts.
  const [rows] = await pool.query(
    `SELECT r.id, r.requirement_no AS requirementNo, r.status, r.current_stage AS stage, r.created_at AS createdAt,
            DATE_FORMAT(r.loading_date, '%Y-%m-%d') AS loadingDate,
            lf.name AS fromName, lt.name AS toName, vt.name AS vehicleType,
            COALESCE(tb.name, ta.name)                AS transporterName,
            b.vehicle_no                              AS vehicleNo,
            (b.requirement_id IS NOT NULL)            AS booked,
            (ml.id IS NOT NULL)                       AS loaded,
            (b.expected_reporting_at IS NOT NULL AND ml.id IS NULL
              AND UTC_TIMESTAMP() > b.expected_reporting_at + INTERVAL ? MINUTE) AS overdue,
            a.approved_rate                           AS approvedRate,
            d.damage_amount                           AS damageAmount,
            p.paid                                    AS paidAmount
       FROM requirements r
       JOIN locations lf     ON lf.id = r.from_location_id
       JOIN locations lt     ON lt.id = r.to_location_id
       JOIN vehicle_types vt ON vt.id = r.vehicle_type_id
       LEFT JOIN requirement_rate_approvals a ON a.requirement_id = r.id
       LEFT JOIN transporters ta              ON ta.id = a.transporter_id
       LEFT JOIN requirement_bookings b       ON b.requirement_id = r.id
       LEFT JOIN transporters tb              ON tb.id = b.transporter_id
       LEFT JOIN requirement_milestones ml    ON ml.requirement_id = r.id AND ml.milestone = 'loaded'
       LEFT JOIN requirement_deliveries d     ON d.requirement_id = r.id
       LEFT JOIN (SELECT requirement_id, SUM(amount) AS paid
                    FROM requirement_payments GROUP BY requirement_id) p ON p.requirement_id = r.id
      WHERE r.status = 'open' OR ${from ? 'r.created_at >= ?' : '1 = 1'}
      ORDER BY r.created_at DESC, r.id DESC`,
    from ? [lateShift, from] : [lateShift]
  );

  const all = rows.map((r) => ({
    ...r,
    booked: Boolean(r.booked),
    loaded: Boolean(r.loaded),
    overdue: Boolean(r.overdue),
    inPeriod: !from || new Date(r.createdAt) >= from,
  }));
  const inPeriod = all.filter((r) => r.inPeriod);
  const open = all.filter((r) => r.status === 'open');

  // ---- Cards -----------------------------------------------------------------
  const states = { delivered: 0, in_transit: 0, delayed: 0, awaiting: 0 };
  for (const r of inPeriod) {
    const s = tripState(r);
    if (s) states[s] += 1;
  }
  const trips = Object.values(states).reduce((s, n) => s + n, 0);

  const kpis = {
    requirements: inPeriod.filter((r) => r.status !== 'cancelled').length,
    inTransit: states.in_transit,
    delivered: states.delivered,
    delayed: states.delayed,
    closed: inPeriod.filter((r) => r.status === 'closed').length,
  };

  // ---- Trip status donut -------------------------------------------------------
  const segmentDefs = [
    { key: 'delivered', label: 'Delivered', tone: 'success' },
    { key: 'in_transit', label: 'In transit', tone: 'warning' },
    { key: 'awaiting', label: 'Awaiting vehicle', tone: 'info' },
    { key: 'delayed', label: 'Delayed', tone: 'danger' },
  ];
  const pcts = percentages(segmentDefs.map((s) => states[s.key]));
  const tripStatus = {
    total: trips,
    segments: segmentDefs.map((s, i) => ({ ...s, count: states[s.key], percent: pcts[i] })),
  };

  // ---- Requirements by stage (where each period requirement is now) -------------
  const byStage = STAGES.filter((s) => s.no >= 2).map((s) => ({
    no: s.no,
    stage: s.label,
    count: inPeriod.filter((r) => r.status === 'open' && r.stage === s.no).length,
  }));
  byStage.push({ no: '✓', stage: 'Closed', count: kpis.closed });

  // ---- Recent requirements ------------------------------------------------------
  const recentRequirements = inPeriod.slice(0, 6).map((r) => {
    const badge = stageBadge(r);
    return {
      id: r.requirementNo,
      route: `${r.fromName} → ${r.toName}`,
      transporter: r.transporterName || '–',
      vehicle: r.vehicleNo || r.vehicleType,
      stage: badge.label,
      stageTone: badge.tone,
    };
  });

  // ---- Money (period requirements with an approved rate, not cancelled) ----------
  //   payable = approved rate − damage deduction; outstanding = payable − paid (never below 0).
  const rated = inPeriod.filter((r) => r.status !== 'cancelled' && r.approvedRate != null);
  //   due = the part of outstanding whose POD is already verified (delivery recorded).
  const settlement = { trips: rated.length, approved: 0, damage: 0, payable: 0, paid: 0, outstanding: 0, due: 0 };
  for (const r of rated) {
    const rate = Number(r.approvedRate || 0);
    const damage = Number(r.damageAmount || 0);
    const paid = Number(r.paidAmount || 0);
    const left = Math.max(rate - damage - paid, 0);
    settlement.approved += rate;
    settlement.damage += damage;
    settlement.payable += Math.max(rate - damage, 0); // a deduction never makes a trip's payable negative
    settlement.paid += paid;
    settlement.outstanding += left;
    if (r.damageAmount != null) settlement.due += left;
  }
  for (const k of ['approved', 'damage', 'payable', 'paid', 'outstanding', 'due']) settlement[k] = round2(settlement[k]);

  // ---- Top transporters (booked, non-cancelled period trips) ----------------------
  const byTransporter = new Map();
  for (const r of inPeriod) {
    const state = tripState(r);
    if (!state || !r.transporterName) continue;
    const t = byTransporter.get(r.transporterName) || { name: r.transporterName, trips: 0, delivered: 0, value: 0 };
    t.trips += 1;
    if (state === 'delivered') t.delivered += 1;
    t.value += Number(r.approvedRate || 0) - Number(r.damageAmount || 0);
    byTransporter.set(r.transporterName, t);
  }
  const topTransporters = [...byTransporter.values()]
    .sort((a, b) => b.trips - a.trips || b.value - a.value || a.name.localeCompare(b.name))
    .slice(0, 5)
    .map((t) => ({ ...t, value: round2(t.value) }));

  // ---- Activity: period requirements by creation date, in 8 equal buckets ----------
  // Series feed the card sparklines (requirements created, and their current trip state).
  const BUCKETS = 8;
  const now = Date.now();
  const startMs = from
    ? from.getTime()
    : inPeriod.reduce((min, r) => Math.min(min, new Date(r.createdAt).getTime()), now);
  const span = Math.max(now - startMs, 1);
  const activity = Array.from({ length: BUCKETS }, (_, i) => ({
    from: new Date(startMs + (span * i) / BUCKETS),
    requirements: 0,
    inTransit: 0,
    delivered: 0,
    delayed: 0,
  }));
  for (const r of inPeriod) {
    const i = Math.min(BUCKETS - 1, Math.max(0, Math.floor(((new Date(r.createdAt).getTime() - startMs) / span) * BUCKETS)));
    const b = activity[i];
    b.requirements += 1;
    const s = tripState(r);
    if (s === 'in_transit') b.inTransit += 1;
    else if (s === 'delivered') b.delivered += 1;
    else if (s === 'delayed') b.delayed += 1;
  }

  // ---- Alerts: what needs attention now (every open requirement) -----------------
  const [[bank]] = await pool.query("SELECT COUNT(*) AS n FROM transporters WHERE bank_status = 'pending'");
  // The booked / approved transporter said on WhatsApp they can't do the trip (after the latest booking).
  const [backedOut] = await pool.query(
    `SELECT DISTINCT r.requirement_no AS no FROM requirements r
       JOIN requirement_history h ON h.requirement_id = r.id AND h.action = 'agent_backed_out'
       LEFT JOIN requirement_bookings b ON b.requirement_id = r.id
      WHERE r.status = 'open' AND r.current_stage IN (5, 6) AND (b.booked_at IS NULL OR h.created_at > b.booked_at)
        -- at Booking: only while that trip chat is still closed (they may have come back with the details)
        AND (r.current_stage = 6 OR EXISTS (SELECT 1 FROM agent_contacts c WHERE c.requirement_id = r.id
              AND c.purpose = 'trip_details' AND c.status = 'declined'))
      ORDER BY r.requirement_no`
  );
  // Waiting at Booking for truck details the agent can no longer chase on WhatsApp (reminders used up).
  const [stuckTrips] = await pool.query(
    `SELECT DISTINCT r.requirement_no AS no FROM requirements r
       JOIN agent_contacts c ON c.requirement_id = r.id AND c.purpose = 'trip_details'
      WHERE r.status = 'open' AND r.current_stage = 5 AND c.status = 'waiting'
        AND c.reminders_sent >= ? AND c.last_asked_at <= UTC_TIMESTAMP() - INTERVAL ? MINUTE
      ORDER BY r.requirement_no`,
    [agentConfig.maxReminders, agentConfig.tripReminderAfterMinutes]
  );
  // Reminder calls that could not be placed in the last day (wrong number, calling company down, no balance).
  const [failedCalls] = await pool.query(
    `SELECT t.name, MAX(k.note) AS note FROM agent_calls k JOIN transporters t ON t.id = k.transporter_id
      WHERE k.status = 'failed' AND k.created_at > UTC_TIMESTAMP() - INTERVAL 1 DAY GROUP BY t.id, t.name ORDER BY t.name`
  );
  const atStage = (no) => open.filter((r) => r.stage === no);
  const overdue = open.filter((r) => tripState(r) === 'delayed');
  const awaitingPayment = atStage(8);
  const payable = awaitingPayment.reduce((s, r) => s + Number(r.approvedRate || 0) - Number(r.damageAmount || 0), 0);

  // Loading date already gone (in the company's time zone) and still no vehicle booked.
  const today = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const pastLoading = open.filter((r) => !r.booked && r.loadingDate && r.loadingDate < today);

  const alerts = [
    backedOut.length && {
      id: 'backed_out',
      tone: 'danger',
      title: `${plural(backedOut.length, 'transporter', 'transporters')} can't do the trip`,
      detail: `${backedOut.map((x) => x.no).slice(0, 3).join(', ')} – said so on WhatsApp; call them or choose another transporter`,
      to: '/requirements',
    },
    stuckTrips.length && {
      id: 'trip_details',
      tone: 'warning',
      title: `${plural(stuckTrips.length, 'booking', 'bookings')} missing truck details`,
      detail: `${stuckTrips.map((x) => x.no).slice(0, 3).join(', ')} – no answer after the WhatsApp reminders; call the transporter`,
      to: '/requirements',
    },
    failedCalls.length && {
      id: 'failed_calls',
      tone: 'warning',
      title: `Reminder calls failed for ${plural(failedCalls.length, 'transporter', 'transporters')}`,
      detail: `${failedCalls.map((x) => x.name).slice(0, 3).join(', ')} – ${failedCalls[0].note}`,
      to: '/settings?tab=calls',
    },
    pastLoading.length && {
      id: 'past_loading',
      tone: 'danger',
      title: `${plural(pastLoading.length, 'requirement', 'requirements')} past the loading date with no vehicle`,
      detail: `Oldest: ${pastLoading.map((r) => r.requirementNo).sort().slice(0, 3).join(', ')} – loading date passed, vehicle not booked yet`,
      to: '/requirements',
    },
    overdue.length && {
      id: 'delayed',
      tone: 'danger',
      title: `${plural(overdue.length, 'vehicle', 'vehicles')} not reported on time`,
      detail: `Not loaded more than ${delayMinutes} minutes after the expected reporting time`,
      to: '/requirements?stage=6',
    },
    atStage(7).length && {
      id: 'pod',
      tone: 'warning',
      title: `${plural(atStage(7).length, 'trip', 'trips')} waiting for POD`,
      detail: 'Unloaded – delivery proof not verified yet',
      to: '/requirements?stage=7',
    },
    atStage(4).length && {
      id: 'rates',
      tone: 'info',
      title: `${plural(atStage(4).length, 'rate', 'rates')} waiting for approval`,
      detail: 'Quotations received – final rate not approved yet',
      to: '/requirements?stage=4',
    },
    awaitingPayment.length && {
      id: 'payments',
      tone: 'info',
      title: `${plural(awaitingPayment.length, 'payment', 'payments')} due`,
      detail: `POD verified – ${money(round2(payable))} to pay in total`,
      to: '/requirements?stage=8',
    },
    atStage(3).length && {
      id: 'quotes',
      tone: 'info',
      title: `${plural(atStage(3).length, 'enquiry', 'enquiries')} waiting for quotations`,
      detail: 'Sent to transporters – no quotation recorded yet',
      to: '/requirements?stage=3',
    },
    Number(bank.n) && {
      id: 'bank',
      tone: 'warning',
      title: `${plural(Number(bank.n), 'transporter', 'transporters')} with bank details to approve`,
      detail: 'Needs a second person’s approval before payments can use them',
      to: '/transporters',
    },
  ].filter(Boolean);

  return {
    period: { value: chosen, label: periodDef.label, from },
    periodOptions: PERIODS,
    lateAfterMinutes: delayMinutes,
    generatedAt: new Date(),
    kpis,
    tripStatus,
    requirementsByStage: byStage,
    recentRequirements,
    alerts,
    settlement,
    topTransporters,
    activity,
  };
}
