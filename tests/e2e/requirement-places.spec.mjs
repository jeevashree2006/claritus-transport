// Truck types by wheels, and "Other location" (a location not in the list) on the requirement form and the API.
// A new location is looked up on the map (OpenStreetMap) and its distance is estimated; nobody types a distance.
import { expect, test } from '@playwright/test';
import { ADMIN, API, authHeaders, futureDate } from './helpers.mjs';

const WHEELS = ['8 wheel', '10 wheel', '12 wheel', '14 wheel', '18 wheel'];

test.describe('API: truck types and other locations', () => {
  let headers;
  let lk;
  test.beforeAll(async ({ request }) => {
    headers = await authHeaders(request);
    lk = (await (await request.get(`${API}/requirements/lookups`, { headers })).json()).data;
  });
  const base = () => ({
    material: 'Paper scrap',
    quantityTonnes: 9,
    vehicleTypeId: lk.vehicleTypes.find((v) => v.name === '12 wheel').id,
    loadingDate: futureDate(),
  });

  test('the truck types are 8, 10, 12, 14 and 18 wheel', async () => {
    expect(lk.vehicleTypes.map((v) => v.name)).toEqual(WHEELS);
  });

  test('distance preview finds another location on the map', async ({ request }) => {
    const res = await request.get(`${API}/requirements/distance`, {
      headers,
      params: { fromPlace: 'Sriperumbudur', to: lk.locations.find((l) => l.name === 'Bengaluru').id },
    });
    expect(res.ok()).toBeTruthy();
    const d = (await res.json()).data;
    expect(d.from.found).toContain('Sriperumbudur');
    expect(d.distanceKm).toBeGreaterThan(250);
    expect(d.distanceKm).toBeLessThan(450);
  });

  test('another location is placed on the map, the distance is estimated, and it joins the list', async ({ request }) => {
    const res = await request.post(`${API}/requirements`, {
      headers,
      data: { ...base(), fromPlace: 'Sriperumbudur', toLocationId: lk.locations.find((l) => l.name === 'Bengaluru').id },
    });
    expect(res.status()).toBe(201);
    const r = (await res.json()).data.requirement;
    expect(r.from.name).toBe('Sriperumbudur');
    expect(r.distanceKm).toBeGreaterThan(250);

    const after = (await (await request.get(`${API}/requirements/lookups`, { headers })).json()).data;
    expect(after.locations.some((l) => l.name === 'Sriperumbudur')).toBe(true);
  });

  test('a location that is not on the map is refused with a clear message', async ({ request }) => {
    const res = await request.post(`${API}/requirements`, {
      headers,
      data: { ...base(), fromLocationId: lk.locations.find((l) => l.name === 'Chennai').id, toPlace: 'Qzxwvplace Nowhere' },
    });
    expect(res.status()).toBe(400);
    expect((await res.json()).data.errors.toPlace).toContain('couldn’t find'.replace('’', "'"));
  });

  test('a distance sent by a client is ignored (it is always estimated)', async ({ request }) => {
    const res = await request.post(`${API}/requirements`, {
      headers,
      data: {
        ...base(),
        fromLocationId: lk.locations.find((l) => l.name === 'Chennai').id,
        toLocationId: lk.locations.find((l) => l.name === 'Bengaluru').id,
        distanceKm: 9,
      },
    });
    expect(res.status()).toBe(201);
    expect((await res.json()).data.requirement.distanceKm).toBeGreaterThan(250);
  });
});

test('the form offers wheel types and "Other location" without a distance box', async ({ page }) => {
  await page.goto('/login');
  await page.getByPlaceholder('admin').fill(ADMIN.username);
  await page.getByPlaceholder('Your password').fill(ADMIN.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard/);
  await page.goto('/requirements?new=1');

  // truck types by wheels
  const vehicle = page.getByLabel('Vehicle type');
  for (const w of WHEELS) await expect(vehicle.locator('option', { hasText: new RegExp(`^${w} \\(`) })).toHaveCount(1);

  // "Other location": a name box, found on the map, and no distance box
  await page.getByLabel('Loading location').selectOption({ label: 'Other location' });
  await page.getByLabel('Destination').selectOption({ label: 'Coimbatore, Tamil Nadu' });
  await page.getByLabel('Loading location name').fill('Sriperumbudur');
  await expect(page.getByText(/^Found on the map: Sriperumbudur/)).toBeVisible({ timeout: 15_000 });
  await expect(page.getByLabel('Distance (km)')).toHaveCount(0);
  await expect(page.getByText(/\d+\s*km/).first()).toBeVisible();

  await page.getByLabel('Material').fill('Paper scrap');
  await page.getByLabel('Quantity (tonnes)').fill('9');
  await vehicle.selectOption({ label: '14 wheel (up to 30 t)' });
  await page.getByLabel('Loading date').fill(futureDate(4));
  await page.getByRole('button', { name: 'Create requirement' }).click();
  await expect(page.getByRole('heading', { name: /REQ-\d+: Sriperumbudur to Coimbatore/ })).toBeVisible();
});
