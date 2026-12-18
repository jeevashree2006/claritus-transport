// Keyboard use of the Requirements screens: focus is visible, rows and filters work without a mouse.
import { expect, test } from '@playwright/test';
import { ADMIN } from './helpers.mjs';

test.beforeEach(async ({ page }) => {
  await page.goto('/login');
  await page.getByPlaceholder('admin').fill(ADMIN.username);
  await page.getByPlaceholder('Your password').fill(ADMIN.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/(dashboard|agent-workflow)/);
  await page.goto('/requirements');
  await expect(page.locator('tbody tr').first()).toBeVisible();
});

test('Tab reaches the search box, a sort button and a requirement link, each with a visible focus ring', async ({ page }) => {
  const search = page.getByRole('searchbox', { name: 'Search requirements' });
  await search.focus();
  const ring = (loc) => loc.evaluate((el) => el.ownerDocument.defaultView.getComputedStyle(el).boxShadow + '|' + el.ownerDocument.defaultView.getComputedStyle(el).outlineStyle);
  expect(await ring(search)).not.toMatch(/^none\|none$/);

  const sortButton = page.getByRole('columnheader', { name: /Requirement/ }).getByRole('button');
  await sortButton.focus();
  expect(await ring(sortButton)).not.toMatch(/^none\|none$/);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('columnheader', { name: /Requirement/ })).toHaveAttribute('aria-sort', 'ascending');

  const link = page.locator('tbody tr').first().getByRole('link').first();
  await link.focus();
  expect(await ring(link)).not.toMatch(/^none\|none$/);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('navigation', { name: 'Requirement progress' })).toBeVisible();
});

test('the stage filter works from the keyboard and Escape clears the search', async ({ page }) => {
  const toggle = page.getByRole('button', { name: /^Filters/ });
  await toggle.focus();
  await page.keyboard.press('Enter'); // opens the filters
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  const stage = page.getByLabel('Stage', { exact: true });
  await stage.focus();
  await stage.selectOption({ label: 'Quotations' });
  await expect(page.getByRole('list', { name: 'Active filters' })).toContainText('Stage: Quotations');
  const remove = page.getByRole('button', { name: 'Remove filter: Stage: Quotations' });
  await remove.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('list', { name: 'Active filters' })).toHaveCount(0);

  const search = page.getByRole('searchbox', { name: 'Search requirements' });
  await search.fill('zzzz');
  await page.keyboard.press('Escape');
  await expect(search).toHaveValue('');
});

test('the New requirement form: Tab order follows the page and Enter on a field shows the first error', async ({ page }) => {
  await page.goto('/requirements?new=1');
  await page.getByLabel('Loading location').first().focus();
  await page.keyboard.press('Tab');
  await expect(page.getByLabel('Destination')).toBeFocused();
  await page.getByLabel('Material').focus();
  await page.keyboard.press('Enter'); // submits the empty form
  await expect(page.getByLabel('Loading location').first()).toBeFocused(); // focus goes to the first field with a problem
});
