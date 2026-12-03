/**
 * Number formatting for the dashboard (Indian grouping, rupees).
 */

/** ₹9,30,845 (no paise unless they matter). */
export function formatMoney(value) {
  const n = Number(value || 0);
  return `₹${n.toLocaleString('en-IN', { maximumFractionDigits: Number.isInteger(n) ? 0 : 2 })}`;
}

/** Short form for tight spaces: ₹9.3 L, ₹1.2 Cr, ₹46,000. From ₹99.5 L it shows crores, so it never reads ₹100 L. */
export function formatMoneyShort(value) {
  const n = Number(value || 0);
  const abs = Math.abs(n);
  if (abs >= 9.95e6) return `₹${(n / 1e7).toLocaleString('en-IN', { maximumFractionDigits: 1 })} Cr`;
  if (abs >= 1e5) return `₹${(n / 1e5).toLocaleString('en-IN', { maximumFractionDigits: 1 })} L`;
  return `₹${Math.round(n).toLocaleString('en-IN')}`;
}

/** Whole-number share of `part` in `total`, 0 when there is no total. */
export const share = (part, total) => (total > 0 ? Math.round((part / total) * 100) : 0);
