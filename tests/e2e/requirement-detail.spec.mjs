// The requirement page on a phone: progress summary, quote cards, no sideways scrolling.
import { expect, test } from '@playwright/test';
import { ADMIN, advanceTo, authHeaders } from './helpers.mjs';

async function signIn(page) {
  await page.goto('/login');
  await page.getByPlaceholder('admin').fill(ADMIN.username);
  await page.getByPlaceholder('Your password').fill(ADMIN.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/(dashboard|agent-workflow)/);
}

let ctx;
test.beforeAll(async ({ request }) => {
  ctx = await advanceTo(request, await authHeaders(request), 'rate');
});

test('on a phone the progress is a summary with a progress bar, and the page does not scroll sideways', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await signIn(page);
  await page.goto(`/requirements?id=${ctx.ref}`);
  const progress = page.getByRole('navigation', { name: 'Requirement progress' });
  await expect(progress.getByText('Step 4 of 8: Rate approval')).toBeVisible();
  await expect(progress.getByRole('progressbar', { name: 'Steps done' })).toHaveAttribute('aria-valuenow', '3');
  await expect(progress.getByRole('list')).toBeHidden();
  const overflow = await page.locator('html').evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('on a phone the quote is a card with its amount, and choosing it fills the rate', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await signIn(page);
  await page.goto(`/requirements?id=${ctx.ref}`);
  const cards = page.locator('.quote-table tbody tr');
  await expect(cards.first()).toBeVisible();
  await expect(cards.first()).toContainText('₹50,000');
  await cards.first().click();
  await expect(page.getByLabel('Final rate after negotiation (₹)')).toHaveValue('50000');
});

test('on a desktop all eight steps are shown and the summary is not', async ({ page }) => {
  await signIn(page);
  await page.goto(`/requirements?id=${ctx.ref}`);
  const progress = page.getByRole('navigation', { name: 'Requirement progress' });
  await expect(progress.getByRole('listitem')).toHaveCount(8);
  await expect(progress.locator('.stepper-summary')).toBeHidden();
});
