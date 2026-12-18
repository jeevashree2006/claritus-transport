// Shared helpers for the end-to-end tests: sign in, look up ids, create a requirement through the API.
import { expect } from '@playwright/test';

/** A loading date a few days from today (India time), so tests keep working as the calendar moves on. */
export const futureDate = (days = 3) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(Date.now() + days * 86_400_000));

export const API = process.env.E2E_API_URL || 'http://localhost:5001/api';
export const ADMIN = { username: process.env.E2E_USER || 'admin', password: process.env.E2E_PASSWORD || 'Admin@123' };

/** Signs in through the API and returns the Authorization header. */
export async function authHeaders(request) {
  const res = await request.post(`${API}/auth/login`, { data: ADMIN });
  expect(res.ok(), 'sign-in').toBeTruthy();
  return { Authorization: `Bearer ${(await res.json()).data.token}` };
}

/** The same calls another developer's module makes: look up ids by name, then create the requirement. */
export async function createRequirement(request, headers, { from = 'Chennai', to = 'Bengaluru', vehicle = '10 wheel', ...rest } = {}) {
  const { data: lk } = await (await request.get(`${API}/requirements/lookups`, { headers })).json();
  const id = (list, name) => {
    const hit = list.find((x) => x.name === name);
    expect(hit, `"${name}" in the lookups`).toBeTruthy();
    return hit.id;
  };
  const res = await request.post(`${API}/requirements`, {
    headers,
    data: {
      fromLocationId: id(lk.locations, from),
      toLocationId: id(lk.locations, to),
      material: 'Paper scrap',
      quantityTonnes: 9,
      vehicleTypeId: id(lk.vehicleTypes, vehicle),
      loadingDate: futureDate(),
      salesOrderRef: `PW-${Date.now()}`,
      ...rest,
    },
  });
  expect(res.status(), 'create requirement').toBe(201);
  const body = await res.json();
  return (body.data.requirement || body.data).requirementNo;
}

/** The AI agent's view of a requirement. */
export async function agentView(request, headers, ref) {
  return (await (await request.get(`${API}/agent/requirements/${ref}`, { headers })).json()).data.agent;
}

/* ---------------------------------------------------------------- more helpers (full test suite) */

export const MD = { username: 'md', password: process.env.E2E_MD_PASSWORD || 'Md@12345' };

export const login = (request, creds) => request.post(`${API}/auth/login`, { data: creds });

export async function mdHeaders(request) {
  const res = await login(request, MD);
  expect(res.ok(), 'md sign-in').toBeTruthy();
  return { Authorization: `Bearer ${(await res.json()).data.token}` };
}

/** A random valid 10-digit Indian mobile number (starts with 9). */
export const randomMobile = () => `9${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`;
export const uniq = () => `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`.toUpperCase();

/** Creates a transporter and returns the whole JSON body. Use over = {...} to break a field. */
export async function postTransporter(request, headers, over = {}) {
  const mobile = randomMobile();
  const data = {
    name: `PW Transport ${uniq()}`,
    contactPerson: 'Test Contact',
    mobile,
    whatsapp: mobile,
    city: 'Chennai',
    ...over,
  };
  const res = await request.post(`${API}/transporters`, { headers, data });
  return { res, data, body: await res.json().catch(() => ({})) };
}

/** Id and code of a transporter from a create/get response, whatever the field names are. */
export const transporterOf = (body) => {
  const t = body.data?.transporter || body.data;
  return { id: t.id, code: t.code || t.transporterNo || t.ref || String(t.id) };
};

export const ADMIN2 = { username: 'admin2', password: process.env.E2E_ADMIN2_PASSWORD || 'Admin2@123' };

// A 1x1 PNG, the delivery document in tests.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

/** Uploads a delivery document (at the Delivery step) and verifies it. */
export async function verifyPod(request, headers, ref) {
  const ok = async (res, what) => { if (!res.ok()) throw new Error(`${what}: ${res.status()} ${await res.text()}`); return res.json(); };
  await ok(await request.post(`${API}/agent/requirements/${ref}/documents`, {
    headers: { ...headers, 'content-type': 'image/png', 'x-file-name': 'pod.png' }, data: PNG,
  }), 'upload POD');
  const docs = (await agentView(request, headers, ref)).documents || [];
  const doc = docs[docs.length - 1];
  if (!doc) throw new Error('no delivery document after upload');
  await ok(await request.post(`${API}/agent/requirements/${ref}/documents/${doc.id}/review`, { headers, data: { status: 'verified', note: 'Automated test' } }), 'verify POD');
}

/**
 * The Payment step needs (1) approved bank details for the transporter, entered by one person and approved by another,
 * and (2) a verified delivery document, then the final approval. Needs a second admin user (E2E_ADMIN2_PASSWORD).
 */
export async function giveFinalApproval(request, headers, ref, transporterId) {
  const ok = async (res, what) => { if (!res.ok()) throw new Error(`${what}: ${res.status()} ${await res.text()}`); return res.json(); };
  const t = (await ok(await request.get(`${API}/transporters/${transporterId}`, { headers }), 'get transporter')).data.transporter;
  if (t.bank?.status !== 'approved') {
    await ok(await request.put(`${API}/transporters/${transporterId}`, { headers, data: {
      name: t.name, contactPerson: t.contactPerson, mobile: t.mobile, whatsapp: t.whatsapp, city: t.city, address: t.address || undefined,
      bank: { accountHolder: t.name, bankName: 'HDFC Bank', accountNumber: '123456789012', ifsc: 'HDFC0001234' },
    } }), 'add bank details');
    const res2 = await login(request, ADMIN2);
    if (!res2.ok()) throw new Error('A second admin user (admin2) is needed to approve bank details: create it or set E2E_ADMIN2_PASSWORD');
    const h2 = { Authorization: `Bearer ${(await res2.json()).data.token}` };
    await ok(await request.post(`${API}/transporters/${t.code || transporterId}/bank/approve`, { headers: h2, data: {} }), 'approve bank');
  }
  await ok(await request.post(`${API}/agent/requirements/${ref}/final-approval`, { headers, data: { note: 'Automated test approval' } }), 'final approval');
}

const STAGES = ['quotations', 'rate', 'booking', 'trip', 'delivery', 'payment', 'closed'];
const post = async (request, headers, ref, path, data) => {
  const res = await request.post(`${API}/requirements/${ref}/${path}`, { headers, data });
  expect(res.ok(), `${path}: ${res.status()} ${await res.text()}`).toBeTruthy();
};

/**
 * Creates a requirement and walks it forward to the start of `stage`
 * (quotations, rate, booking, trip, delivery, payment) or all the way to `closed`.
 * Everything goes through the real API, the same calls the screens make.
 */
export async function advanceTo(request, headers, stage = 'quotations', opts = {}) {
  const ref = await createRequirement(request, headers, opts);
  await expect.poll(async () => (await agentView(request, headers, ref)).run?.status, { timeout: 20_000 }).toBe('enquiry_sent');
  await expect.poll(async () => (await agentView(request, headers, ref)).quotes.length, { timeout: 20_000 }).toBeGreaterThanOrEqual(1);
  const quotes = (await agentView(request, headers, ref)).quotes;
  const ids = quotes.map((q) => q.transporterId);
  const ctx = { ref, transporterId: ids[0], transporterIds: ids, rate: 50000 };
  const at = STAGES.indexOf(stage);
  if (at <= 0) return ctx;
  await post(request, headers, ref, 'quotations', { quotes: ids.slice(0, 2).map((transporterId, i) => ({ transporterId, amount: 50000 + i * 3000 })) });
  if (at <= 1) return ctx;
  await post(request, headers, ref, 'rate-approval', { transporterId: ids[0], approvedRate: 50000, note: 'Automated test approval' });
  if (at <= 2) return ctx;
  await post(request, headers, ref, 'booking', { vehicleNo: 'TN 70 AB 4521', driverName: 'Test Driver', driverMobile: '9876543210' });
  if (at <= 3) return ctx;
  for (const milestone of ['loaded', 'departed', 'reached', 'unloaded']) await post(request, headers, ref, 'milestones', { milestone });
  if (at <= 4) return ctx;
  await verifyPod(request, headers, ref);
  await post(request, headers, ref, 'delivery', { podNumber: `POD${uniq()}`, damageAmount: opts.damage || 0, damageNote: opts.damage ? 'Test damage' : undefined });
  if (at <= 5) return ctx;
  await giveFinalApproval(request, headers, ref, ctx.transporterId);
  await post(request, headers, ref, 'payment', { amount: 50000 - (opts.damage || 0), utr: `UTR${uniq()}00000`.slice(0, 20) });
  return ctx;
}
