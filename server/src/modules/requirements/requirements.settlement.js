/**
 * Settlement arithmetic (plain software logic, not AI).
 *
 *   per-tonne rate = approved rate / booked tonnes
 *   freight        = per-tonne rate x actual tonnes (the admin's tonnage check; extra tonnes raise it)
 *   tarpaulin      = 0.2 tonne taken off the loaded tonnes; only the remaining tonnes are paid
 *   deductions     = tarpaulin (0.2 t x per-tonne rate) + loading charge (by vehicle type) + damage
 *   payable        = freight - deductions
 *   advance        = payable - held balance   (paid after booking, once the admin has checked the tonnage)
 *   final          = what is left (the held balance, less any damage found at delivery)
 *
 * Until the admin saves the tonnage check (no row in requirement_trip_charges) nothing but damage is
 * deducted: payable = approved rate - damage, exactly as before.
 */

import { getSection } from '../settings/settings.service.js';

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

export const wheelsOf = (vehicleName) => {
  const m = /(\d+)\s*wheel/i.exec(String(vehicleName || ''));
  return m ? Number(m[1]) : null;
};

/** The amounts the admin sets on Settings > Payments & deductions. */
export const getChargeConfig = () => getSection('payments');

/** Charges by vehicle type: loading charge above / up to 12 wheel; held balance from / below 12 wheel. */
export function chargeRules(vehicleName, cfg) {
  const wheels = wheelsOf(vehicleName);
  const big = wheels !== null && wheels > 12;
  return {
    tarpaulinTonnes: cfg.tarpaulinTonnes,
    loadingCharge: big ? cfg.loadingChargeAbove12 : cfg.loadingChargeUpTo12,
    heldBalance: wheels !== null && wheels >= 12 ? cfg.heldBalanceFrom12 : cfg.heldBalanceBelow12,
  };
}

/**
 * @param {object} i
 * @param {number} i.approvedRate    approved freight for the booked tonnes
 * @param {number} i.plannedTonnes   booked tonnes
 * @param {object|null} i.charges    row of requirement_trip_charges (camelCase) or null
 * @param {number} i.damage          damage found at delivery
 * @param {number} i.advancePaid     advance paid so far
 * @param {number} i.paid            everything paid so far (advance + final)
 */
export function computeSettlement({ approvedRate, plannedTonnes, charges, damage = 0, advancePaid = 0, paid = 0 }) {
  const rate = Number(approvedRate) || 0;
  const damageAmount = Number(damage) || 0;

  if (!charges) {
    const payable = Math.max(rate - damageAmount, 0);
    return {
      approvedRate: rate,
      grossRate: rate,
      plannedTonnes: Number(plannedTonnes) || 0,
      actualTonnes: null,
      extraTonnes: 0,
      extraAmount: 0,
      perTonne: null,
      tarpaulinTonnes: 0,
      payableTonnes: null,
      tarpaulinAmount: 0,
      loadingCharge: 0,
      damage: damageAmount,
      deduction: damageAmount,
      payable,
      heldBalance: 0,
      advanceAmount: 0,
      advancePaid: round2(advancePaid),
      paid: round2(paid),
      balance: Math.max(round2(payable - paid), 0),
      checked: false,
    };
  }

  const planned = Number(charges.plannedTonnes) || Number(plannedTonnes) || 0;
  const actual = Number(charges.actualTonnes);
  const perTonne = planned > 0 ? rate / planned : 0;
  const grossRate = round2(perTonne * actual);
  const tarpaulinTonnes = Math.min(Number(charges.tarpaulinTonnes || 0), actual);
  const tarpaulinAmount = round2(perTonne * tarpaulinTonnes);
  const loadingCharge = Number(charges.loadingCharge || 0);
  const deduction = round2(tarpaulinAmount + loadingCharge + damageAmount);
  const payable = Math.max(round2(grossRate - deduction), 0);
  const netBeforeDamage = Math.max(round2(grossRate - tarpaulinAmount - loadingCharge), 0);
  const heldBalance = Math.min(Number(charges.heldBalance || 0), netBeforeDamage);

  return {
    approvedRate: rate,
    grossRate,
    plannedTonnes: planned,
    actualTonnes: actual,
    extraTonnes: round2(actual - planned),
    extraAmount: round2(grossRate - rate),
    perTonne: round2(perTonne),
    tarpaulinTonnes,
    payableTonnes: round2(actual - tarpaulinTonnes),
    tarpaulinAmount,
    loadingCharge,
    damage: damageAmount,
    deduction,
    payable,
    heldBalance,
    advanceAmount: round2(netBeforeDamage - heldBalance),
    advancePaid: round2(advancePaid),
    paid: round2(paid),
    balance: Math.max(round2(payable - paid), 0),
    checked: true,
  };
}

/** Reads everything from the database (pool or a transaction connection) and returns the settlement. */
export async function loadSettlement(db, requirementId) {
  const [[info]] = await db.query(
    `SELECT r.quantity_tonnes, vt.name AS vehicle_name, a.approved_rate
       FROM requirements r
       JOIN vehicle_types vt ON vt.id = r.vehicle_type_id
       JOIN requirement_rate_approvals a ON a.requirement_id = r.id
      WHERE r.id = ?`,
    [requirementId]
  );
  if (!info) return null;
  const [[c]] = await db.query('SELECT * FROM requirement_trip_charges WHERE requirement_id = ?', [requirementId]);
  const [[d]] = await db.query('SELECT damage_amount FROM requirement_deliveries WHERE requirement_id = ?', [requirementId]);
  const [pay] = await db.query('SELECT payment_type, amount FROM requirement_payments WHERE requirement_id = ?', [requirementId]);
  const advancePaid = pay.filter((p) => p.payment_type === 'advance').reduce((s, p) => s + Number(p.amount), 0);
  const paid = pay.reduce((s, p) => s + Number(p.amount), 0);
  return {
    ...computeSettlement({
      approvedRate: info.approved_rate,
      plannedTonnes: info.quantity_tonnes,
      charges: c
        ? {
            plannedTonnes: c.planned_tonnes,
            actualTonnes: c.actual_tonnes,
            tarpaulinTonnes: c.tarpaulin_tonnes,
            loadingCharge: c.loading_charge,
            heldBalance: c.held_balance,
          }
        : null,
      damage: Number(d?.damage_amount || 0),
      advancePaid,
      paid,
    }),
    rules: chargeRules(info.vehicle_name, await getChargeConfig()),
    vehicleName: info.vehicle_name,
  };
}
