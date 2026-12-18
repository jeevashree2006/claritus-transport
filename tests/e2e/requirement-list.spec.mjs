// The Requirements list: search, sort, pages, filters, row links and the phone layout.
import { expect, test } from '@playwright/test';
import { ADMIN, authHeaders, createRequirement, futureDate, uniq } from './helpers.mjs';

async function signIn(page) {
  await page.goto('/login');
  await page.getByPlaceholder('admin').fill(ADMIN.username);
  await page.getByPlaceholder('Your password').fill(ADMIN.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/(dashboard|agent-workflow)/);
}

const summary = (page) => page.locator('.pagination__summary');
const rows = (page) => page.locator('tbody tr');
const openFilters = (page) => page.getByRole('button', { name: /^Filters/ }).click();

test.describe('Requirements list', () => {
  let ref;
  let material;

  test.beforeAll(async ({ request }) => {
    const headers = await authHeaders(request);
    material = `Zebra ${uniq()}`;
    ref = await createRequirement(request, headers, { material, vehicle: '14 wheel', quantityTonnes: 9, loadingDate: futureDate(5) });
  });

  test.beforeEach(async ({ page }) => {
    await signIn(page);
    await page.goto('/requirements');
    await expect(rows(page).first()).toBeVisible();
  });

  test('search finds one requirement by its material, and says so when nothing matches', async ({ page }) => {
    const box = page.getByRole('searchbox', { name: 'Search requirements' });
    await box.fill(material);
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page).first()).toContainText(ref);
    await expect(summary(page)).toHaveText('Showing 1–1 of 1');

    await box.fill(`${material} nothing-like-this`);
    await expect(page.getByText(/No requirements match/)).toBeVisible();
    await page.getByRole('button', { name: 'Clear search' }).first().click();
    await expect(box).toHaveValue('');
    await expect(rows(page).first()).toBeVisible();
  });

  test('headers sort ascending, then descending, then back to the newest first', async ({ page }) => {
    const first = () => rows(page).first().locator('td').first().innerText();
    const num = async () => Number((await first()).match(/REQ-(\d+)/)[1]);
    const newest = await num();
    const header = page.getByRole('columnheader', { name: /Requirement/ });

    await header.getByRole('button').click();
    await expect(header).toHaveAttribute('aria-sort', 'ascending');
    expect(await num()).toBeLessThan(newest);

    await header.getByRole('button').click();
    await expect(header).toHaveAttribute('aria-sort', 'descending');
    expect(await num()).toBe(newest);

    await header.getByRole('button').click();
    await expect(header).toHaveAttribute('aria-sort', 'none');
  });

  test('pages: rows per page and the next page', async ({ page }) => {
    await page.getByLabel('Rows per page').selectOption('10');
    await expect(summary(page)).toHaveText(/^Showing 1–10 of \d+$/);
    await expect(rows(page)).toHaveCount(10);
    await page.getByRole('button', { name: 'Next page' }).click();
    await expect(summary(page)).toHaveText(/^Showing 11–20 of \d+$/);
    await expect(page.getByRole('button', { name: 'Page 2' })).toHaveAttribute('aria-current', 'page');
  });

  test('vehicle filter shows a chip, narrows the rows, and Clear all removes it', async ({ page }) => {
    await openFilters(page);
    await page.getByLabel('Vehicle', { exact: true }).selectOption('14 wheel');
    await expect(page.getByRole('list', { name: 'Active filters' })).toContainText('Vehicle: 14 wheel');
    await page.getByRole('searchbox', { name: 'Search requirements' }).fill(material);
    await expect(rows(page)).toHaveCount(1);

    await page.getByLabel('Vehicle', { exact: true }).selectOption('8 wheel');
    await expect(page.getByText(/No requirements match/)).toBeVisible();

    await page.getByRole('button', { name: 'Clear all' }).click();
    await expect(page.getByRole('list', { name: 'Active filters' })).toHaveCount(0);
    await expect(page.getByLabel('Vehicle', { exact: true })).toHaveValue('');
  });

  test('loading date range keeps the requirement inside it and drops it outside', async ({ page }) => {
    await page.getByRole('searchbox', { name: 'Search requirements' }).fill(material);
    await openFilters(page);
    await page.getByLabel('Loading from', { exact: true }).fill(futureDate(4));
    await page.getByLabel('Loading until', { exact: true }).fill(futureDate(6));
    await expect(rows(page)).toHaveCount(1);

    await page.getByLabel('Loading until', { exact: true }).fill(futureDate(4));
    await expect(page.getByText(/No requirements match/)).toBeVisible();
  });

  test('a link from the dashboard (?stage=3) opens the list on that stage', async ({ page }) => {
    await page.goto('/requirements?stage=3');
    await expect(page.getByRole('button', { name: /^Filters/ })).toContainText('1'); // one filter is on
    await openFilters(page);
    await expect(page.getByLabel('Stage', { exact: true })).toHaveValue('3');
    await expect(page.getByRole('list', { name: 'Active filters' })).toContainText('Stage: Quotations');
    await page.getByRole('button', { name: 'Remove filter: Stage: Quotations' }).click();
    await expect(page).toHaveURL(/\/requirements$/);
  });

  test('the requirement number is a real link, and a plain click opens the requirement', async ({ page }) => {
    await page.getByRole('searchbox', { name: 'Search requirements' }).fill(material);
    const link = rows(page).first().getByRole('link', { name: new RegExp(ref) });
    await expect(link).toHaveAttribute('href', `/requirements?id=${ref}`);
    await link.click();
    await expect(page.getByRole('heading', { name: new RegExp(ref) })).toBeVisible();
  });

  test('on a phone each requirement is a card that shows its stage', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto('/requirements');
    await page.getByRole('searchbox', { name: 'Search requirements' }).fill(material);
    const card = rows(page).first();
    await expect(card).toContainText(ref);
    await expect(card.getByText(/Quotations|Enquiry|Rate approval/).first()).toBeVisible();
    await expect(card.getByText('Chennai → Bengaluru')).toBeVisible();
    await expect(card.locator('td').last()).toBeHidden(); // the long "last update" text is left out of the card
  });
});
