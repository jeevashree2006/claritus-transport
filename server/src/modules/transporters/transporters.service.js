/**
 * Transporters data access. All SQL uses ? placeholders.
 *
 * Uses the shared `transporters` table (created in 011, extended in 020) and READS the
 * Requirements module's tables for each transporter's history and balance. It never
 * writes to Requirements tables.
 *
 * Bank details (FRD FR-TR-003, FR-TR-007): new or changed details are saved as
 * pending_* values with bank_status = 'pending'. They only replace the live columns
 * (which payments use) after a different user approves them (FR-CM-005).
 *
 * Money is calculated here by fixed rules, never estimated (FR-TR-101, FR-TR-102):
 *   payable per trip = approved rate - damage deduction recorded at delivery
 *   balance          = payable - payments made
 */
import { pool } from '../../config/db.js';
import { AppError } from '../../utils/AppError.js';
import { getSetting } from '../settings/settings.service.js';
import { diffValues, maskAccount as maskForAudit, recordAudit } from '../audit-logs/audit-logs.service.js';

/* ---------------------------------------------------------------- destinations */

/** Destinations each transporter serves: Map(transporterId -> [{ id, name }]). */
async function destinationsOf(db, ids) {
  const map = new Map();
  if (!ids.length) return map;
  const [rows] = await db.query(
    `SELECT td.transporter_id AS tid, l.id, l.name
       FROM transporter_destinations td JOIN locations l ON l.id = td.location_id
      WHERE td.transporter_id IN (?) ORDER BY l.name`,
    [ids]
  );
  for (const r of rows) {
    if (!map.has(r.tid)) map.set(r.tid, []);
    map.get(r.tid).push({ id: r.id, name: r.name });
  }
  return map;
}

/** The destinations a transporter can be given (the To list on the requirement form). */
export async function listDestinationOptions() {
  const [rows] = await pool.query("SELECT id, name FROM locations WHERE role = 'destination' AND is_active = 1 ORDER BY name");
  return rows;
}

/** Replaces the destinations of a transporter. Only destination places are accepted. */
async function saveDestinations(db, transporterId, ids) {
  const wanted = [...new Set((ids || []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  if (wanted.length) {
    const [ok] = await db.query("SELECT id FROM locations WHERE role = 'destination' AND id IN (?)", [wanted]);
    if (ok.length !== wanted.length) throw new AppError('Choose destinations from the list.', 400, { errors: { destinationIds: 'Choose destinations from the list' } });
  }
  await db.query('DELETE FROM transporter_destinations WHERE transporter_id = ?', [transporterId]);
  if (wanted.length) await db.query('INSERT INTO transporter_destinations (transporter_id, location_id) VALUES ?', [wanted.map((l) => [transporterId, l])]);
}

/* ---------------------------------------------------------------- audit log (FR-CM-004) */

/** Fields written to the audit log. Account numbers are masked (last 4 digits only). */
function auditContact(row) {
  return {
    name: row.name,
    contactPerson: row.contact_person,
    mobile: row.mobile,
    whatsapp: row.whatsapp,
    city: row.city,
    region: row.region,
    address: row.address,
    regularRoutes: row.regular_routes,
  };
}

function auditBank(holder, bankName, accountNumber, ifsc) {
  return { accountHolder: holder ?? null, bankName: bankName ?? null, accountNumber: maskForAudit(accountNumber), ifsc: ifsc ?? null };
}

function auditTransporter(req, conn, id, name, action, summary, oldValues, newValues) {
  return recordAudit({
    req, conn, module: 'transporters', action, summary,
    recordType: 'transporters', recordId: toCode(id), recordLabel: name, oldValues, newValues,
  });
}

/* ---------------------------------------------------------------- helpers */

const num = (v) => (v === null || v === undefined ? null : Number(v));
const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;

/** 7 -> 'TR0007'. The code is derived from the id, so it never needs its own column. */
export const toCode = (id) => `TR${String(id).padStart(4, '0')}`;

/** Accepts 'TR0007', 'tr7' or '7'. Returns the numeric id or null. */
export function parseRef(ref) {
  const match = /^(?:TR)?0*(\d+)$/i.exec(String(ref || '').trim());
  const id = match ? Number(match[1]) : NaN;
  return Number.isInteger(id) && id > 0 ? id : null;
}

/** 'XXXX1234' style mask for an account number shown in lists. */
const maskAccount = (acc) => (acc ? `•••• ${String(acc).slice(-4)}` : null);

const STAGE_LABELS = {
  2: 'Enquiry',
  3: 'Quotations',
  4: 'Rate approval',
  5: 'Booking',
  6: 'Trip follow-up',
  7: 'Delivery',
  8: 'Payment',
  9: 'Closed',
};

/** Per-transporter trip money, from bookings (one row per booked requirement). */
const MONEY_SQL = `
  SELECT b.transporter_id                          AS transporterId,
         COUNT(*)                                  AS trips,
         SUM(r.status = 'open')                    AS openTrips,
         SUM(a.approved_rate)                      AS agreed,
         SUM(IF(d.requirement_id IS NULL, 0, a.approved_rate)) AS earned,
         SUM(COALESCE(d.damage_amount, 0))         AS deductions,
         SUM(COALESCE(p.paid, 0))                  AS paid
    FROM requirement_bookings b
    JOIN requirements r               ON r.id = b.requirement_id AND r.status <> 'cancelled'
    JOIN requirement_rate_approvals a ON a.requirement_id = b.requirement_id
    LEFT JOIN requirement_deliveries d ON d.requirement_id = b.requirement_id
    LEFT JOIN (SELECT requirement_id, SUM(amount) AS paid FROM requirement_payments GROUP BY requirement_id) p
           ON p.requirement_id = b.requirement_id`;

function moneySummary(row) {
  const agreed = round2(row?.agreed);
  const deductions = round2(row?.deductions);
  const paid = round2(row?.paid);
  const earned = round2(row?.earned);
  // Owed now = delivered trips (POD verified) less damage and payments. Trips still on the way are
  // agreed but not owed yet: shown apart as "upcoming".
  const payable = round2(earned - deductions);
  return {
    trips: Number(row?.trips || 0),
    openTrips: Number(row?.openTrips || 0),
    agreed,
    deductions,
    payable,
    paid,
    balance: round2(payable - paid),
    upcoming: round2(agreed - earned),
  };
}

function mapListRow(row, money) {
  return {
    id: row.id,
    code: toCode(row.id),
    name: row.name,
    contactPerson: row.contact_person,
    mobile: row.mobile,
    whatsapp: row.whatsapp,
    city: row.city,
    region: row.region,
    isActive: Boolean(row.is_active),
    bankStatus: row.bank_status,
    hasBankDetails: Boolean(row.account_number),
    trips: money.trips,
    balance: money.balance,
  };
}

/** Bank block: live (approved) details plus any change waiting for approval. */
function mapBank(row) {
  const live = row.account_number
    ? { accountHolder: row.account_holder, bankName: row.bank_name, accountNumber: row.account_number, ifsc: row.ifsc }
    : null;
  const pending =
    row.bank_status === 'pending' || row.bank_status === 'rejected'
      ? {
          accountHolder: row.pending_account_holder,
          bankName: row.pending_bank_name,
          accountNumber: row.pending_account_number,
          ifsc: row.pending_ifsc,
        }
      : null;
  return {
    status: row.bank_status,
    live,
    liveMasked: maskAccount(row.account_number),
    pending,
    requestedBy: row.bank_requested_by ? { id: row.bank_requested_by, name: row.requested_by_name } : null,
    requestedAt: row.bank_requested_at,
    reviewedBy: row.bank_reviewed_by ? { id: row.bank_reviewed_by, name: row.reviewed_by_name } : null,
    reviewedAt: row.bank_reviewed_at,
    reviewNote: row.bank_review_note,
  };
}

const sameBank = (a, b) =>
  Boolean(a && b) &&
  a.accountHolder === b.accountHolder &&
  a.bankName === b.bankName &&
  a.accountNumber === b.accountNumber &&
  a.ifsc === b.ifsc;

/** Turns a duplicate-name insert/update into a field error the form can show. */
function rethrowDuplicate(error) {
  if (error.code === 'ER_DUP_ENTRY') {
    throw new AppError('A transporter with this company name already exists.', 409, {
      errors: { name: 'This company name is already in the list' },
    });
  }
  throw error;
}

/**
 * WhatsApp replies are matched to a transporter by number, so two active transporters
 * must never share one (replies could be saved under the wrong transporter).
 */
/**
 * Runs fn while holding a database lock for this WhatsApp number, so two saves at the same moment
 * can't both pass assertWhatsAppFree and store the same number twice.
 */
async function withWhatsAppLock(whatsapp, fn) {
  const digits = String(whatsapp || '').replace(/\D/g, '').slice(-10);
  if (!digits) return fn();
  const lockName = `claritas_transporter_wa_${digits}`;
  const conn = await pool.getConnection();
  try {
    const [[got]] = await conn.query('SELECT GET_LOCK(?, 10) AS ok', [lockName]);
    if (!got?.ok) throw new AppError('Someone else is saving a transporter with this WhatsApp number. Try again.', 409);
    try {
      return await fn();
    } finally {
      await conn.query('SELECT RELEASE_LOCK(?)', [lockName]).catch(() => {});
    }
  } finally {
    conn.release();
  }
}

async function assertWhatsAppFree(db, whatsapp, exceptId = null) {
  const digits = String(whatsapp || '').replace(/\D/g, '').slice(-10);
  if (!digits) return;
  const [[other]] = await db.query(
    `SELECT id, name FROM transporters
      WHERE is_active = 1 AND id <> ? AND RIGHT(REGEXP_REPLACE(whatsapp, '[^0-9]', ''), 10) = ? LIMIT 1`,
    [exceptId || 0, digits]
  );
  if (other) {
    throw new AppError(`${other.name} (${toCode(other.id)}) already uses this WhatsApp number.`, 409, {
      errors: { whatsapp: `Already used by ${other.name}` },
    });
  }
}

async function lockTransporter(conn, id) {
  const [[row]] = await conn.query('SELECT * FROM transporters WHERE id = ? FOR UPDATE', [id]);
  if (!row) throw new AppError('Transporter not found.', 404);
  return row;
}

async function inTransaction(work) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await work(conn);
    await conn.commit();
    return result;
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}

/* ---------------------------------------------------------------- list */

/**
 * @param {{ search?: string, status?: 'active'|'inactive'|'all', bank?: 'pending'|'' }} filters
 * @returns {{ items, counts: { active, inactive, all, bankPending } }}
 */
export async function listTransporters({ search = '', status = 'all', bank = '', region = '', destination = 0 } = {}) {
  const where = [];
  const params = [];

  if (status === 'active') where.push('t.is_active = 1');
  if (status === 'inactive') where.push('t.is_active = 0');
  if (bank === 'pending') where.push("t.bank_status = 'pending'");
  if (region) {
    where.push('t.region = ?');
    params.push(region);
  }
  if (destination) {
    where.push('EXISTS (SELECT 1 FROM transporter_destinations td WHERE td.transporter_id = t.id AND td.location_id = ?)');
    params.push(Number(destination));
  }

  const term = search.trim();
  if (term) {
    const like = `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const digits = term.replace(/\D/g, '');
    const codeId = /^tr\d+$/i.test(term) ? parseRef(term) : null;
    const parts = ['t.name LIKE ?', 't.city LIKE ?', 't.contact_person LIKE ?', 't.region LIKE ?'];
    params.push(like, like, like, like);
    // "TR0005" is a code, not part of a phone number.
    if (digits.length >= 3 && !codeId) {
      parts.push('t.mobile LIKE ?', 't.whatsapp LIKE ?');
      params.push(`%${digits}%`, `%${digits}%`);
    }
    if (codeId) {
      parts.push('t.id = ?');
      params.push(codeId);
    }
    where.push(`(${parts.join(' OR ')})`);
  }

  const [rows] = await pool.query(
    `SELECT t.id, t.name, t.contact_person, t.mobile, t.whatsapp, t.city, t.region, t.is_active,
            t.bank_status, t.account_number
       FROM transporters t
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY t.id`,
    params
  );

  const [moneyRows] = await pool.query(`${MONEY_SQL} GROUP BY b.transporter_id`);
  const moneyById = new Map(moneyRows.map((m) => [m.transporterId, moneySummary(m)]));

  const [[counts]] = await pool.query(
    `SELECT COUNT(*) AS allCount, SUM(is_active = 1) AS active, SUM(is_active = 0) AS inactive,
            SUM(bank_status = 'pending') AS bankPending
       FROM transporters`
  );

  const [regionRows] = await pool.query(
    "SELECT DISTINCT region FROM transporters WHERE region IS NOT NULL AND region <> '' ORDER BY region"
  );

  const destMap = await destinationsOf(pool, rows.map((r) => r.id));

  return {
    items: rows.map((r) => ({
      ...mapListRow(r, moneyById.get(r.id) || moneySummary(null)),
      destinations: (destMap.get(r.id) || []).map((d) => d.name),
    })),
    regions: regionRows.map((r) => r.region),
    counts: {
      all: Number(counts.allCount || 0),
      active: Number(counts.active || 0),
      inactive: Number(counts.inactive || 0),
      bankPending: Number(counts.bankPending || 0),
    },
  };
}

/* ---------------------------------------------------------------- detail */

/** Full transporter profile with history, balance and performance (FR-TR-006, FR-TR-009). */
export async function getTransporter(ref) {
  const id = parseRef(ref);
  if (!id) throw new AppError('Transporter not found.', 404);

  const [[row]] = await pool.query(
    `SELECT t.*, rq.name AS requested_by_name, rv.name AS reviewed_by_name, cb.name AS created_by_name
       FROM transporters t
       LEFT JOIN users rq ON rq.id = t.bank_requested_by
       LEFT JOIN users rv ON rv.id = t.bank_reviewed_by
       LEFT JOIN users cb ON cb.id = t.created_by
      WHERE t.id = ?`,
    [id]
  );
  if (!row) throw new AppError('Transporter not found.', 404);

  const [[moneyRow], [trips], [quotations], [rates], [payments], [[enquiryStats]]] = await Promise.all([
    pool.query(`${MONEY_SQL} WHERE b.transporter_id = ? GROUP BY b.transporter_id`, [id]),
    pool.query(
      `SELECT r.id AS requirementId, r.requirement_no AS requirementNo, r.status, r.current_stage AS stage,
              lf.name AS fromName, lt.name AS toName, r.distance_km AS distanceKm, r.material,
              b.vehicle_no AS vehicleNo, b.driver_name AS driverName, b.booked_at AS bookedAt,
              b.expected_reporting_at AS expectedReportingAt,
              a.approved_rate AS agreed, COALESCE(d.damage_amount, 0) AS deduction, d.damage_note AS deductionNote,
              d.pod_number AS podNumber, COALESCE(p.paid, 0) AS paid,
              (SELECT m.milestone FROM requirement_milestones m WHERE m.requirement_id = r.id
                ORDER BY m.occurred_at DESC, m.id DESC LIMIT 1) AS lastMilestone
         FROM requirement_bookings b
         JOIN requirements r               ON r.id = b.requirement_id
         JOIN locations lf                 ON lf.id = r.from_location_id
         JOIN locations lt                 ON lt.id = r.to_location_id
         JOIN requirement_rate_approvals a ON a.requirement_id = b.requirement_id
         LEFT JOIN requirement_deliveries d ON d.requirement_id = b.requirement_id
         LEFT JOIN (SELECT requirement_id, SUM(amount) AS paid FROM requirement_payments GROUP BY requirement_id) p
                ON p.requirement_id = b.requirement_id
        WHERE b.transporter_id = ?
        ORDER BY b.booked_at DESC, r.id DESC`,
      [id]
    ),
    pool.query(
      `SELECT q.id, r.requirement_no AS requirementNo, lf.name AS fromName, lt.name AS toName,
              vt.name AS vehicleType, q.amount, q.received_at AS receivedAt,
              (a.transporter_id = q.transporter_id) AS selected
         FROM requirement_quotations q
         JOIN requirements r   ON r.id = q.requirement_id
         JOIN locations lf     ON lf.id = r.from_location_id
         JOIN locations lt     ON lt.id = r.to_location_id
         JOIN vehicle_types vt ON vt.id = r.vehicle_type_id
         LEFT JOIN requirement_rate_approvals a ON a.requirement_id = q.requirement_id
        WHERE q.transporter_id = ?
        ORDER BY q.received_at DESC, q.id DESC`,
      [id]
    ),
    pool.query(
      `SELECT r.requirement_no AS requirementNo, lf.name AS fromName, lt.name AS toName,
              vt.name AS vehicleType, a.quoted_amount AS quoted, a.approved_rate AS approved,
              a.note, u.name AS approvedBy, a.approved_at AS approvedAt
         FROM requirement_rate_approvals a
         JOIN requirements r   ON r.id = a.requirement_id
         JOIN locations lf     ON lf.id = r.from_location_id
         JOIN locations lt     ON lt.id = r.to_location_id
         JOIN vehicle_types vt ON vt.id = r.vehicle_type_id
         LEFT JOIN users u     ON u.id = a.approved_by
        WHERE a.transporter_id = ?
        ORDER BY a.approved_at DESC`,
      [id]
    ),
    pool.query(
      `SELECT p.id, r.requirement_no AS requirementNo, p.payment_type AS type, p.amount, p.utr,
              p.paid_at AS paidAt, u.name AS recordedBy
         FROM requirement_payments p
         JOIN requirement_bookings b ON b.requirement_id = p.requirement_id
         JOIN requirements r         ON r.id = p.requirement_id
         LEFT JOIN users u           ON u.id = p.recorded_by
        WHERE b.transporter_id = ?
        ORDER BY p.paid_at DESC, p.id DESC`,
      [id]
    ),
    pool.query(
      `SELECT COUNT(*) AS enquiries,
              SUM(EXISTS (SELECT 1 FROM requirement_quotations q
                           WHERE q.requirement_id = e.requirement_id AND q.transporter_id = e.transporter_id)) AS replied,
              SUM(NOT EXISTS (SELECT 1 FROM requirement_quotations q
                               WHERE q.requirement_id = e.requirement_id AND q.transporter_id = e.transporter_id)
                  AND NOT EXISTS (SELECT 1 FROM agent_contacts ac WHERE ac.requirement_id = e.requirement_id
                                   AND ac.transporter_id = e.transporter_id AND ac.purpose = 'quote'
                                   AND ac.status IN ('replied', 'declined'))
                  AND r.current_stage = 3 AND r.status = 'open') AS awaitingReply
         FROM requirement_enquiry_recipients e
         JOIN requirements r ON r.id = e.requirement_id
        WHERE e.transporter_id = ?`,
      [id]
    ),
  ]);

  const tripItems = trips.map((t) => {
    const agreed = round2(t.agreed);
    const deduction = round2(t.deduction);
    const paid = round2(t.paid);
    return {
      requirementNo: t.requirementNo,
      route: { from: t.fromName, to: t.toName },
      distanceKm: num(t.distanceKm),
      material: t.material,
      vehicleNo: t.vehicleNo,
      driverName: t.driverName,
      bookedAt: t.bookedAt,
      status: t.status,
      stageLabel: t.status === 'cancelled' ? 'Cancelled' : STAGE_LABELS[t.stage] || '',
      lastMilestone: t.lastMilestone,
      podNumber: t.podNumber,
      agreed,
      deduction,
      deductionNote: t.deductionNote,
      paid,
      delivered: Boolean(t.podNumber),
      // owed only once delivered (POD verified); before that the agreed rate is upcoming
      balance: t.status === 'cancelled' || !t.podNumber ? 0 : round2(agreed - deduction - paid),
    };
  });

  // Performance view: real trip records only. No score, no ranking (FR-TR-009, AC-22).
  const routeMap = new Map();
  for (const t of tripItems) {
    if (t.status === 'cancelled') continue;
    const key = `${t.route.from} → ${t.route.to}`;
    const r = routeMap.get(key) || { route: key, trips: 0, totalRate: 0, lastRate: null, lastAt: null };
    r.trips += 1;
    r.totalRate += t.agreed;
    if (!r.lastAt || new Date(t.bookedAt) > new Date(r.lastAt)) {
      r.lastAt = t.bookedAt;
      r.lastRate = t.agreed;
    }
    routeMap.set(key, r);
  }
  const routesServed = [...routeMap.values()]
    .map((r) => ({ route: r.route, trips: r.trips, averageRate: round2(r.totalRate / r.trips), lastRate: r.lastRate }))
    .sort((a, b) => b.trips - a.trips || a.route.localeCompare(b.route));

  const damageTrips = tripItems.filter((t) => t.deduction > 0);

  return {
    id: row.id,
    code: toCode(row.id),
    name: row.name,
    contactPerson: row.contact_person,
    mobile: row.mobile,
    whatsapp: row.whatsapp,
    city: row.city,
    region: row.region,
    destinations: (await destinationsOf(pool, [row.id])).get(row.id) || [],
    address: row.address,
    regularRoutes: row.regular_routes,
    isActive: Boolean(row.is_active),
    createdAt: row.created_at,
    createdBy: row.created_by_name || null,
    updatedAt: row.updated_at,
    bank: { ...mapBank(row), selfApproval: Boolean(await getSetting('payments.sameAdminApprovesBank')) },
    summary: moneySummary(moneyRow[0]),
    performance: {
      routesServed,
      enquiriesReceived: Number(enquiryStats?.enquiries || 0),
      quotationsGiven: Number(enquiryStats?.replied || 0),
      awaitingReply: Number(enquiryStats?.awaitingReply || 0),
      tripsWon: tripItems.filter((t) => t.status !== 'cancelled').length,
      damageClaims: damageTrips.length,
      damageAmount: round2(damageTrips.reduce((s, t) => s + t.deduction, 0)),
    },
    trips: tripItems,
    quotations: quotations.map((q) => ({
      id: q.id,
      requirementNo: q.requirementNo,
      route: { from: q.fromName, to: q.toName },
      vehicleType: q.vehicleType,
      amount: round2(q.amount),
      receivedAt: q.receivedAt,
      selected: Boolean(q.selected),
    })),
    rates: rates.map((r) => ({
      requirementNo: r.requirementNo,
      route: { from: r.fromName, to: r.toName },
      vehicleType: r.vehicleType,
      quoted: round2(r.quoted),
      approved: round2(r.approved),
      note: r.note,
      approvedBy: r.approvedBy,
      approvedAt: r.approvedAt,
    })),
    payments: payments.map((p) => ({
      id: p.id,
      requirementNo: p.requirementNo,
      type: p.type,
      amount: round2(p.amount),
      utr: p.utr,
      paidAt: p.paidAt,
      recordedBy: p.recordedBy,
    })),
  };
}

/* ---------------------------------------------------------------- create / update */

/**
 * @param input  { name, contactPerson, mobile, whatsapp, city, address, regularRoutes, bank: {...} | null }
 */
export async function createTransporter(input, userId, req = null) {
  return withWhatsAppLock(input.whatsapp, () => createTransporterLocked(input, userId, req));
}

async function createTransporterLocked(input, userId, req) {
  await assertWhatsAppFree(pool, input.whatsapp);
  try {
    const [result] = await pool.query(
      `INSERT INTO transporters
         (name, contact_person, mobile, whatsapp, city, region, address, regular_routes,
          bank_status, pending_account_holder, pending_bank_name, pending_account_number, pending_ifsc,
          bank_requested_by, bank_requested_at, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        input.name,
        input.contactPerson,
        input.mobile,
        input.whatsapp,
        input.city,
        input.region,
        input.address,
        input.regularRoutes,
        input.bank ? 'pending' : 'none',
        input.bank?.accountHolder ?? null,
        input.bank?.bankName ?? null,
        input.bank?.accountNumber ?? null,
        input.bank?.ifsc ?? null,
        input.bank ? userId : null,
        input.bank ? new Date() : null,
        userId,
      ]
    );
    await auditTransporter(req, null, result.insertId, input.name, 'created', `Added transporter ${input.name}`, null, {
      ...auditContact({
        name: input.name, contact_person: input.contactPerson, mobile: input.mobile, whatsapp: input.whatsapp,
        city: input.city, region: input.region, address: input.address, regular_routes: input.regularRoutes,
      }),
      ...(input.bank
        ? { pendingBank: auditBank(input.bank.accountHolder, input.bank.bankName, input.bank.accountNumber, input.bank.ifsc) }
        : {}),
    });
    if (Array.isArray(input.destinationIds)) await saveDestinations(pool, result.insertId, input.destinationIds);
    return getTransporter(result.insertId);
  } catch (error) {
    return rethrowDuplicate(error);
  }
}

/**
 * Updates contact details. Bank details are only re-submitted for approval when they
 * differ from both the live and the pending values; empty bank fields mean "no change".
 * Returns { transporter, bankChangeRequested }.
 */
export async function updateTransporter(ref, input, userId, req = null) {
  return withWhatsAppLock(input.whatsapp, () => updateTransporterLocked(ref, input, userId, req));
}

async function updateTransporterLocked(ref, input, userId, req) {
  const id = parseRef(ref);
  if (!id) throw new AppError('Transporter not found.', 404);

  let bankChangeRequested = false;
  try {
    await inTransaction(async (conn) => {
      const row = await lockTransporter(conn, id);
      if (row.is_active) await assertWhatsAppFree(conn, input.whatsapp, id);

      await conn.query(
        `UPDATE transporters
            SET name = ?, contact_person = ?, mobile = ?, whatsapp = ?, city = ?, region = ?, address = ?, regular_routes = ?
          WHERE id = ?`,
        [input.name, input.contactPerson, input.mobile, input.whatsapp, input.city, input.region, input.address, input.regularRoutes, id]
      );

      if (Array.isArray(input.destinationIds)) await saveDestinations(conn, id, input.destinationIds);

      if (input.bank) {
        const { live, pending, status } = mapBank(row);
        const unchanged = (status === 'approved' && sameBank(input.bank, live)) || (status === 'pending' && sameBank(input.bank, pending));
        if (!unchanged) {
          await conn.query(
            `UPDATE transporters
                SET bank_status = 'pending', pending_account_holder = ?, pending_bank_name = ?,
                    pending_account_number = ?, pending_ifsc = ?, bank_requested_by = ?, bank_requested_at = ?,
                    bank_reviewed_by = NULL, bank_reviewed_at = NULL, bank_review_note = NULL
              WHERE id = ?`,
            [input.bank.accountHolder, input.bank.bankName, input.bank.accountNumber, input.bank.ifsc, userId, new Date(), id]
          );
          bankChangeRequested = true;
        }
      }

      const after = { ...row, name: input.name, contact_person: input.contactPerson, mobile: input.mobile,
        whatsapp: input.whatsapp, city: input.city, region: input.region, address: input.address, regular_routes: input.regularRoutes };
      const contact = diffValues(auditContact(row), auditContact(after));
      if (contact.changed) {
        await auditTransporter(req, conn, id, input.name, 'updated', `Edited transporter ${input.name}`,
          contact.oldValues, contact.newValues);
      }
      if (bankChangeRequested) {
        const pendingBefore = row.bank_status === 'pending'
          ? auditBank(row.pending_account_holder, row.pending_bank_name, row.pending_account_number, row.pending_ifsc)
          : null;
        await auditTransporter(req, conn, id, input.name, 'bank_requested',
          `Submitted bank details of ${input.name} for approval`,
          { bankStatus: row.bank_status, liveBank: auditBank(row.account_holder, row.bank_name, row.account_number, row.ifsc), pendingBank: pendingBefore },
          { bankStatus: 'pending', pendingBank: auditBank(input.bank.accountHolder, input.bank.bankName, input.bank.accountNumber, input.bank.ifsc) });
      }
    });
  } catch (error) {
    rethrowDuplicate(error);
  }
  return { transporter: await getTransporter(id), bankChangeRequested };
}

/* ---------------------------------------------------------------- bank import */

/** Bank name from the first four letters of the IFSC, for sheets that only carry the IFSC. */
const BANK_BY_IFSC = {
  SBIN: 'State Bank of India', HDFC: 'HDFC Bank', ICIC: 'ICICI Bank', UTIB: 'Axis Bank', KKBK: 'Kotak Mahindra Bank',
  IDIB: 'Indian Bank', CNRB: 'Canara Bank', BARB: 'Bank of Baroda', PUNB: 'Punjab National Bank', UBIN: 'Union Bank of India',
  IOBA: 'Indian Overseas Bank', KVBL: 'Karur Vysya Bank', TMBL: 'Tamilnad Mercantile Bank', CIUB: 'City Union Bank',
  FDRL: 'Federal Bank', YESB: 'Yes Bank', INDB: 'IndusInd Bank', UCBA: 'UCO Bank', SIBL: 'South Indian Bank',
  BKID: 'Bank of India', MAHB: 'Bank of Maharashtra', CBIN: 'Central Bank of India', IBKL: 'IDBI Bank', RATN: 'RBL Bank',
  KARB: 'Karnataka Bank', DLXB: 'Dhanlaxmi Bank', ANDB: 'Andhra Bank', CORP: 'Corporation Bank', VIJB: 'Vijaya Bank',
  SYNB: 'Syndicate Bank', ORBC: 'Oriental Bank of Commerce', ALLA: 'Allahabad Bank', APGB: 'Andhra Pradesh Grameena Vikas Bank',
  TGBX: 'Telangana Grameena Bank', HSBC: 'HSBC', SCBL: 'Standard Chartered Bank',
};
export function bankNameFromIfsc(ifsc) {
  const p = String(ifsc || '').slice(0, 4);
  return BANK_BY_IFSC[p] || p;
}

/**
 * Submits bank details for many transporters at once (a sheet pasted or uploaded by an admin).
 * Every row goes through the normal approval: it becomes "pending" and another admin approves it.
 * rows: [{ code, accountHolder, bankName, accountNumber, ifsc }], already validated by the controller.
 * Returns one result per row: { code, status: 'submitted' | 'unchanged' | 'error', message }.
 */
export async function importBankDetails(rows, userId, req = null) {
  const results = [];
  for (const r of rows) {
    const id = parseRef(r.code);
    if (!id) {
      results.push({ code: r.code, status: 'error', message: 'No transporter with this code' });
      continue;
    }
    try {
      let outcome = 'unchanged';
      let name = '';
      await inTransaction(async (conn) => {
        const row = await lockTransporter(conn, id);
        name = row.name;
        const bank = { accountHolder: r.accountHolder, bankName: r.bankName, accountNumber: r.accountNumber, ifsc: r.ifsc };
        const { live, pending, status } = mapBank(row);
        if ((status === 'approved' && sameBank(bank, live)) || (status === 'pending' && sameBank(bank, pending))) return;
        await conn.query(
          `UPDATE transporters
              SET bank_status = 'pending', pending_account_holder = ?, pending_bank_name = ?,
                  pending_account_number = ?, pending_ifsc = ?, bank_requested_by = ?, bank_requested_at = ?,
                  bank_reviewed_by = NULL, bank_reviewed_at = NULL, bank_review_note = NULL
            WHERE id = ?`,
          [bank.accountHolder, bank.bankName, bank.accountNumber, bank.ifsc, userId, new Date(), id]
        );
        const pendingBefore = row.bank_status === 'pending'
          ? auditBank(row.pending_account_holder, row.pending_bank_name, row.pending_account_number, row.pending_ifsc)
          : null;
        await auditTransporter(req, conn, id, row.name, 'bank_requested',
          `Submitted bank details of ${row.name} for approval (import)`,
          { bankStatus: row.bank_status, liveBank: auditBank(row.account_holder, row.bank_name, row.account_number, row.ifsc), pendingBank: pendingBefore },
          { bankStatus: 'pending', pendingBank: auditBank(bank.accountHolder, bank.bankName, bank.accountNumber, bank.ifsc) });
        outcome = 'submitted';
      });
      results.push({ code: r.code, name, status: outcome, message: outcome === 'submitted' ? 'Sent for approval' : 'Already the same, nothing changed' });
    } catch (error) {
      results.push({ code: r.code, status: 'error', message: error?.statusCode === 404 ? 'No transporter with this code' : 'Could not save this row' });
    }
  }
  return results;
}

/* ---------------------------------------------------------------- status */

/** Deactivate / reactivate (FR-TR-001). Deactivated transporters keep their history. */
export async function setActive(ref, isActive, req = null) {
  const id = parseRef(ref);
  if (!id) throw new AppError('Transporter not found.', 404);
  const [[before]] = await pool.query('SELECT name, is_active, whatsapp FROM transporters WHERE id = ?', [id]);
  const [result] = await withWhatsAppLock(isActive ? before?.whatsapp : null, async () => {
    if (isActive && before && !before.is_active) await assertWhatsAppFree(pool, before.whatsapp, id);
    return pool.query('UPDATE transporters SET is_active = ? WHERE id = ?', [isActive ? 1 : 0, id]);
  });
  if (result.affectedRows === 0) throw new AppError('Transporter not found.', 404);
  if (before && Boolean(before.is_active) !== Boolean(isActive)) {
    await auditTransporter(req, null, id, before.name, isActive ? 'activated' : 'deactivated',
      `${isActive ? 'Reactivated' : 'Deactivated'} transporter ${before.name}`,
      { isActive: Boolean(before.is_active) }, { isActive: Boolean(isActive) });
  }
  return getTransporter(id);
}

/* ---------------------------------------------------------------- bank approval */

/** Approves the pending bank details. The person who entered them cannot approve (FR-CM-005). */
export async function approveBank(ref, userId, req = null, { seenRequestedAt = null } = {}) {
  const id = parseRef(ref);
  if (!id) throw new AppError('Transporter not found.', 404);
  await inTransaction(async (conn) => {
    const row = await lockTransporter(conn, id);
    if (row.bank_status !== 'pending') throw new AppError('There are no bank details waiting for approval.', 409);
    const selfOk = await getSetting('payments.sameAdminApprovesBank');
    if (row.bank_requested_by === userId && !selfOk) {
      throw new AppError('You entered these bank details, so someone else has to approve them.', 403);
    }
    // The details on the reviewer's screen must be the ones waiting now (they may have been changed meanwhile).
    if (seenRequestedAt && new Date(seenRequestedAt).getTime() !== new Date(row.bank_requested_at).getTime()) {
      throw new AppError('These bank details were changed while you were looking. Check the new details and try again.', 409);
    }
    await conn.query(
      `UPDATE transporters
          SET account_holder = pending_account_holder, bank_name = pending_bank_name,
              account_number = pending_account_number, ifsc = pending_ifsc,
              pending_account_holder = NULL, pending_bank_name = NULL, pending_account_number = NULL, pending_ifsc = NULL,
              bank_status = 'approved', bank_reviewed_by = ?, bank_reviewed_at = ?, bank_review_note = NULL
        WHERE id = ?`,
      [userId, new Date(), id]
    );
    await auditTransporter(req, conn, id, row.name, 'bank_approved', `Approved bank details of ${row.name}${row.bank_requested_by === userId ? ' (entered and approved by the same person: allowed in Settings)' : ''}`,
      { bankStatus: 'pending', liveBank: auditBank(row.account_holder, row.bank_name, row.account_number, row.ifsc) },
      { bankStatus: 'approved', liveBank: auditBank(row.pending_account_holder, row.pending_bank_name, row.pending_account_number, row.pending_ifsc) });
  });
  return getTransporter(id);
}

/** Rejects the pending bank details with a reason. The live details (if any) stay in use. */
export async function rejectBank(ref, note, userId, req = null, { seenRequestedAt = null } = {}) {
  const id = parseRef(ref);
  if (!id) throw new AppError('Transporter not found.', 404);
  await inTransaction(async (conn) => {
    const row = await lockTransporter(conn, id);
    if (row.bank_status !== 'pending') throw new AppError('There are no bank details waiting for approval.', 409);
    const selfOk = await getSetting('payments.sameAdminApprovesBank');
    if (row.bank_requested_by === userId && !selfOk) {
      throw new AppError('You entered these bank details, so someone else has to review them.', 403);
    }
    // The details on the reviewer's screen must be the ones waiting now (they may have been changed meanwhile).
    if (seenRequestedAt && new Date(seenRequestedAt).getTime() !== new Date(row.bank_requested_at).getTime()) {
      throw new AppError('These bank details were changed while you were looking. Check the new details and try again.', 409);
    }
    await conn.query(
      `UPDATE transporters
          SET bank_status = 'rejected', bank_reviewed_by = ?, bank_reviewed_at = ?, bank_review_note = ?
        WHERE id = ?`,
      [userId, new Date(), note, id]
    );
    await auditTransporter(req, conn, id, row.name, 'bank_rejected', `Rejected bank details of ${row.name}`,
      { bankStatus: 'pending', pendingBank: auditBank(row.pending_account_holder, row.pending_bank_name, row.pending_account_number, row.pending_ifsc) },
      { bankStatus: 'rejected', reason: note });
  });
  return getTransporter(id);
}
