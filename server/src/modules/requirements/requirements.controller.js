/**
 * Requirements HTTP handlers: validate input, call the service, send the response.
 */
import { AppError } from '../../utils/AppError.js';
import { sendSuccess } from '../../utils/response.js';
import * as service from './requirements.service.js';
import { flaggedForApproval } from '../agent/agent.vetting.js';
import { agentConfig } from '../agent/agent.config.js';
import { getSetting } from '../settings/settings.service.js';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const toId = (v) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
};

const text = (v) => (typeof v === 'string' ? v.trim() : '');

/** Today's date in India (yyyy-mm-dd): loading dates are planned in local time, whatever the server's clock zone. */
const todayInIndia = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

function isRealDate(s) {
  if (!DATE_RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** Returns { value, errors } - errors is { field: message } for the form. */
function validateCreate(body = {}) {
  const errors = {};
  const value = {
    fromLocationId: toId(body.fromLocationId),
    toLocationId: toId(body.toLocationId),
    // "Other location" on the form: a location not in the list (added to it)
    fromPlace: text(body.fromPlace).replace(/\s+/g, ' ') || null,
    toPlace: text(body.toPlace).replace(/\s+/g, ' ') || null,
    material: text(body.material),
    // a number or a number written as text ("12.5"); true, [5] or "" are not quantities
    quantityTonnes:
      typeof body.quantityTonnes === 'number' || (typeof body.quantityTonnes === 'string' && body.quantityTonnes.trim() !== '')
        ? Number(body.quantityTonnes)
        : NaN,
    vehicleTypeId: toId(body.vehicleTypeId),
    loadingDate: text(body.loadingDate),
    deliveryDate: text(body.deliveryDate) || null,
    salesOrderRef: text(body.salesOrderRef) || null,
  };

  if (value.fromPlace) value.fromLocationId = null;
  if (value.toPlace) value.toLocationId = null;
  if (!value.fromLocationId && !value.fromPlace) errors.fromLocationId = 'Choose the loading location';
  else if (value.fromPlace && (value.fromPlace.length < 2 || value.fromPlace.length > 120)) errors.fromPlace = 'Enter the loading location name (2 to 120 characters)';
  if (!value.toLocationId && !value.toPlace) errors.toLocationId = 'Choose the destination';
  else if (value.toPlace && (value.toPlace.length < 2 || value.toPlace.length > 120)) errors.toPlace = 'Enter the destination name (2 to 120 characters)';
  if (value.fromLocationId && value.fromLocationId === value.toLocationId) {
    errors.toLocationId = 'Destination must be different from the loading location';
  }
  if (value.fromPlace && value.toPlace && value.fromPlace.toLowerCase() === value.toPlace.toLowerCase()) {
    errors.toPlace = 'Destination must be different from the loading location';
  }
  if (!value.material) errors.material = 'Enter the material';
  else if (value.material.length > 200) errors.material = 'Keep the material under 200 characters';
  // Rounded to the 2 decimals the database keeps before checking, so 0.004 t isn't saved as 0.
  if (Number.isFinite(value.quantityTonnes)) value.quantityTonnes = Math.round(value.quantityTonnes * 100) / 100;
  if (!(value.quantityTonnes > 0)) errors.quantityTonnes = 'Enter the quantity in tonnes (at least 0.01)';
  else if (value.quantityTonnes > 1000) errors.quantityTonnes = 'Quantity looks too large';
  if (!value.vehicleTypeId) errors.vehicleTypeId = 'Choose a vehicle type';
  if (!value.loadingDate) errors.loadingDate = 'Choose the loading date';
  else if (!isRealDate(value.loadingDate)) errors.loadingDate = 'Enter a valid date';
  else if (value.loadingDate < todayInIndia()) errors.loadingDate = 'The loading date can’t be in the past';
  if (value.deliveryDate) {
    if (!isRealDate(value.deliveryDate)) errors.deliveryDate = 'Enter a valid date';
    else if (value.loadingDate && value.deliveryDate < value.loadingDate) {
      errors.deliveryDate = 'Delivery date can’t be before the loading date';
    }
  }
  if (value.salesOrderRef && value.salesOrderRef.length > 60) errors.salesOrderRef = 'Keep it under 60 characters';

  return { value, errors };
}

export async function lookups(_req, res) {
  const data = await service.getLookups();
  return sendSuccess(res, { message: 'Requirement lookups.', data });
}

/** ?from=1&to=2, or a name for "Other location": ?fromPlace=Oragadam&to=2 */
export async function distance(req, res) {
  const place = (v) => (text(v).replace(/\s+/g, ' ').length >= 2 ? text(v).replace(/\s+/g, ' ').slice(0, 120) : null);
  const q = {
    fromPlace: place(req.query.fromPlace),
    toPlace: place(req.query.toPlace),
    fromId: toId(req.query.from),
    toId: toId(req.query.to),
  };
  if (q.fromPlace) q.fromId = null;
  if (q.toPlace) q.toId = null;
  if (!(q.fromId || q.fromPlace) || !(q.toId || q.toPlace)) throw new AppError('Choose a loading location and destination.', 400);
  if (q.fromId && q.fromId === q.toId) throw new AppError('Destination must be different from the loading location.', 400);
  const data = await service.getDistance(q);
  return sendSuccess(res, { message: 'Distance estimated.', data });
}

export async function list(req, res) {
  const status = ['open', 'closed', 'all'].includes(req.query.status) ? req.query.status : 'open';
  const data = await service.listRequirements({ status });
  return sendSuccess(res, { message: 'Requirements.', data });
}

export async function get(req, res) {
  const requirement = await service.getRequirement(req.params.ref);
  return sendSuccess(res, { message: 'Requirement.', data: { requirement } });
}

/** 'YYYY-MM-DD' in the company's time zone (Settings > General), `days` from today. */
async function companyDay(days = 0) {
  const timeZone = (await getSetting('general.timeZone').catch(() => null)) || 'Asia/Kolkata';
  const fmt = (tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
  const at = new Date(Date.now() + days * 86400000);
  try {
    return fmt(timeZone).format(at);
  } catch {
    return fmt('Asia/Kolkata').format(at); // a bad time zone in Settings must not block new requirements
  }
}

export async function create(req, res) {
  const { value, errors } = validateCreate(req.body);
  // The form only offers today onwards; typed or API dates are checked here too.
  const [today, lastDay] = await Promise.all([companyDay(0), companyDay(365)]);
  if (value.loadingDate && !errors.loadingDate) {
    if (value.loadingDate < today) errors.loadingDate = 'The loading date can’t be in the past';
    else if (value.loadingDate > lastDay) errors.loadingDate = 'Choose a loading date within the next year';
  }
  if (value.deliveryDate && !errors.deliveryDate && value.deliveryDate > lastDay) {
    errors.deliveryDate = 'Choose a delivery date within the next year';
  }
  if (Object.keys(errors).length > 0) {
    throw new AppError('Check the highlighted fields.', 400, { errors });
  }
  const requirement = await service.createRequirement(value, req.user.id);
  return sendSuccess(res, { status: 201, message: `${requirement.requirementNo} created.`, data: { requirement } });
}

/* ------------------------------------------------------------------ stages */

/** Throws a 400 with field errors if any. */
function check(errors) {
  if (Object.keys(errors).length > 0) throw new AppError('Check the highlighted fields.', 400, { errors });
}

const toAmount = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN;
};

// A truck rate outside this range is almost certainly a typing mistake (₹2, an extra zero...).
// Same minimum the AI agent uses for WhatsApp quotes (AGENT_MIN_QUOTE_AMOUNT, default ₹1,000).
export const MIN_RATE = agentConfig.minQuoteAmount;
export const MAX_RATE = 10000000; // ₹1 crore
const rateError = (n) =>
  !(n > 0) ? 'Enter a valid amount' : n < MIN_RATE ? `A rate must be at least ₹${MIN_RATE.toLocaleString('en-IN')}` : n > MAX_RATE ? 'This amount looks too large' : null;
const NOTE_MAX = 250;

const VEHICLE_NO_RE = /^[A-Z]{2}\s?\d{1,2}\s?[A-Z]{0,3}\s?\d{1,4}$/;
const MOBILE_RE = /^[6-9]\d{9}$/;
const UTR_RE = /^[A-Z0-9]{10,22}$/;
const DATETIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

/** 'YYYY-MM-DDTHH:mm' that is a real date and time (not 2026-02-31T25:99), within a sensible range. */
function realDateTime(value) {
  if (!DATETIME_RE.test(value)) return false;
  const d = new Date(`${value}:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 16) !== value) return false;
  const year = d.getUTCFullYear();
  return year >= 2000 && year <= 2100;
}

const respond = (res, requirement, message) => sendSuccess(res, { message, data: { requirement } });

// Stage 2
export async function sendEnquiry(req, res) {
  const ids = Array.isArray(req.body?.transporterIds) ? [...new Set(req.body.transporterIds.map(toId))] : [];
  check(ids.length && !ids.includes(null) ? {} : { transporterIds: 'Pick at least one transporter' });
  const requirement = await service.sendEnquiry(req.params.ref, { transporterIds: ids }, req.user.id);
  return respond(res, requirement, `Enquiry sent to ${ids.length} transporter${ids.length > 1 ? 's' : ''}.`);
}

// Cancel (any stage before a payment)
export async function cancel(req, res) {
  const reason = text(req.body?.reason);
  const errors = {};
  if (!reason) errors.reason = 'Say why it is cancelled';
  else if (reason.length > NOTE_MAX) errors.reason = `Keep it under ${NOTE_MAX} characters`;
  check(errors);
  const { requirement, bookedTransporter } = await service.cancelRequirement(req.params.ref, { reason }, req.user.id);
  return respond(
    res,
    requirement,
    bookedTransporter
      ? `Requirement cancelled. Call ${bookedTransporter} to tell them – no WhatsApp message was sent.`
      : 'Requirement cancelled.'
  );
}

// Stage 3
export async function recordQuotations(req, res) {
  const raw = Array.isArray(req.body?.quotes) ? req.body.quotes : [];
  const errors = {};
  const quotes = [];
  const seen = new Set();
  for (const q of raw) {
    const transporterId = toId(q?.transporterId);
    const amount = toAmount(q?.amount);
    if (!transporterId) continue;
    // One quote per transporter (the database allows only one): a repeat is an input mistake.
    if (seen.has(transporterId)) {
      errors[`q_${transporterId}`] = 'This transporter is entered twice';
      continue;
    }
    seen.add(transporterId);
    const problem = rateError(amount);
    if (problem) errors[`q_${transporterId}`] = problem;
    else quotes.push({ transporterId, amount });
  }
  if (!quotes.length && !Object.keys(errors).length) errors.quotes = 'Enter at least one quotation';
  check(errors);
  const requirement = await service.recordQuotations(req.params.ref, { quotes }, req.user.id);
  return respond(res, requirement, 'Quotations saved.');
}

// Stage 4
export async function approveRate(req, res) {
  const transporterId = toId(req.body?.transporterId);
  const approvedRate = toAmount(req.body?.approvedRate);
  const note = text(req.body?.note) || null;
  const errors = {};
  if (!transporterId) errors.transporterId = 'Choose a transporter';
  if (!(approvedRate > 0)) errors.approvedRate = 'Enter the final rate';
  else if (rateError(approvedRate)) errors.approvedRate = rateError(approvedRate);
  if (note && note.length > NOTE_MAX) errors.note = `Keep the note under ${NOTE_MAX} characters`;
  check(errors);
  // Transporter check (AI agent): a transporter marked "Check first" needs a written reason.
  const flagged = await flaggedForApproval(req.params.ref, transporterId);
  if (flagged && !note) {
    check({
      note: flagged.checkFailed
        ? 'The transporter check could not run just now. Give a reason for approving, or try again in a minute.'
        : `${flagged.name} is marked "Check first" by the transporter check. Give a reason for approving.`,
    });
  }
  const requirement = await service.approveRate(req.params.ref, { transporterId, approvedRate, note }, req.user.id);
  return respond(res, requirement, 'Rate approved.');
}

// Stage 5
export async function bookVehicle(req, res) {
  const vehicleNo = text(req.body?.vehicleNo).toUpperCase().replace(/\s+/g, ' ');
  const driverName = text(req.body?.driverName);
  // 10 digits, optionally written with +91 or 0 in front (not the last 10 digits of any long number)
  const driverMobile = text(req.body?.driverMobile).replace(/\D/g, '').replace(/^(?:91(?=\d{10}$)|0(?=\d{10}$))/, '');
  const reporting = text(req.body?.expectedReportingAt);
  const errors = {};
  if (!VEHICLE_NO_RE.test(vehicleNo)) errors.vehicleNo = 'Enter the vehicle number, like TN 70 AB 4521';
  if (!driverName) errors.driverName = 'Enter the driver’s name';
  else if (driverName.length > 120) errors.driverName = 'Keep it under 120 characters';
  if (!MOBILE_RE.test(driverMobile)) errors.driverMobile = 'Enter a 10-digit mobile number';
  if (reporting && !realDateTime(reporting)) errors.expectedReportingAt = 'Enter a valid date and time';
  check(errors);
  const requirement = await service.bookVehicle(
    req.params.ref,
    { vehicleNo, driverName, driverMobile, expectedReportingAt: reporting ? `${reporting.replace('T', ' ')}:00` : null },
    req.user.id
  );
  return respond(res, requirement, `Vehicle ${vehicleNo} booked.`);
}

// Stage 6
export async function recordMilestone(req, res) {
  const milestone = text(req.body?.milestone);
  const note = text(req.body?.note) || null;
  const errors = {};
  if (!service.MILESTONES.some((m) => m.key === milestone)) errors.milestone = 'Unknown milestone';
  if (note && note.length > NOTE_MAX) errors.note = `Keep the note under ${NOTE_MAX} characters`;
  check(errors);
  const requirement = await service.recordMilestone(req.params.ref, { milestone, note }, req.user.id);
  return respond(res, requirement, 'Milestone recorded.');
}

// Stage 6: the admin's tonnage check (actual tonnes loaded) and the advance
export async function saveTripCharges(req, res) {
  const actualTonnes = Math.round(Number(req.body?.actualTonnes) * 100) / 100;
  const note = text(req.body?.note) || null;
  const errors = {};
  if (!(actualTonnes > 0)) errors.actualTonnes = 'Enter the tonnes loaded (at least 0.01)';
  else if (actualTonnes > 1000) errors.actualTonnes = 'Quantity looks too large';
  if (note && note.length > NOTE_MAX) errors.note = `Keep the note under ${NOTE_MAX} characters`;
  check(errors);
  const requirement = await service.saveTripCharges(req.params.ref, { actualTonnes, note }, req.user.id);
  return respond(res, requirement, 'Tonnage and deductions saved.');
}

export async function recordAdvance(req, res) {
  const amount = toAmount(req.body?.amount);
  const utr = text(req.body?.utr).toUpperCase();
  const errors = {};
  if (!(amount > 0)) errors.amount = 'Enter the advance paid';
  else if (amount > MAX_RATE) errors.amount = 'This amount looks too large';
  if (!UTR_RE.test(utr)) errors.utr = 'Enter the UTR: 10 to 22 letters and numbers';
  check(errors);
  const requirement = await service.recordAdvance(req.params.ref, { amount, utr }, req.user.id);
  return respond(res, requirement, 'Advance recorded.');
}

// Stage 7
export async function recordDelivery(req, res) {
  const podNumber = text(req.body?.podNumber).toUpperCase();
  const rawDamage = req.body?.damageAmount;
  const damageAmount = rawDamage === '' || rawDamage === undefined || rawDamage === null ? 0 : toAmount(rawDamage);
  const damageNote = text(req.body?.damageNote) || null;
  const errors = {};
  if (!podNumber) errors.podNumber = 'Enter the POD number';
  else if (podNumber.length > 40) errors.podNumber = 'Keep it under 40 characters';
  if (!(damageAmount >= 0)) errors.damageAmount = 'Enter 0 or more';
  else if (damageAmount > MAX_RATE) errors.damageAmount = 'This amount looks too large';
  if (damageAmount > 0 && !damageNote) errors.damageNote = 'Describe the damage or shortage';
  if (damageNote && damageNote.length > NOTE_MAX) errors.damageNote = `Keep it under ${NOTE_MAX} characters`;
  check(errors);
  const requirement = await service.recordDelivery(req.params.ref, { podNumber, damageAmount, damageNote }, req.user.id);
  return respond(res, requirement, 'POD verified.');
}

// Stage 8
export async function recordPayment(req, res) {
  const amount = toAmount(req.body?.amount);
  const utr = text(req.body?.utr).toUpperCase();
  const errors = {};
  if (!(amount > 0)) errors.amount = 'Enter the amount paid';
  else if (amount > MAX_RATE) errors.amount = 'This amount looks too large';
  if (!UTR_RE.test(utr)) errors.utr = 'Enter the UTR: 10 to 22 letters and numbers';
  check(errors);
  const requirement = await service.recordPayment(req.params.ref, { amount, utr }, req.user.id);
  return respond(res, requirement, 'Payment recorded. Trip closed.');
}
