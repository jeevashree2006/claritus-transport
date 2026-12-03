/** Display helpers for the Requirements module (Indian locale). */

export const formatNumber = (n) => Number(n || 0).toLocaleString('en-IN');

/** 23200 -> '₹23,200' */
export const formatMoney = (n) =>
  `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

export const formatTonnes = (n) =>
  `${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })} t`;

/** 'YYYY-MM-DD' -> '28 Nov 2026' */
export function formatDate(value) {
  if (!value) return '';
  const d = new Date(`${value}T00:00:00`);
  return Number.isNaN(d.getTime())
    ? value
    : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

/** ISO timestamp -> '26 Nov 2026' in local time (slicing the UTC string can give the day before). */
export function formatDay(value) {
  if (!value) return '';
  const d = new Date(value);
  return Number.isNaN(d.getTime())
    ? ''
    : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

/**
 * Typed amount -> number. Commas and spaces are ignored ('1,500' -> 1500).
 * Returns null when empty and NaN when it isn't a plain number.
 */
export function parseAmount(value) {
  const text = String(value ?? '').replace(/[,\s]/g, '');
  if (text === '') return null;
  return /^\d+(\.\d+)?$/.test(text) ? Number(text) : NaN;
}

/**
 * Typed mobile number -> 10 digits, or '' when it isn't a valid Indian mobile.
 * Spaces and dashes are ignored; a leading +91 / 91 (12 digits) or 0 (11 digits) is dropped.
 */
export function normalizeMobile(value) {
  let digits = String(value ?? '').trim().replace(/[\s-]/g, '');
  if (/^\+91\d{10}$/.test(digits)) digits = digits.slice(3);
  else if (/^91\d{10}$/.test(digits)) digits = digits.slice(2);
  else if (/^0\d{10}$/.test(digits)) digits = digits.slice(1);
  return /^[6-9]\d{9}$/.test(digits) ? digits : '';
}

/** Rate limits the server checks too (₹1,000 to ₹1 crore). */
export const RATE_MIN = 1000;
export const RATE_MAX = 10000000;
export function rateError(value, empty) {
  const n = parseAmount(value);
  if (n === null) return empty;
  if (!Number.isFinite(n) || n <= 0) return 'Enter a valid amount';
  if (n < RATE_MIN) return 'A rate must be at least ₹1,000';
  if (n > RATE_MAX) return 'A rate can be at most ₹1 crore';
  return '';
}

/** ISO timestamp -> '26 Nov, 2:30 pm' */
export function formatDateTime(value) {
  if (!value) return '';
  const d = new Date(value);
  return Number.isNaN(d.getTime())
    ? ''
    : d.toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}

/** Today as 'YYYY-MM-DD' in local time (for date inputs). */
export function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
