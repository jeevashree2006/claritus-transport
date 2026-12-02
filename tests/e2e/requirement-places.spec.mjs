// Truck types by wheels, and "Other location" (a location not in the list) on the requirement form and the API.
import { expect, test } from '@playwright/test';
import { ADMIN, API, authHeaders } from './helpers.mjs';

const WHEELS = ['8 wheel', '10 wheel', '12 wheel', '14 wheel', '18 wheel'];
const uniquePlace = (prefix) => `${prefix} ${Date.now().toString(36)}`;

test.describe('API: truck types and other locations', () => {
  let headers;
  let lk;
  test.beforeAll(async ({ request }) => {
    headers = await authHeaders(request);
    lk = (await (await request.get(`${API}/requirements/lookups`, { headers })).json()).data;
  });

  test('the truck types are 8, 10, 12, 14 and 18 wheel', async () => {
    expect(lk.vehicleTypes.map((v) => v.name)).toEqual(WHEELS);
  });

  test('another location with a distance creates the requirement and joins the list', async ({ request }) => {
    const place = uniquePlace('Sriperumbudur');
    const res = await request.post(`${API}/requirements`, {
      headers,
      data: {
        fromPlace: place,
        toLocationId: lk.locations.find((l) => l.name === 'Bengaluru').id,
        distanceKm: 320,
        material: 'Paper scrap',
        quantityTonnes: 9,
        vehicleTypeId: lk.vehicleTypes.find((v) => v.name === '12 wheel').id,
        loadingDate: '2026-12-20',
      },
    });
    expect(res.status()).toBe(201);
    const r = (await res.json()).data.requirement;
    expect(r.from.name).toBe(place);
    expect(r.distanceKm).toBe(320);

    const after = (await (await request.get(`${API}/requirements/lookups`, { headers })).json()).data;
    expect(after.locations.some((l) => l.name === place)).toBe(true);
  });

  test('another location without a distance is refused with a field error', async ({ request }) => {
    const res = await request.post(`${API}/requirements`, {
      headers,
      data: {
        fromLocationId: lk.locations.find((l) => l.name === 'Chennai').id,
        toPlace: uniquePlace('Tirupur'),
        material: 'Paper scrap',
        quantityTonnes: 9,
        vehicleTypeId: lk.vehicleTypes[0].id,
        loadingDate: '2026-12-20',
      },
    });
    expect(res.status()).toBe(400);
    expect((await res.json()).data.errors.distanceKm).toBeTruthy();
  });
});

test('the form offers wheel types and "Other location" with a distance box', async ({ page }) => {
  await page.goto('/login');
  await page.getByPlaceholder('admin').fill(ADMIN.username);
  await page.getByPlaceholder('Your password').fill(ADMIN.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard/);

  await page.goto('/requirements?new=1');
  if (!(await page.getByLabel('Loading location').isVisible().catch(() => false))) {
    await page.goto('/requirements');
    await page.getByRole('button', { name: 'New requirement' }).first().click();
  }

  // truck types by wheels
  const vehicle = page.getByLabel('Vehicle type');
  for (const w of WHEELS) await expect(vehicle.locator('option', { hasText: new RegExp(`^${w} \\(`) })).toHaveCount(1);

  // "Other location": a name box and a distance box appear
  await page.getByLabel('Loading location').selectOption({ label: 'Other location' });
  const place = uniquePlace('Oragadam');
  await page.getByLabel('Loading location name').fill(place);
  await page.getByLabel('Destination').selectOption({ label: 'Coimbatore, Tamil Nadu' });
  await expect(page.getByLabel('Distance (km)')).toBeVisible();

  await page.getByLabel('Material').fill('Paper scrap');
  await page.getByLabel('Quantity (tonnes)').fill('9');
  await vehicle.selectOption({ label: '14 wheel (up to 30 t)' });
  await page.getByLabel('Loading date').fill('2026-12-21');

  // the distance is required for a location not in the list
  await page.getByRole('button', { name: 'Create requirement' }).click();
  await expect(page.getByText('Enter the distance in km')).toBeVisible();

  await page.getByLabel('Distance (km)').fill('480');
  await page.getByRole('button', { name: 'Create requirement' }).click();
  await expect(page.getByRole('heading', { name: new RegExp(`REQ-\\d+: ${place} to Coimbatore`) })).toBeVisible();
});
