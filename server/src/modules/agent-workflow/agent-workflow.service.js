/**
 * Agent workflow (read only): every requirement with what the AI agent has done for it, and for one
 * requirement the full workflow - the eight steps, what the agent and people did at each, who was
 * asked, and every WhatsApp message in and out. Nothing here changes data.
 */
import { pool } from '../../config/db.js';
import { AppError } from '../../utils/AppError.js';
import { callsFor } from '../agent/agent.calls.js';
import { STAGES } from '../requirements/requirements.stages.js';

// Who does the work at each step, and what the agent does there.
const STEP_ROLES = {
  1: { owner: 'you', agent: 'Starts the enquiry as soon as the requirement is saved.' },
  2: { owner: 'agent', agent: 'Picks transporters from past trips and sends the WhatsApp enquiry.' },
  3: { owner: 'transporter', agent: 'Reads each reply, ranks the rates, reminds anyone silent and saves the quotations.' },
  4: { owner: 'you', agent: 'Checks each transporter’s record. A person approves the rate.' },
  5: { owner: 'transporter', agent: 'Asks for vehicle and driver details, chases what is missing and books the vehicle.' },
  6: { owner: 'you', agent: 'Asks for the POD when the trip reaches delivery.' },
  7: { owner: 'mix', agent: 'Reads the POD photo or PDF and checks it against the trip. A person verifies it.' },
  8: { owner: 'you', agent: 'Prepares the settlement. A person gives the final approval and records the payment.' },
};

const RUN_LABELS = {
  enquiry_sent: 'Enquiry sent',
  manual: 'Handled by hand',
  skipped: 'Before the agent',
  no_transporter: 'No transporter',
  failed: 'Failed',
};

// DATE columns come back as Date objects at local midnight (or as strings): send 'YYYY-MM-DD'.
const pad2 = (v) => String(v).padStart(2, '0');
const ymd = (d) =>
  !d ? null : d instanceof Date ? `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}` : String(d).slice(0, 10); // pool timezone is UTC
const n = (v) => (v === null || v === undefined ? null : Number(v));
const stageLabel = (no) => (no > 8 ? 'Closed' : STAGES.find((s) => s.no === no)?.label || '');

/** All requirements with a one-line summary of the agent's work. status: open | closed | cancelled | all */
export async function listWorkflows(status = 'all') {
  const where = ['open', 'closed', 'cancelled'].includes(status) ? `WHERE r.status = '${status}'` : '';
  const [rows] = await pool.query(
    `SELECT r.id, r.requirement_no, r.material, r.quantity_tonnes, r.loading_date, r.current_stage, r.status, r.created_at,
            lf.name AS from_name, lt.name AS to_name, vt.name AS vehicle,
            ar.status AS run_status,
            (SELECT COUNT(*) FROM agent_contacts c WHERE c.requirement_id = r.id AND c.purpose = 'quote') AS asked,
            (SELECT COUNT(*) FROM agent_contacts c WHERE c.requirement_id = r.id AND c.purpose = 'quote' AND c.replied_at IS NOT NULL) AS replied,
            (SELECT MIN(c.quote_amount) FROM agent_contacts c WHERE c.requirement_id = r.id AND c.purpose = 'quote') AS lowest,
            (SELECT COUNT(*) FROM agent_messages m WHERE m.requirement_id = r.id) AS messages,
            (SELECT COUNT(*) FROM agent_messages m WHERE m.requirement_id = r.id AND m.direction = 'out' AND m.status = 'failed') AS failed,
            (SELECT MAX(m.created_at) FROM agent_messages m WHERE m.requirement_id = r.id) AS last_message_at,
            ra.approved_rate, ta.name AS approved_transporter
       FROM requirements r
       JOIN locations lf ON lf.id = r.from_location_id
       JOIN locations lt ON lt.id = r.to_location_id
       JOIN vehicle_types vt ON vt.id = r.vehicle_type_id
       LEFT JOIN agent_runs ar ON ar.requirement_id = r.id
       LEFT JOIN requirement_rate_approvals ra ON ra.requirement_id = r.id
       LEFT JOIN transporters ta ON ta.id = ra.transporter_id
       ${where}
      ORDER BY r.id DESC`
  );
  const [counts] = await pool.query(
    `SELECT COUNT(*) AS all_count, SUM(status = 'open') AS open_count, SUM(status = 'closed') AS closed_count,
            SUM(status = 'cancelled') AS cancelled_count FROM requirements`
  );
  return {
    counts: {
      all: n(counts[0].all_count) || 0,
      open: n(counts[0].open_count) || 0,
      closed: n(counts[0].closed_count) || 0,
      cancelled: n(counts[0].cancelled_count) || 0,
    },
    items: rows.map((r) => ({
      requirementNo: r.requirement_no,
      route: `${r.from_name} → ${r.to_name}`,
      material: r.material,
      quantityTonnes: n(r.quantity_tonnes),
      vehicle: r.vehicle,
      loadingDate: ymd(r.loading_date),
      stage: r.current_stage,
      stageLabel: stageLabel(r.current_stage),
      status: r.status,
      createdAt: r.created_at,
      agent: r.run_status ? { status: r.run_status, label: RUN_LABELS[r.run_status] || r.run_status } : null,
      asked: n(r.asked),
      replied: n(r.replied),
      lowestQuote: n(r.lowest),
      approved: r.approved_rate ? { transporter: r.approved_transporter, rate: n(r.approved_rate) } : null,
      messages: n(r.messages),
      failedMessages: n(r.failed),
      lastMessageAt: r.last_message_at,
    })),
  };
}

/** One requirement's full agent workflow. ref = 'REQ-0001' or numeric id. `withCalls`: include the reminder calls (admin only). */
export async function getWorkflow(ref, { withCalls = false } = {}) {
  const byNo = /^REQ-\d+$/i.test(String(ref));
  const [rows] = await pool.query(
    `SELECT r.*, lf.name AS from_name, lt.name AS to_name, vt.name AS vehicle, u.name AS created_by_name
       FROM requirements r
       JOIN locations lf ON lf.id = r.from_location_id
       JOIN locations lt ON lt.id = r.to_location_id
       JOIN vehicle_types vt ON vt.id = r.vehicle_type_id
       LEFT JOIN users u ON u.id = r.created_by
      WHERE ${byNo ? 'r.requirement_no = ?' : 'r.id = ?'} LIMIT 1`,
    [byNo ? String(ref).toUpperCase() : /^\d+$/.test(String(ref)) ? Number(ref) : 0]
  );
  const r = rows[0];
  if (!r) throw new AppError('Requirement not found.', 404);

  const [[runs], [history], [contacts], [messages], [docs]] = await Promise.all([
    pool.query('SELECT status, basis, note, created_at FROM agent_runs WHERE requirement_id = ?', [r.id]),
    pool.query(
      `SELECT h.stage, h.action, h.message, h.created_at, u.name AS by_name
         FROM requirement_history h LEFT JOIN users u ON u.id = h.created_by
        WHERE h.requirement_id = ? ORDER BY h.created_at, h.id`,
      [r.id]
    ),
    pool.query(
      `SELECT c.*, t.name FROM agent_contacts c JOIN transporters t ON t.id = c.transporter_id
        WHERE c.requirement_id = ? ORDER BY c.purpose, c.pick_order, c.id`,
      [r.id]
    ),
    pool.query(
      `SELECT m.id, m.direction, m.kind, m.body, m.status, m.last_error, m.created_at, t.name AS transporter
         FROM agent_messages m LEFT JOIN transporters t ON t.id = m.transporter_id
        WHERE m.requirement_id = ? ORDER BY m.id`,
      [r.id]
    ),
    pool.query(
      `SELECT d.file_name, d.source, d.ai_status, d.ai_verdict, d.review_status, d.review_note, d.uploaded_at
         FROM agent_documents d WHERE d.requirement_id = ? ORDER BY d.id`,
      [r.id]
    ),
  ]);

  // Closed = every step done. Cancelled = stopped where it was: the steps from there on were never done.
  const current = r.status === 'closed' ? 9 : r.current_stage;
  const cancelled = r.status === 'cancelled';
  // History rows with no user were written by the AI agent.
  const steps = STAGES.map((s) => ({
    no: s.no,
    label: s.label,
    state: s.no < current ? 'done' : s.no === current && !cancelled ? 'current' : 'upcoming',
    owner: STEP_ROLES[s.no].owner,
    agentRole: STEP_ROLES[s.no].agent,
    events: history
      .filter((h) => h.stage === s.no)
      .map((h) => {
        const agent = !h.by_name;
        return { at: h.created_at, by: agent ? 'AI agent' : h.by_name, agent, text: h.message.replace(/^AI agent:\s*/, '') };
      }),
  }));

  const quote = contacts.filter((c) => c.purpose === 'quote');
  const trip = contacts.find((c) => c.purpose === 'trip_details') || null;
  const run = runs[0] || null;

  return {
    requirement: {
      requirementNo: r.requirement_no,
      route: `${r.from_name} → ${r.to_name}`,
      distanceKm: n(r.distance_km),
      material: r.material,
      quantityTonnes: n(r.quantity_tonnes),
      vehicle: r.vehicle,
      loadingDate: ymd(r.loading_date),
      deliveryDate: ymd(r.delivery_date),
      stage: r.current_stage,
      stageLabel: cancelled ? 'Cancelled' : stageLabel(current),
      status: r.status,
      createdAt: r.created_at,
      createdBy: r.created_by_name,
    },
    agent: run ? { status: run.status, label: RUN_LABELS[run.status] || run.status, basis: run.basis, note: run.note, at: run.created_at } : null,
    steps,
    transporters: quote.map((c) => ({
      name: c.name,
      reason: c.reason,
      status: c.status,
      quote: n(c.quote_amount),
      summary: c.reply_summary,
      askedAt: c.last_asked_at,
      repliedAt: c.replied_at,
      reminders: c.reminders_sent,
    })),
    tripDetails: trip
      ? {
          name: trip.name,
          status: trip.status,
          vehicleNo: trip.vehicle_no,
          driverName: trip.driver_name,
          driverMobile: trip.driver_mobile,
          repliedAt: trip.replied_at,
          reminders: trip.reminders_sent,
        }
      : null,
    documents: docs.map((d) => ({
      fileName: d.file_name,
      source: d.source,
      aiStatus: d.ai_status,
      verdict: d.ai_verdict,
      review: d.review_status,
      reviewNote: d.review_note,
      at: d.uploaded_at,
    })),
    calls: withCalls ? await callsFor(r.id) : null,
    messages: messages.map((m) => ({
      id: m.id,
      direction: m.direction,
      kind: m.kind,
      transporter: m.transporter,
      body: m.body,
      status: m.status,
      error: m.last_error,
      at: m.created_at,
    })),
  };
}
