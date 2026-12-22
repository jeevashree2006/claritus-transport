/**
 * Daily requirements report: every day at the time in Settings > Daily report, a PDF of the requirements
 * created that day, with the stage each is at, goes to the MD's WhatsApp number.
 *
 * sendDailyReportIfDue() is a step of the AI agent's worker, so only one server sends it. The day and time are
 * in the business time zone (Settings > General). If the server was down at that time, the report goes when it
 * is back, the same day. Each day is recorded in daily_reports.
 */
import { pool } from '../../config/db.js';
import { logger } from '../../utils/logger.js';
import { dayRange } from '../../utils/period.js';
import { WhatsAppError, last10, sendDocument } from '../agent/whatsapp.client.js';
import { recordAudit } from '../audit-logs/audit-logs.service.js';
import { STAGES, STAGE_CLOSED } from '../requirements/requirements.stages.js';
import { getSection, getSetting } from '../settings/settings.service.js';
import { buildReportPdf } from './daily-report.pdf.js';

const CHECK_EVERY_MS = 30 * 1000;
const MAX_ATTEMPTS = 4;
const RETRY_MINUTES = 5;
const STUCK_MINUTES = 10; // the server stopped in the middle of sending

const capitalize = (text) => text.charAt(0).toUpperCase() + text.slice(1);

/** 'open' | 'closed' | 'cancelled' */
const stateOf = (r) => (r.status === 'cancelled' ? 'cancelled' : r.status === 'closed' || r.current_stage >= STAGE_CLOSED ? 'closed' : 'open');

function stageOf(r) {
  const state = stateOf(r);
  if (state !== 'open') return { state, stage: state === 'closed' ? 'Completed' : 'Cancelled', step: '' };
  return { state, stage: STAGES.find((s) => s.no === r.current_stage)?.label || 'Unknown', step: `Stage ${r.current_stage} of ${STAGES.length}` };
}

/** Everything in the report for the business day that contains `now`. */
export async function collectReport(now = new Date()) {
  const timeZone = await getSetting('general.timeZone');
  const { from, date } = dayRange(timeZone, now);
  const [rows] = await pool.query(
    `SELECT r.requirement_no, r.material, r.quantity_tonnes, r.current_stage, r.status, r.created_at, r.loading_date,
            fl.name AS from_name, tl.name AS to_name, vt.name AS vehicle_type,
            COALESCE(bt.name, rt.name) AS transporter, bk.vehicle_no, ra.approved_rate,
            h.message AS last_message, h.created_at AS last_at
       FROM requirements r
       LEFT JOIN requirement_history h
              ON h.id = (SELECT MAX(x.id) FROM requirement_history x WHERE x.requirement_id = r.id AND x.created_at <= ?)
       JOIN locations fl     ON fl.id = r.from_location_id
       JOIN locations tl     ON tl.id = r.to_location_id
       JOIN vehicle_types vt ON vt.id = r.vehicle_type_id
       LEFT JOIN requirement_rate_approvals ra ON ra.requirement_id = r.id
       LEFT JOIN transporters rt ON rt.id = ra.transporter_id
       LEFT JOIN requirement_bookings bk ON bk.requirement_id = r.id
       LEFT JOIN transporters bt ON bt.id = bk.transporter_id
      WHERE r.created_at >= ? AND r.created_at <= ?
      ORDER BY r.id`,
    [now, from, now]
  );

  const time = (d) => new Intl.DateTimeFormat('en-IN', { timeZone, hour: 'numeric', minute: '2-digit', hour12: true }).format(d);
  const dayLabel = (d, zone) => new Intl.DateTimeFormat('en-GB', { timeZone: zone, day: '2-digit', month: 'short', year: 'numeric' }).format(d);
  const byStage = {};
  const totals = { all: rows.length, open: 0, closed: 0, cancelled: 0 };
  for (const r of rows) {
    const state = stateOf(r);
    totals[state] += 1;
    if (state === 'open') byStage[r.current_stage] = (byStage[r.current_stage] || 0) + 1;
  }
  return {
    date,
    dateLabel: dayLabel(now, timeZone),
    timeLabel: time(now),
    totals,
    byStage,
    rows: rows.map((r) => ({
      requirementNo: r.requirement_no,
      from: r.from_name,
      to: r.to_name,
      material: capitalize(r.material),
      quantity: `${Number(r.quantity_tonnes)} t`,
      vehicleType: r.vehicle_type,
      loadingDate: r.loading_date ? dayLabel(r.loading_date, 'UTC') : '', // a DATE is read as UTC midnight
      transporter: r.transporter,
      vehicleNo: r.vehicle_no,
      rate: r.approved_rate === null ? '' : Number(r.approved_rate).toLocaleString('en-IN', { maximumFractionDigits: 0 }),
      ...stageOf(r),
      update: capitalize((r.last_message || '').replace(/^AI agent:\s*/, '')),
      updateTime: r.last_at ? time(r.last_at) : '',
    })),
  };
}

/** Takes today's report for this number. Returns its row, or null when it is done, being sent or waiting to retry. */
async function claim(date, phone) {
  const [added] = await pool.query('INSERT IGNORE INTO daily_reports (report_date, phone) VALUES (?, ?)', [date, phone]);
  if (!added.affectedRows) {
    const [again] = await pool.query(
      `UPDATE daily_reports SET status = 'sending', attempts = attempts + 1, status_at = NOW()
        WHERE report_date = ? AND phone = ? AND attempts < ?
          AND ((status = 'retry' AND status_at <= NOW() - INTERVAL ? MINUTE)
            OR (status = 'sending' AND status_at <= NOW() - INTERVAL ? MINUTE))`,
      [date, phone, MAX_ATTEMPTS, RETRY_MINUTES, STUCK_MINUTES]
    );
    if (!again.affectedRows) return null;
  }
  const [[row]] = await pool.query('SELECT id, attempts FROM daily_reports WHERE report_date = ? AND phone = ?', [date, phone]);
  return row;
}

/** The result of each day's report is in the audit log, where the admin can see a failure. */
const logResult = (date, action, summary) =>
  recordAudit({ user: { name: 'Daily report' }, module: 'settings', action, summary, recordType: 'daily_report', recordId: date, recordLabel: `Report of ${date}` });

let lastCheck = 0;

/** Worker step: sends today's report once the set time has passed. `now` is for tests. */
export async function sendDailyReportIfDue(now = null) {
  if (!now && Date.now() - lastCheck < CHECK_EVERY_MS) return;
  lastCheck = Date.now();
  const at = now || new Date();

  const { mobile, time } = await getSection('dailyReport');
  if (!mobile) return; // no number: the report is off
  const { date, clock } = dayRange(await getSetting('general.timeZone'), at);
  if (clock < time) return;

  const phone = last10(mobile);
  const job = await claim(date, phone);
  if (!job) return;
  try {
    const report = await collectReport(at);
    const pdf = await buildReportPdf(report);
    const { all, open, closed } = report.totals;
    const sent = await sendDocument({
      to: phone,
      buffer: pdf,
      fileName: `Requirements-${date}.pdf`,
      caption: `Daily requirements report, ${report.dateLabel}\nRequirements today: ${all} · In progress: ${open} · Completed: ${closed}`,
      templateKind: 'daily_report',
      templateParams: [report.dateLabel, all, open, closed],
    });
    await pool.query(
      "UPDATE daily_reports SET status = 'sent', requirement_count = ?, wa_message_id = ?, last_error = NULL, status_at = NOW() WHERE id = ?",
      [all, sent.id, job.id]
    );
    await logResult(date, 'report_sent', `Daily report sent on WhatsApp to the number ending ${phone.slice(-4)}: ${all} requirement(s)`);
    logger.info(`[daily-report] ${date}: ${all} requirement(s) sent to the number ending ${phone.slice(-4)}${sent.testMode ? ' (test mode)' : ''}.`);
  } catch (error) {
    const retry = (error instanceof WhatsAppError ? error.retryable : true) && job.attempts < MAX_ATTEMPTS;
    await pool.query('UPDATE daily_reports SET status = ?, last_error = ?, status_at = NOW() WHERE id = ?', [
      retry ? 'retry' : 'failed',
      String(error.message).slice(0, 300),
      job.id,
    ]);
    if (!retry) await logResult(date, 'report_failed', `Daily report not sent: ${error.message}`);
    logger.error(`[daily-report] ${date} was not sent${retry ? ', trying again soon' : ''}: ${error.message}`);
  }
}

const RANK = { sent: 1, delivered: 2, read: 3 };

/** Delivery receipt from WhatsApp for a report. */
export async function applyReportStatus({ id, status, error }) {
  const [[row]] = await pool.query("SELECT id, status, DATE_FORMAT(report_date, '%Y-%m-%d') AS date FROM daily_reports WHERE wa_message_id = ?", [id]);
  if (!row) return;
  if (status === 'failed') {
    const reason = String(error || 'WhatsApp could not deliver the report').slice(0, 300);
    await pool.query("UPDATE daily_reports SET status = 'failed', last_error = ?, status_at = NOW() WHERE id = ?", [reason, row.id]);
    if (row.status !== 'failed') await logResult(row.date, 'report_failed', `Daily report not delivered: ${reason}`);
    logger.error(`[daily-report] WhatsApp did not deliver the report: ${reason}`);
  } else if (RANK[status] > (RANK[row.status] ?? 99)) {
    await pool.query('UPDATE daily_reports SET status = ?, status_at = NOW() WHERE id = ?', [status, row.id]);
  }
}
