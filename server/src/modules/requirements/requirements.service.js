/**
 * Requirements data access. All SQL uses ? placeholders.
 * Every stage action runs in a transaction, locks the requirement row, checks the
 * requirement is at the expected stage, saves the stage data, moves the stage on
 * and writes a history entry.
 */
import { pool } from '../../config/db.js';
import { AppError } from '../../utils/AppError.js';
import { geocodePlace } from '../../utils/geocode.js';
import { STAGE, STAGE_CLOSED, STAGES } from './requirements.stages.js';
import { chargeRules, computeSettlement, getChargeConfig, loadSettlement } from './requirements.settlement.js';

export const MILESTONES = Object.freeze([
  { key: 'loaded', label: 'Loaded' },
  { key: 'departed', label: 'Departed' },
  { key: 'reached', label: 'Reached destination' },
  { key: 'unloaded', label: 'Unloaded' },
]);

/* ---------------------------------------------------------------- helpers */

const money = (n) => `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const num = (v) => (v === null || v === undefined ? null : Number(v));
const stageLabel = (no) => STAGES.find((s) => s.no === no)?.label || (no >= STAGE_CLOSED ? 'Closed' : `stage ${no}`);

/**
 * Road distance estimate from coordinates (great-circle x 1.22 road factor).
 * Placeholder until a routing service is chosen (FRD FR-TR-011, TBC).
 */
function estimateKm(a, b) {
  const rad = (x) => (Number(x) * Math.PI) / 180;
  const dLat = rad(b.latitude) - rad(a.latitude);
  const dLng = rad(b.longitude) - rad(a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * 6371 * Math.asin(Math.sqrt(h)) * 1.22);
}

async function findActiveLocations(conn, ids) {
  const [rows] = await conn.query(
    'SELECT id, name, latitude, longitude FROM locations WHERE id IN (?) AND is_active = 1',
    [ids]
  );
  return new Map(rows.map((r) => [r.id, r]));
}

const refWhere = (ref) => {
  const byNo = /^REQ-\d+$/i.test(String(ref));
  return { sql: byNo ? 'r.requirement_no = ?' : 'r.id = ?', param: byNo ? String(ref).toUpperCase() : /^\d+$/.test(String(ref)) ? Number(ref) : 0 };
};

async function addHistory(conn, requirementId, stage, action, message, userId) {
  await conn.query(
    'INSERT INTO requirement_history (requirement_id, stage, action, message, created_by) VALUES (?, ?, ?, ?, ?)',
    [requirementId, stage, action, String(message).slice(0, 500), userId] // column is VARCHAR(500)
  );
}

async function setStage(conn, requirementId, stage, status = 'open') {
  await conn.query('UPDATE requirements SET current_stage = ?, status = ? WHERE id = ?', [stage, status, requirementId]);
}

/** Runs one stage action safely; returns the refreshed requirement. */
async function runStage(ref, expectedStage, work) {
  const conn = await pool.getConnection();
  let id;
  try {
    await conn.beginTransaction();
    const where = refWhere(ref);
    const [rows] = await conn.query(
      `SELECT r.id, r.requirement_no, r.current_stage, r.status, r.from_location_id, r.to_location_id
         FROM requirements r WHERE ${where.sql} FOR UPDATE`,
      [where.param]
    );
    const req = rows[0];
    if (!req) throw new AppError('Requirement not found.', 404);
    if (req.status !== 'open') throw new AppError('This requirement is already closed.', 409);
    if (req.current_stage !== expectedStage) {
      throw new AppError(
        `This requirement is at ${stageLabel(req.current_stage)}, not ${stageLabel(expectedStage)}. Reload the page.`,
        409
      );
    }
    id = req.id;
    await work(conn, req);
    await conn.commit();
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
  return getRequirement(id);
}

/**
 * Cancels an open requirement (wrong entry, order called off, no truck found...). Not once a payment
 * is recorded. The WhatsApp agent stops: open conversations are closed and messages not sent yet are
 * dropped. Nobody is messaged automatically - a booked transporter has to be told by phone.
 * Returns { requirement, bookedTransporter } (name, or null when nothing was booked).
 */
export async function cancelRequirement(ref, { reason }, userId) {
  const conn = await pool.getConnection();
  let id;
  let bookedTransporter = null;
  try {
    await conn.beginTransaction();
    const where = refWhere(ref);
    const [[req]] = await conn.query(
      `SELECT r.id, r.current_stage, r.status FROM requirements r WHERE ${where.sql} FOR UPDATE`,
      [where.param]
    );
    if (!req) throw new AppError('Requirement not found.', 404);
    if (req.status === 'cancelled') throw new AppError('This requirement is already cancelled.', 409);
    if (req.status !== 'open') throw new AppError('This requirement is already closed.', 409);
    const [[paid]] = await conn.query('SELECT COUNT(*) AS n FROM requirement_payments WHERE requirement_id = ?', [req.id]);
    if (Number(paid.n)) throw new AppError('A payment is already recorded for this requirement, so it can’t be cancelled.', 409);
    id = req.id;

    await conn.query("UPDATE requirements SET status = 'cancelled' WHERE id = ?", [req.id]);
    await addHistory(conn, req.id, req.current_stage, 'cancelled', `Requirement cancelled: ${reason}`, userId);
    // Stop the WhatsApp agent for this requirement.
    await conn.query(
      "UPDATE agent_contacts SET status = 'closed', step = 'done' WHERE requirement_id = ? AND status IN ('waiting', 'replied')",
      [req.id]
    );
    await conn.query(
      `UPDATE agent_messages SET status = 'failed', last_error = 'Not sent: the requirement was cancelled', next_attempt_at = NULL, status_at = NOW()
        WHERE requirement_id = ? AND direction = 'out' AND status = 'queued'`,
      [req.id]
    );
    const [[booked]] = await conn.query(
      `SELECT t.name FROM requirement_bookings b JOIN transporters t ON t.id = b.transporter_id WHERE b.requirement_id = ?`,
      [req.id]
    );
    bookedTransporter = booked?.name || null;
    await conn.commit();
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
  return { requirement: await getRequirement(id), bookedTransporter };
}

/* ---------------------------------------------------------------- shapes */

const LIST_COLUMNS = `
  r.id, r.requirement_no, r.sales_order_ref,
  r.from_location_id, fl.name AS from_name,
  r.to_location_id,   tl.name AS to_name,
  r.distance_km, r.material, r.quantity_tonnes,
  r.vehicle_type_id, vt.name AS vehicle_name, vt.capacity_tonnes AS vehicle_capacity,
  DATE_FORMAT(r.loading_date, '%Y-%m-%d')  AS loading_date,
  DATE_FORMAT(r.delivery_date, '%Y-%m-%d') AS delivery_date,
  r.current_stage, r.status, r.created_at, r.updated_at,
  cu.name AS created_by_name, co.name AS coordinator_name,
  bk.vehicle_no AS vehicle_no, tr.name AS transporter_name
`;

const LIST_JOINS = `
  FROM requirements r
  JOIN locations fl     ON fl.id = r.from_location_id
  JOIN locations tl     ON tl.id = r.to_location_id
  JOIN vehicle_types vt ON vt.id = r.vehicle_type_id
  JOIN users cu         ON cu.id = r.created_by
  LEFT JOIN users co    ON co.id = r.coordinator_id
  LEFT JOIN requirement_rate_approvals ra ON ra.requirement_id = r.id
  LEFT JOIN transporters tr ON tr.id = ra.transporter_id
  LEFT JOIN requirement_bookings bk ON bk.requirement_id = r.id
`;

function toRequirement(row) {
  return {
    id: row.id,
    requirementNo: row.requirement_no,
    salesOrderRef: row.sales_order_ref,
    from: { id: row.from_location_id, name: row.from_name },
    to: { id: row.to_location_id, name: row.to_name },
    distanceKm: row.distance_km,
    material: row.material,
    quantityTonnes: Number(row.quantity_tonnes),
    vehicleType: { id: row.vehicle_type_id, name: row.vehicle_name, capacityTonnes: Number(row.vehicle_capacity) },
    loadingDate: row.loading_date,
    deliveryDate: row.delivery_date,
    currentStage: row.current_stage,
    status: row.status,
    createdBy: row.created_by_name,
    coordinator: row.coordinator_name,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastUpdate: row.last_message ? { message: row.last_message, at: row.last_at } : null,
    vehicleNo: row.vehicle_no || null, // once booked (for search)
    transporterName: row.transporter_name || null, // once the rate is approved (for search)
  };
}

/* ---------------------------------------------------------------- lookups */

export async function getLookups() {
  const [locations] = await pool.query('SELECT id, name, state, role, region FROM locations WHERE is_active = 1 ORDER BY name');
  const [vehicleTypes] = await pool.query(
    'SELECT id, name, capacity_tonnes AS capacityTonnes FROM vehicle_types WHERE is_active = 1 ORDER BY sort_order, name'
  );
  const [transporters] = await pool.query(
    'SELECT id, name, city, contact_person AS contactPerson, whatsapp FROM transporters WHERE is_active = 1 ORDER BY name'
  );
  return {
    locations,
    vehicleTypes: vehicleTypes.map((v) => ({ ...v, capacityTonnes: Number(v.capacityTonnes) })),
    transporters,
  };
}

const hasPosition = (l) => l && l.latitude !== null && l.longitude !== null;

const notFoundMessage = (name) =>
  `We couldn't find "${name}" on the map. Check the spelling, or add the district, for example "${name}, Kanchipuram".`;

/** A listed location without a map position gets one from the map (and keeps it). */
async function withPosition(db, l) {
  if (!l || hasPosition(l)) return l;
  const g = await geocodePlace(l.name);
  if (!g) return l;
  await db.query('UPDATE locations SET latitude = ?, longitude = ?, state = COALESCE(state, ?) WHERE id = ?', [g.latitude, g.longitude, g.state, l.id]);
  return { ...l, latitude: g.latitude, longitude: g.longitude };
}

/** A location for the distance preview: by id from the list, or by name (found on the map, not saved). */
async function previewPlace(id, name) {
  if (id) {
    const l = (await findActiveLocations(pool, [id])).get(id);
    if (!l) throw new AppError('Choose a valid loading location and destination.', 400);
    return { ...(await withPosition(pool, l)), label: l.name };
  }
  const [rows] = await pool.query('SELECT id, name, latitude, longitude FROM locations WHERE LOWER(name) = LOWER(?) LIMIT 1', [name]);
  if (rows[0] && hasPosition(rows[0])) return { ...rows[0], label: rows[0].name };
  const g = await geocodePlace(name);
  return g ? { name, latitude: g.latitude, longitude: g.longitude, label: g.label } : { name, latitude: null, longitude: null, label: null };
}

/**
 * Distance preview for the form: two listed locations (ids) and/or "Other location" names.
 * Returns { distanceKm, method, from: { name, found }, to: { name, found } }; distanceKm is null
 * when a name could not be found on the map.
 */
export async function getDistance({ fromId = null, toId = null, fromPlace = null, toPlace = null }) {
  const [from, to] = await Promise.all([previewPlace(fromId, fromPlace), previewPlace(toId, toPlace)]);
  const side = (l) => ({ name: l.name, found: hasPosition(l) ? l.label || l.name : null });
  return {
    distanceKm: hasPosition(from) && hasPosition(to) ? estimateKm(from, to) : null,
    method: 'estimate',
    from: side(from),
    to: side(to),
  };
}

/**
 * The location for "Other location" on the form: an existing one with the same name (any case),
 * otherwise a new one placed on the map. `field` names the form field for a "not found" error.
 * Returns { id, name, latitude, longitude, added }.
 */
async function placeByName(conn, name, userId, field) {
  const [rows] = await conn.query('SELECT id, name, latitude, longitude, is_active FROM locations WHERE LOWER(name) = LOWER(?) LIMIT 1', [name]);
  if (rows[0]) {
    if (!rows[0].is_active) await conn.query('UPDATE locations SET is_active = 1 WHERE id = ?', [rows[0].id]);
    return { ...(await withPosition(conn, rows[0])), added: false };
  }
  const g = await geocodePlace(name);
  if (!g) throw new AppError(notFoundMessage(name), 400, { errors: { [field]: notFoundMessage(name) } });
  try {
    const [res] = await conn.query('INSERT INTO locations (name, state, latitude, longitude, added_by) VALUES (?, ?, ?, ?, ?)', [
      name,
      g.state,
      g.latitude,
      g.longitude,
      userId,
    ]);
    return { id: res.insertId, name, latitude: g.latitude, longitude: g.longitude, added: true };
  } catch (error) {
    if (error.code !== 'ER_DUP_ENTRY') throw error;
    // Someone added the same place a moment ago: use theirs (a locking read sees the committed row).
    const [again] = await conn.query('SELECT id, name, latitude, longitude FROM locations WHERE LOWER(name) = LOWER(?) LIMIT 1 FOR UPDATE', [name]);
    if (!again[0]) throw error;
    return { ...(await withPosition(conn, again[0])), added: false };
  }
}

/* ---------------------------------------------------------------- queries */

export async function listRequirements({ status = 'open' } = {}) {
  const where = status === 'open' ? "WHERE r.status = 'open'" : status === 'closed' ? "WHERE r.status <> 'open'" : '';

  const [rows] = await pool.query(
    `SELECT ${LIST_COLUMNS},
            (SELECT h.message    FROM requirement_history h WHERE h.requirement_id = r.id ORDER BY h.created_at DESC, h.id DESC LIMIT 1) AS last_message,
            (SELECT h.created_at FROM requirement_history h WHERE h.requirement_id = r.id ORDER BY h.created_at DESC, h.id DESC LIMIT 1) AS last_at
     ${LIST_JOINS}
     ${where}
     ORDER BY r.created_at DESC, r.id DESC`
  );

  const [countRows] = await pool.query(
    "SELECT SUM(status = 'open') AS open, SUM(status <> 'open') AS closed, COUNT(*) AS total FROM requirements"
  );
  const c = countRows[0];

  return {
    items: rows.map(toRequirement),
    counts: { open: Number(c.open || 0), closed: Number(c.closed || 0), all: Number(c.total || 0) },
  };
}

/** Full requirement with every stage's data. `ref` is REQ-0001 or the numeric id. */
export async function getRequirement(ref) {
  const where = refWhere(ref);
  const [rows] = await pool.query(`SELECT ${LIST_COLUMNS} ${LIST_JOINS} WHERE ${where.sql} LIMIT 1`, [where.param]);
  if (!rows[0]) throw new AppError('Requirement not found.', 404);
  const base = toRequirement(rows[0]);
  const id = base.id;

  const [
    [history],
    [recipients],
    [quotes],
    [approvals],
    [bookings],
    [milestoneRows],
    [deliveries],
    [payments],
    [lastRates],
  ] = await Promise.all([
    pool.query(
      `SELECT h.id, h.stage, h.action, h.message, h.created_at AS createdAt, u.name AS createdBy
         FROM requirement_history h LEFT JOIN users u ON u.id = h.created_by
        WHERE h.requirement_id = ? ORDER BY h.created_at DESC, h.id DESC`,
      [id]
    ),
    pool.query(
      `SELECT e.transporter_id AS id, t.name, t.city, t.whatsapp, e.sent_at AS sentAt, u.name AS sentBy
         FROM requirement_enquiry_recipients e
         JOIN transporters t ON t.id = e.transporter_id
         JOIN users u ON u.id = e.sent_by
        WHERE e.requirement_id = ? ORDER BY t.name`,
      [id]
    ),
    pool.query(
      `SELECT q.transporter_id AS transporterId, t.name AS transporterName, q.amount, q.received_at AS receivedAt
         FROM requirement_quotations q JOIN transporters t ON t.id = q.transporter_id
        WHERE q.requirement_id = ? ORDER BY q.amount, t.name`,
      [id]
    ),
    pool.query(
      `SELECT a.transporter_id AS transporterId, t.name AS transporterName, a.quoted_amount AS quotedAmount,
              a.approved_rate AS approvedRate, a.note, u.name AS approvedBy, a.approved_at AS approvedAt
         FROM requirement_rate_approvals a
         JOIN transporters t ON t.id = a.transporter_id
         JOIN users u ON u.id = a.approved_by
        WHERE a.requirement_id = ?`,
      [id]
    ),
    pool.query(
      `SELECT b.transporter_id AS transporterId, t.name AS transporterName, b.vehicle_no AS vehicleNo,
              b.driver_name AS driverName, b.driver_mobile AS driverMobile,
              DATE_FORMAT(b.expected_reporting_at, '%Y-%m-%dT%H:%i') AS expectedReportingAt,
              u.name AS bookedBy, b.booked_at AS bookedAt
         FROM requirement_bookings b
         JOIN transporters t ON t.id = b.transporter_id
         JOIN users u ON u.id = b.booked_by
        WHERE b.requirement_id = ?`,
      [id]
    ),
    pool.query(
      `SELECT m.milestone, m.note, m.occurred_at AS at, u.name AS recordedBy
         FROM requirement_milestones m JOIN users u ON u.id = m.recorded_by
        WHERE m.requirement_id = ?`,
      [id]
    ),
    pool.query(
      `SELECT d.pod_number AS podNumber, d.damage_amount AS damageAmount, d.damage_note AS damageNote,
              u.name AS verifiedBy, d.verified_at AS verifiedAt
         FROM requirement_deliveries d JOIN users u ON u.id = d.verified_by
        WHERE d.requirement_id = ?`,
      [id]
    ),
    pool.query(
      `SELECT p.id, p.payment_type AS type, p.amount, p.utr, u.name AS recordedBy, p.paid_at AS paidAt
         FROM requirement_payments p JOIN users u ON u.id = p.recorded_by
        WHERE p.requirement_id = ? ORDER BY p.paid_at, p.id`,
      [id]
    ),
    // Last approved rate on the same route (either direction), excluding this requirement
    pool.query(
      `SELECT a.approved_rate AS rate, r2.requirement_no AS requirementNo, a.approved_at AS at, t.name AS transporterName
         FROM requirement_rate_approvals a
         JOIN requirements r2 ON r2.id = a.requirement_id
         JOIN transporters t ON t.id = a.transporter_id
        WHERE r2.id <> ?
          AND ((r2.from_location_id = ? AND r2.to_location_id = ?) OR (r2.from_location_id = ? AND r2.to_location_id = ?))
        ORDER BY a.approved_at DESC LIMIT 1`,
      [id, base.from.id, base.to.id, base.to.id, base.from.id]
    ),
  ]);

  const approval = approvals[0]
    ? { ...approvals[0], quotedAmount: num(approvals[0].quotedAmount), approvedRate: num(approvals[0].approvedRate) }
    : null;
  const delivery = deliveries[0] ? { ...deliveries[0], damageAmount: num(deliveries[0].damageAmount) } : null;
  const paymentList = payments.map((p) => ({ ...p, amount: num(p.amount) }));

  // Settlement is plain software arithmetic (BR rule 9) - see requirements.settlement.js.
  const [[chargeRow]] = await pool.query('SELECT * FROM requirement_trip_charges WHERE requirement_id = ?', [id]);
  const tripCharges = chargeRow
    ? {
        plannedTonnes: Number(chargeRow.planned_tonnes),
        actualTonnes: Number(chargeRow.actual_tonnes),
        tarpaulinTonnes: Number(chargeRow.tarpaulin_tonnes),
        loadingCharge: Number(chargeRow.loading_charge),
        heldBalance: Number(chargeRow.held_balance),
        note: chargeRow.note,
        verifiedAt: chargeRow.verified_at,
      }
    : null;
  const paid = paymentList.reduce((sum, p) => sum + p.amount, 0);
  const advancePaid = paymentList.filter((p) => p.type === 'advance').reduce((sum, p) => sum + p.amount, 0);
  const settlement = approval
    ? {
        ...computeSettlement({
          approvedRate: approval.approvedRate,
          plannedTonnes: base.quantityTonnes,
          charges: tripCharges,
          damage: delivery?.damageAmount || 0,
          advancePaid,
          paid,
        }),
        rules: chargeRules(base.vehicleType.name, await getChargeConfig()),
      }
    : null;

  const milestones = Object.fromEntries(milestoneRows.map((m) => [m.milestone, { at: m.at, note: m.note, recordedBy: m.recordedBy }]));

  return {
    ...base,
    history,
    enquiry: recipients.length
      ? { sentAt: recipients[0].sentAt, sentBy: recipients[0].sentBy, transporters: recipients.map(({ id: tid, name, city, whatsapp }) => ({ id: tid, name, city, whatsapp })) }
      : null,
    quotations: quotes.map((q) => ({ ...q, amount: num(q.amount) })),
    rateApproval: approval,
    booking: bookings[0] || null,
    milestones,
    nextMilestone: MILESTONES.find((m) => !milestones[m.key])?.key || null,
    delivery,
    payments: paymentList,
    tripCharges,
    settlement,
    lastApprovedRate: lastRates[0] ? { ...lastRates[0], rate: num(lastRates[0].rate) } : null,
  };
}

/* ---------------------------------------------------------------- stage 1: create */

async function prewarmPlaces(input) {
  const names = [input.fromPlace, input.toPlace].filter(Boolean);
  const ids = [input.fromLocationId, input.toLocationId].filter(Boolean);
  const [known] = names.length
    ? await pool.query('SELECT LOWER(name) AS n FROM locations WHERE LOWER(name) IN (?)', [names.map((n) => n.toLowerCase())])
    : [[]];
  const [unplaced] = ids.length
    ? await pool.query('SELECT name FROM locations WHERE id IN (?) AND (latitude IS NULL OR longitude IS NULL)', [ids])
    : [[]];
  const have = new Set(known.map((k) => k.n));
  const todo = [...names.filter((n) => !have.has(n.toLowerCase())), ...unplaced.map((u) => u.name)];
  for (const n of todo) await geocodePlace(n).catch(() => null);
}

export async function createRequirement(input, userId) {
  // Map lookups are slow and queued (1 a second): do them before taking a connection and opening a
  // transaction, so a busy map service can't hold database connections. Results are cached, so the
  // lookups inside the transaction below are instant. Errors are raised again (properly) inside.
  await prewarmPlaces(input);
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    // A location from the list (id), or "Other location" by name (added to the list)
    const ids = [input.fromLocationId, input.toLocationId].filter(Boolean);
    const listed = ids.length ? await findActiveLocations(conn, ids) : new Map();
    const from = input.fromPlace
      ? await placeByName(conn, input.fromPlace, userId, 'fromPlace')
      : await withPosition(conn, listed.get(input.fromLocationId));
    const to = input.toPlace ? await placeByName(conn, input.toPlace, userId, 'toPlace') : await withPosition(conn, listed.get(input.toLocationId));
    if (!from || !to) throw new AppError('Choose a valid loading location and destination.', 400);
    if (from.id === to.id) {
      throw new AppError('Destination must be different from the loading location.', 400, { errors: { toLocationId: 'Choose a different place' } });
    }

    const [vt] = await conn.query('SELECT id, name, capacity_tonnes FROM vehicle_types WHERE id = ? AND is_active = 1', [input.vehicleTypeId]);
    if (!vt[0]) throw new AppError('Choose a valid vehicle type.', 400);
    if (Number(input.quantityTonnes) > Number(vt[0].capacity_tonnes)) {
      const msg = `The ${vt[0].name} truck carries up to ${Number(vt[0].capacity_tonnes)} t. Choose a bigger vehicle or split the load.`;
      throw new AppError(msg, 400, { errors: { quantityTonnes: msg } });
    }

    // Always estimated from the map positions (a location added from the form is placed on the map first).
    for (const [l, field] of [[from, 'fromLocationId'], [to, 'toLocationId']]) {
      if (!hasPosition(l)) throw new AppError(notFoundMessage(l.name), 400, { errors: { [field]: notFoundMessage(l.name) } });
    }
    const distanceKm = estimateKm(from, to);
    input.fromLocationId = from.id;
    input.toLocationId = to.id;

    const [result] = await conn.query(
      `INSERT INTO requirements
         (sales_order_ref, from_location_id, to_location_id, distance_km, material, quantity_tonnes,
          vehicle_type_id, loading_date, delivery_date, current_stage, status, coordinator_id, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)`,
      [
        input.salesOrderRef,
        input.fromLocationId,
        input.toLocationId,
        distanceKm,
        input.material,
        input.quantityTonnes,
        input.vehicleTypeId,
        input.loadingDate,
        input.deliveryDate,
        STAGE.ENQUIRY,
        userId,
        userId,
      ]
    );

    const requirementNo = `REQ-${String(result.insertId).padStart(4, '0')}`;
    await conn.query('UPDATE requirements SET requirement_no = ? WHERE id = ?', [requirementNo, result.insertId]);
    const added = [from, to].filter((l) => l.added).map((l) => l.name);
    await addHistory(
      conn,
      result.insertId,
      STAGE.REQUIREMENT,
      'created',
      `Requirement created: ${from.name} to ${to.name}, ${distanceKm} km` +
        (added.length ? `. New location added to the list: ${added.join(', ')}` : ''),
      userId
    );

    await conn.commit();
    return getRequirement(result.insertId);
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}

/* ---------------------------------------------------------------- stage 2: enquiry */

export function sendEnquiry(ref, { transporterIds }, userId) {
  return runStage(ref, STAGE.ENQUIRY, async (conn, req) => {
    const [found] = await conn.query('SELECT id FROM transporters WHERE id IN (?) AND is_active = 1', [transporterIds]);
    if (found.length !== transporterIds.length) throw new AppError('One of the chosen transporters is not available.', 400);

    // sent_at is set explicitly: on some databases the column has no default, and the
    // Success rate page needs it to work out each transporter's reply time.
    const sentAt = new Date();
    await conn.query(
      'INSERT INTO requirement_enquiry_recipients (requirement_id, transporter_id, sent_by, sent_at) VALUES ?',
      [transporterIds.map((tid) => [req.id, tid, userId, sentAt])]
    );
    await setStage(conn, req.id, STAGE.QUOTATIONS);
    const n = transporterIds.length;
    await addHistory(conn, req.id, STAGE.ENQUIRY, 'enquiry_sent', `Enquiry sent to ${n} transporter${n > 1 ? 's' : ''}`, userId);
  });
}

/* ---------------------------------------------------------------- stage 3: quotations */

export function recordQuotations(ref, { quotes }, userId) {
  return runStage(ref, STAGE.QUOTATIONS, async (conn, req) => {
    const [asked] = await conn.query(
      `SELECT e.transporter_id AS id, t.name FROM requirement_enquiry_recipients e
         JOIN transporters t ON t.id = e.transporter_id WHERE e.requirement_id = ?`,
      [req.id]
    );
    const askedIds = new Set(asked.map((a) => a.id));
    if (quotes.some((q) => !askedIds.has(q.transporterId))) {
      throw new AppError('Quotes can only be recorded for transporters who were sent the enquiry.', 400);
    }

    await conn.query(
      'INSERT INTO requirement_quotations (requirement_id, transporter_id, amount, recorded_by) VALUES ?',
      [quotes.map((q) => [req.id, q.transporterId, q.amount, userId])]
    );
    await setStage(conn, req.id, STAGE.RATE_APPROVAL);

    const quotedIds = new Set(quotes.map((q) => q.transporterId));
    const noReply = asked.filter((a) => !quotedIds.has(a.id)).map((a) => a.name);
    const n = quotes.length;
    await addHistory(
      conn,
      req.id,
      STAGE.QUOTATIONS,
      'quotations_recorded',
      `${n} quotation${n > 1 ? 's' : ''} recorded${noReply.length ? `. No reply from ${noReply.join(', ')}` : ''}`,
      userId
    );
  });
}

/* ---------------------------------------------------------------- stage 4: rate approval */

export function approveRate(ref, { transporterId, approvedRate, note }, userId) {
  return runStage(ref, STAGE.RATE_APPROVAL, async (conn, req) => {
    // The system never picks a quote itself; the user's choice must be one of the quotes.
    const [quote] = await conn.query(
      `SELECT q.amount, t.name FROM requirement_quotations q JOIN transporters t ON t.id = q.transporter_id
        WHERE q.requirement_id = ? AND q.transporter_id = ?`,
      [req.id, transporterId]
    );
    if (!quote[0]) throw new AppError('Choose a transporter who sent a quotation.', 400);
    if (approvedRate > Number(quote[0].amount) && !note) {
      throw new AppError('Give a reason for approving more than the quoted rate.', 400, {
        errors: { note: `The rate is above the quote (${money(quote[0].amount)}). Say why.` },
      });
    }

    await conn.query(
      `INSERT INTO requirement_rate_approvals (requirement_id, transporter_id, quoted_amount, approved_rate, note, approved_by)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [req.id, transporterId, quote[0].amount, approvedRate, note, userId]
    );
    await setStage(conn, req.id, STAGE.BOOKING);
    const negotiated = Number(quote[0].amount) !== approvedRate ? ` (quoted ${money(quote[0].amount)})` : '';
    await addHistory(conn, req.id, STAGE.RATE_APPROVAL, 'rate_approved', `Rate ${money(approvedRate)} approved for ${quote[0].name}${negotiated}`, userId);
  });
}

/* ---------------------------------------------------------------- stage 5: booking */

/** The driver's name and a reporting time are not asked for; they are kept only when the transporter sent them on WhatsApp. */
export function bookVehicle(ref, input, userId) {
  return runStage(ref, STAGE.BOOKING, async (conn, req) => {
    const [approval] = await conn.query('SELECT transporter_id FROM requirement_rate_approvals WHERE requirement_id = ?', [req.id]);
    if (!approval[0]) throw new AppError('A rate must be approved before booking.', 409);

    await conn.query(
      `INSERT INTO requirement_bookings
         (requirement_id, transporter_id, vehicle_no, driver_name, driver_mobile, expected_reporting_at, booked_by)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [req.id, approval[0].transporter_id, input.vehicleNo, input.driverName || '', input.driverMobile, input.expectedReportingAt || null, userId]
    );
    await setStage(conn, req.id, STAGE.TRIP_FOLLOWUP);
    await addHistory(conn, req.id, STAGE.BOOKING, 'vehicle_booked', `Vehicle ${input.vehicleNo} booked, driver ${[input.driverName, input.driverMobile].filter(Boolean).join(' ')}`, userId);
  });
}

/* ---------------------------------------------------------------- stage 6: trip follow-up */

export function recordMilestone(ref, { milestone, note }, userId) {
  return runStage(ref, STAGE.TRIP_FOLLOWUP, async (conn, req) => {
    const [done] = await conn.query('SELECT milestone FROM requirement_milestones WHERE requirement_id = ?', [req.id]);
    const doneKeys = new Set(done.map((d) => d.milestone));
    const next = MILESTONES.find((m) => !doneKeys.has(m.key));
    if (!next) throw new AppError('All milestones are already recorded.', 409);
    if (next.key !== milestone) throw new AppError(`Milestones go in order. Mark "${next.label}" first.`, 409);

    await conn.query(
      'INSERT INTO requirement_milestones (requirement_id, milestone, note, recorded_by) VALUES (?, ?, ?, ?)',
      [req.id, milestone, note, userId]
    );
    await addHistory(conn, req.id, STAGE.TRIP_FOLLOWUP, `milestone_${milestone}`, note ? `${next.label}: ${note}` : next.label, userId);
    if (milestone === 'unloaded') await setStage(conn, req.id, STAGE.DELIVERY);
  });
}

/** Admin's tonnage check at Trip follow-up: actual tonnes loaded; the deductions come from the vehicle type. */
export function saveTripCharges(ref, { actualTonnes, note }, userId) {
  return runStage(ref, STAGE.TRIP_FOLLOWUP, async (conn, req) => {
    const [[adv]] = await conn.query(
      "SELECT COUNT(*) AS n FROM requirement_payments WHERE requirement_id = ? AND payment_type = 'advance'",
      [req.id]
    );
    if (Number(adv.n)) throw new AppError('The advance is already paid, so the tonnage and deductions are locked.', 409);
    const [[info]] = await conn.query(
      `SELECT r.quantity_tonnes, vt.name AS vehicle_name FROM requirements r
         JOIN vehicle_types vt ON vt.id = r.vehicle_type_id
         JOIN requirement_rate_approvals a ON a.requirement_id = r.id WHERE r.id = ?`,
      [req.id]
    );
    if (!info) throw new AppError('A rate must be approved first.', 409);
    const rules = chargeRules(info.vehicle_name, await getChargeConfig());
    await conn.query(
      `INSERT INTO requirement_trip_charges
         (requirement_id, planned_tonnes, actual_tonnes, tarpaulin_tonnes, loading_charge, held_balance, note, verified_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE actual_tonnes = VALUES(actual_tonnes), tarpaulin_tonnes = VALUES(tarpaulin_tonnes),
         loading_charge = VALUES(loading_charge), held_balance = VALUES(held_balance), note = VALUES(note), verified_by = VALUES(verified_by)`,
      [req.id, info.quantity_tonnes, actualTonnes, rules.tarpaulinTonnes, rules.loadingCharge, rules.heldBalance, note, userId]
    );
    const s = await loadSettlement(conn, req.id);
    await addHistory(
      conn,
      req.id,
      STAGE.TRIP_FOLLOWUP,
      'tonnage_checked',
      `Tonnage checked: ${actualTonnes} t loaded (booked ${Number(info.quantity_tonnes)} t). Net payable ${money(s.payable)}, advance ${money(s.advanceAmount)}`,
      userId
    );
  });
}

/** The advance, paid after booking once the tonnage and deductions are saved. The requirement stays at Trip follow-up. */
export function recordAdvance(ref, { amount, utr }, userId) {
  return runStage(ref, STAGE.TRIP_FOLLOWUP, async (conn, req) => {
    const s = await loadSettlement(conn, req.id);
    if (!s?.checked) throw new AppError('Save the tonnage check first. The advance is worked out from it.', 409);
    if (s.advancePaid > 0) throw new AppError('The advance is already recorded.', 409);
    if (!(s.advanceAmount > 0)) throw new AppError('No advance is due for this trip.', 409);
    if (Math.abs(amount - s.advanceAmount) > 0.001) {
      throw new AppError(`The advance must be ${money(s.advanceAmount)}.`, 400, { errors: { amount: `Must be ${money(s.advanceAmount)}` } });
    }
    try {
      await conn.query(
        "INSERT INTO requirement_payments (requirement_id, payment_type, amount, utr, recorded_by) VALUES (?, 'advance', ?, ?, ?)",
        [req.id, amount, utr, userId]
      );
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') {
        throw new AppError('This UTR is already recorded against another payment.', 409, { errors: { utr: 'UTR already used' } });
      }
      throw error;
    }
    await addHistory(conn, req.id, STAGE.TRIP_FOLLOWUP, 'advance_paid', `Advance ${money(amount)} paid (UTR ${utr})`, userId);
  });
}

/* ---------------------------------------------------------------- stage 7: delivery */

export function recordDelivery(ref, { podNumber, damageAmount, damageNote }, userId) {
  return runStage(ref, STAGE.DELIVERY, async (conn, req) => {
    const [approval] = await conn.query('SELECT approved_rate FROM requirement_rate_approvals WHERE requirement_id = ?', [req.id]);
    if (damageAmount >= Number(approval[0].approved_rate)) {
      throw new AppError('Damage can’t be equal to or more than the freight amount.', 400, {
        errors: { damageAmount: 'Must be less than the approved rate' },
      });
    }

    await conn.query(
      'INSERT INTO requirement_deliveries (requirement_id, pod_number, damage_amount, damage_note, verified_by) VALUES (?, ?, ?, ?, ?)',
      [req.id, podNumber, damageAmount, damageNote, userId]
    );
    await setStage(conn, req.id, STAGE.PAYMENT);
    await addHistory(
      conn,
      req.id,
      STAGE.DELIVERY,
      'pod_verified',
      `POD ${podNumber} verified${damageAmount ? `. Damage ${money(damageAmount)} recorded` : ''}`,
      userId
    );
  });
}

/* ---------------------------------------------------------------- stage 8: payment */

export function recordPayment(ref, { amount, utr }, userId) {
  return runStage(ref, STAGE.PAYMENT, async (conn, req) => {
    const settlement = await loadSettlement(conn, req.id);
    const payable = settlement.payable; // the whole trip, advance included

    // A payment needs the admin's final approval (given on the Payment step) and the
    // transporter's bank details approved by a second person - checked here too, not only on screen.
    const [[finalApproval]] = await conn.query(
      'SELECT payable, transporter_snapshot FROM agent_final_approvals WHERE requirement_id = ? FOR UPDATE',
      [req.id]
    );
    if (!finalApproval) {
      throw new AppError('Give the final approval on the Payment step before recording the payment.', 409);
    }
    const [[bank]] = await conn.query(
      `SELECT t.name, t.bank_status, t.account_number, t.ifsc, t.account_holder
         FROM requirement_rate_approvals a JOIN transporters t ON t.id = a.transporter_id
        WHERE a.requirement_id = ? FOR UPDATE`,
      [req.id]
    );
    // 'rejected' means a later change was turned down: the live (approved) details are still the ones in use.
    const usable = ['approved', 'rejected'].includes(bank?.bank_status);
    if (!bank || !usable || !bank.account_number || !bank.ifsc || !bank.account_holder) {
      throw new AppError(
        `${bank?.name || 'The transporter'} has no approved bank details. Approve them on the Transporters page first.`,
        409
      );
    }
    // The money goes to the account the final approval was given for.
    let snap = finalApproval.transporter_snapshot;
    if (typeof snap === 'string') {
      try {
        snap = JSON.parse(snap);
      } catch {
        snap = null;
      }
    }
    const approvedBank = snap?.bank || {};
    if (
      approvedBank.accountNumber !== bank.account_number ||
      String(approvedBank.ifsc || '').toUpperCase() !== String(bank.ifsc || '').toUpperCase() ||
      approvedBank.accountHolder !== bank.account_holder
    ) {
      throw new AppError(`${bank.name}'s bank details changed after the final approval. Give the final approval again.`, 409);
    }
    if (Math.abs(Number(finalApproval.payable) - payable) > 0.001) {
      throw new AppError('The payable amount changed after the final approval. Ask the admin to approve it again.', 409);
    }

    // The final payment is what is left after the advance.
    if (settlement.balance <= 0) throw new AppError('Nothing is left to pay for this trip.', 409);
    if (Math.abs(amount - settlement.balance) > 0.001) {
      throw new AppError(`The amount paid must equal the amount left to pay, ${money(settlement.balance)}.`, 400, {
        errors: { amount: `Must be ${money(settlement.balance)}` },
      });
    }

    try {
      await conn.query(
        "INSERT INTO requirement_payments (requirement_id, payment_type, amount, utr, recorded_by) VALUES (?, 'final', ?, ?, ?)",
        [req.id, amount, utr, userId]
      );
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') {
        throw new AppError('This UTR is already recorded against another payment.', 409, { errors: { utr: 'UTR already used' } });
      }
      throw error;
    }

    await setStage(conn, req.id, STAGE_CLOSED, 'closed');
    await addHistory(conn, req.id, STAGE.PAYMENT, 'paid_closed', `Paid ${money(amount)} (UTR ${utr}). Trip closed.`, userId);
  });
}
