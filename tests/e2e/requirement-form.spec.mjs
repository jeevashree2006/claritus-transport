// The New requirement form: sections, required marks, checks when you leave a field, capacity hint.
import { expect, test } from '@playwright/test';
import { ADMIN, futureDate } from './helpers.mjs';

test.beforeEach(async ({ page }) => {
  await page.goto('/login');
  await page.getByPlaceholder('admin').fill(ADMIN.username);
  await page.getByPlaceholder('Your password').fill(ADMIN.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/(dashboard|agent-workflow)/);
  await page.goto('/requirements?new=1');
  await expect(page.getByRole('heading', { name: 'New requirement' })).toBeVisible();
});

test('the form has three titled sections and marks the required fields', async ({ page }) => {
  for (const name of ['Route', 'Load', 'Dates and reference']) {
    await expect(page.getByRole('group', { name })).toBeVisible();
  }
  // 6 required fields (the 7th star is the "Required fields" note)
  await expect(page.locator('form .field__required')).toHaveCount(7);
  for (const field of ['Loading location', 'Destination', 'Material', 'Quantity (tonnes)', 'Vehicle type', 'Loading date']) {
    await expect(page.getByLabel(field).first()).toHaveAttribute('required', '');
  }
  await expect(page.getByLabel('Sales order reference')).not.toHaveAttribute('required', '');
  await expect(page.getByText('(optional)')).toHaveCount(2);
});

test('leaving an empty required field shows its message right away', async ({ page }) => {
  const material = page.getByLabel('Material');
  await material.focus();
  await page.getByLabel('Quantity (tonnes)').focus(); // leave the material field
  await expect(page.getByText('Enter the material')).toBeVisible();
  await material.fill('Paper scrap');
  await expect(page.getByText('Enter the material')).toHaveCount(0);
});

test('the quantity is checked against the truck when you leave the vehicle', async ({ page }) => {
  await page.getByLabel('Vehicle type').selectOption({ label: '10 wheel (up to 18 t)' });
  await expect(page.getByText('A 10 wheel truck carries up to 18 t')).toBeVisible();
  await page.getByLabel('Quantity (tonnes)').fill('99');
  await page.getByLabel('Vehicle type').focus();
  await page.getByLabel('Material').focus(); // leave the vehicle field
  await expect(page.getByText(/truck carries up to 18 t\. Choose a bigger vehicle/)).toBeVisible();
});

test('a past loading date is refused as soon as you leave the field', async ({ page }) => {
  const date = page.getByLabel('Loading date');
  await date.fill('2020-01-01');
  await page.getByLabel('Material').focus();
  await expect(page.getByText('The loading date can’t be in the past')).toBeVisible();
  await date.fill(futureDate(3));
  await expect(page.getByText('The loading date can’t be in the past')).toHaveCount(0);
});

test('clicking Cancel straight after typing still works (the error line does not push it away)', async ({ page }) => {
  await page.getByLabel('Material').focus();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('heading', { name: 'Requirements' })).toBeVisible();
});

test('a complete form still creates the requirement', async ({ page }) => {
  await page.getByLabel('Loading location').selectOption({ label: 'Chennai, Tamil Nadu' });
  await page.getByLabel('Destination').selectOption({ label: 'Bengaluru, Karnataka' });
  await page.getByLabel('Material').fill('Form test scrap');
  await page.getByLabel('Quantity (tonnes)').fill('9');
  await page.getByLabel('Vehicle type').selectOption({ label: '10 wheel (up to 18 t)' });
  await page.getByLabel('Loading date').fill(futureDate(4));
  await page.getByRole('button', { name: 'Create requirement' }).click();
  await expect(page.getByRole('heading', { name: /REQ-\d+: Chennai to Bengaluru/ })).toBeVisible();
});
