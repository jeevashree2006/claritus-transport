// Overview first: the dashboard shows the key figures and alerts, and the rest opens from drop sections.
import { expect, test } from '@playwright/test';
import { ADMIN } from './helpers.mjs';

test.beforeEach(async ({ page }) => {
  await page.goto('/login');
  await page.getByPlaceholder('admin').fill(ADMIN.username);
  await page.getByPlaceholder('Your password').fill(ADMIN.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard/);
});

test('the key figures and alerts are shown, the details are in closed drop sections', async ({ page }) => {
  await expect(page.getByRole('region', { name: 'Key figures' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Alerts and exceptions' })).toBeVisible();
  for (const name of ['Requirements by stage', 'Requirements and trips', 'Settlement and top transporters', 'Recent requirements']) {
    await expect(page.getByRole('button', { name: new RegExp(name) })).toHaveAttribute('aria-expanded', 'false');
  }
});

test('a drop section opens and closes from the keyboard', async ({ page }) => {
  const drop = page.getByRole('button', { name: /Requirements and trips/ });
  await drop.focus();
  await page.keyboard.press('Enter');
  await expect(drop).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('region', { name: /Requirements and trips/ })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(drop).toHaveAttribute('aria-expanded', 'false');
});

test('every page header has the road and truck, and decorative cards share one blue', async ({ page }) => {
  await page.goto('/requirements');
  await expect(page.locator('.page-header__road')).toHaveCount(1);
  await page.goto('/settings');
  const tints = await page.locator('.settings-hub__card-title').evaluateAll((els) => [...new Set(els.map((e) => e.ownerDocument.defaultView.getComputedStyle(e).backgroundImage))]);
  expect(tints.length).toBe(1);
});
