// Stage 1: creating a requirement. Field rules come from the server (the screen only mirrors them).
import { expect, test } from '@playwright/test';
import { API, authHeaders, createRequirement, futureDate, mdHeaders } from './helpers.mjs';

test.describe('Requirement creation rules', () => {
  let headers;
  let lk;
  test.beforeAll(async ({ request }) => {
    headers = await authHeaders(request);
    lk = (await (await request.get(`${API}/requirements/lookups`, { headers })).json()).data;
  });
  const valid = () => ({
    fromLocationId: lk.locations[0].id,
    toLocationId: lk.locations[1].id,
    material: 'Paper scrap',
    quantityTonnes: 9,
    vehicleTypeId: lk.vehicleTypes[0].id,
    loadingDate: futureDate(),
  });
  const create = (data) => request_.post(`${API}/requirements`, { headers, data });
  let request_;
  test.beforeEach(({ request }) => {
    request_ = request;
  });

  test('create a requirement with valid data', async ({ request }) => {
    const ref = await createRequirement(request, headers);
    const got = await (await request.get(`${API}/requirements/${ref}`, { headers })).json();
    expect(got.data.requirement.requirementNo).toBe(ref);
  });

  test('same loading location and destination is rejected', async () => {
    const res = await create({ ...valid(), toLocationId: valid().fromLocationId });
    expect(res.status()).toBe(400);
    expect((await res.json()).data.errors.toLocationId).toBe('Destination must be different from the loading location');
  });

  test('missing loading location and destination', async () => {
    const res = await create({ ...valid(), fromLocationId: null, toLocationId: null });
    expect(res.status()).toBe(400);
    const e = (await res.json()).data.errors;
    expect(e.fromLocationId).toBeTruthy();
    expect(e.toLocationId).toBeTruthy();
  });

  test('the vehicle types are 8, 10, 12, 14 and 18 wheel', async () => {
    const names = lk.vehicleTypes.map((v) => v.name);
    for (const n of ['8 wheel', '10 wheel', '12 wheel', '14 wheel', '18 wheel']) expect(names).toContain(n);
  });

  for (const [label, quantityTonnes, msg] of [['zero', 0, 'Enter the quantity in tonnes (at least 0.01)'], ['negative', -5, 'Enter the quantity in tonnes (at least 0.01)'], ['too large', 5000, 'Quantity looks too large']]) {
    test(`quantity must be sensible (${label})`, async () => {
      const res = await create({ ...valid(), quantityTonnes });
      expect(res.status()).toBe(400);
      expect((await res.json()).data.errors.quantityTonnes).toBe(msg);
    });
  }

  test('material is required', async () => {
    const res = await create({ ...valid(), material: '   ' });
    expect(res.status()).toBe(400);
    expect((await res.json()).data.errors.material).toBe('Enter the material');
  });

  test('loading date must be a real date', async () => {
    const res = await create({ ...valid(), loadingDate: '2026-02-31' });
    expect(res.status()).toBe(400);
    expect((await res.json()).data.errors.loadingDate).toBe('Enter a valid date');
  });

  test('a loading date in the past is refused, today and later are accepted', async () => {
    const past = await create({ ...valid(), loadingDate: futureDate(-1) });
    expect(past.status()).toBe(400);
    expect((await past.json()).data.errors.loadingDate).toBe('The loading date can’t be in the past');
    expect((await create({ ...valid(), loadingDate: futureDate(0) })).status()).toBe(201);
  });

  test('delivery date cannot be before the loading date', async () => {
    const res = await create({ ...valid(), loadingDate: futureDate(5), deliveryDate: futureDate(2) });
    expect(res.status()).toBe(400);
    expect((await res.json()).data.errors.deliveryDate).toBeTruthy();
  });

  test('an unknown vehicle type is refused', async () => {
    const res = await create({ ...valid(), vehicleTypeId: 999999 });
    expect(res.status()).toBe(400);
    expect((await res.json()).message).toBe('Choose a valid vehicle type.');
  });

  test('requirement that does not exist', async ({ request }) => {
    const res = await request.get(`${API}/requirements/REQ-999999`, { headers });
    expect(res.status()).toBe(404);
    expect((await res.json()).message).toBe('Requirement not found.');
  });

  test('requirement list filters: open, closed and all add up', async ({ request }) => {
    const count = async (s) => (await (await request.get(`${API}/requirements?status=${s}`, { headers })).json()).data;
    const [open, closed, all] = await Promise.all([count('open'), count('closed'), count('all')]);
    const n = (d) => (Array.isArray(d) ? d : d.requirements || d.items || []).length;
    expect(n(open) + n(closed)).toBe(n(all));
  });

  test('MD has no access to the Requirements module', async ({ request }) => {
    const md = await mdHeaders(request);
    expect((await request.get(`${API}/requirements`, { headers: md })).status()).toBe(403);
    expect((await request.post(`${API}/requirements`, { headers: md, data: valid() })).status()).toBe(403);
  });

  test('distance is worked out by the server, a client-sent distance is ignored', async ({ request }) => {
    const ref = await createRequirement(request, headers, { distanceKm: 1 });
    const got = (await (await request.get(`${API}/requirements/${ref}`, { headers })).json()).data.requirement;
    expect(JSON.stringify(got)).not.toMatch(/"distanceKm":1[,}]/);
  });
});
