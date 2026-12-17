// What a person sees in the browser: sign in/out, protected pages, requirement list and page, export.
import { expect, test } from '@playwright/test';
import { ADMIN, MD, advanceTo, authHeaders } from './helpers.mjs';

async function signIn(page, creds = ADMIN) {
  await page.goto('/login');
  await page.getByPlaceholder('admin').fill(creds.username);
  await page.getByPlaceholder('Your password').fill(creds.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/(dashboard|agent-workflow)/);
}

const menuLink = (page, name) => page.getByRole('complementary', { name: 'Main navigation' }).getByRole('link', { name });

test.describe('Sign in and out', () => {
  test('admin signs in and sees the dashboard', async ({ page }) => {
    await signIn(page);
    await expect(page.getByRole('heading', { name: /Hello, Administrator/ })).toBeVisible();
  });

  test('MD signs in and sees only the MD menu', async ({ page }) => {
    await signIn(page, MD);
    const menu = page.getByRole('complementary', { name: 'Main navigation' });
    await expect(menu.getByRole('link', { name: 'Success rate' })).toBeVisible();
    await expect(menu.getByRole('link', { name: 'Requirements' })).toHaveCount(0);
    await expect(menu.getByRole('link', { name: 'Transporters' })).toHaveCount(0);
    await expect(menu.getByRole('link', { name: 'Settings' })).toHaveCount(0);
  });

  test('the sign-in page stays put when nothing is entered', async ({ page }) => {
    await page.goto('/login');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/login/);
  });

  test('a protected page redirects to the sign-in page', async ({ page }) => {
    for (const path of ['/requirements', '/transporters', '/settings', '/audit-logs']) {
      await page.goto(path);
      await expect(page, path).toHaveURL(/\/login/);
    }
  });

  test('a broken token sends you back to sign in', async ({ page }) => {
    await signIn(page);
    await page.evaluate(() => {
      for (const store of [localStorage, sessionStorage]) {
        for (const k of Object.keys(store)) store.setItem(k, 'broken-token');
      }
    });
    // the app may redirect to /login while this navigation is still loading, which aborts it - that is fine
    await page.goto('/requirements').catch(() => {});
    await expect(page).toHaveURL(/\/login/);
  });

  test('sign out clears the session', async ({ page }) => {
    await signIn(page);
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/login/);
    await page.goBack().catch(() => {});
    await page.goto('/requirements');
    await expect(page).toHaveURL(/\/login/);
  });
});

test.describe('Requirements screens', () => {
  test('the list shows In progress, Closed and All filters with counts', async ({ page, request }) => {
    await advanceTo(request, await authHeaders(request), 'quotations');
    await signIn(page);
    await menuLink(page, 'Requirements').click();
    for (const label of [/In progress \(\d+\)/, /Closed \(\d+\)/, /All \(\d+\)/]) await expect(page.getByRole('button', { name: label })).toBeVisible();
  });

  test('a requirement page shows the stage steps and the quotation form for each transporter', async ({ page, request }) => {
    const ctx = await advanceTo(request, await authHeaders(request), 'quotations');
    await signIn(page);
    await menuLink(page, 'Requirements').click();
    await page.getByText(ctx.ref, { exact: true }).first().click();
    await expect(page.getByRole('heading', { name: new RegExp(ctx.ref) })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Requirement progress' })).toBeVisible();
    await expect(page.getByRole('heading', { name: /Step 3 of 8: Quotations/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /Save quotations/ })).toBeVisible();
  });

  test('a link to one requirement (/requirements/REQ-0001) opens that requirement', async ({ page, request }) => {
    const ctx = await advanceTo(request, await authHeaders(request), 'quotations');
    await signIn(page);
    await page.goto(`/requirements/${ctx.ref}`);
    await expect(page).toHaveURL(new RegExp(`/requirements\\?id=${ctx.ref}`));
    await expect(page.getByRole('heading', { name: new RegExp(ctx.ref) })).toBeVisible();
  });

  test('/requirements/new opens the create form, not a requirement called "new"', async ({ page }) => {
    await signIn(page);
    await page.goto('/requirements/new');
    await expect(page).toHaveURL(/\/requirements\?new=1/);
    await expect(page.getByRole('heading', { name: 'New requirement' })).toBeVisible();
    await expect(page.getByText('Requirement not found')).toHaveCount(0);
  });

  test('a link to a requirement sends a signed-out visitor to sign in first', async ({ page }) => {
    await page.goto('/requirements/REQ-0001');
    await expect(page).toHaveURL(/\/login/);
  });

  test('the AI agent workflow is not shown on the requirement page', async ({ page, request }) => {
    const ctx = await advanceTo(request, await authHeaders(request), 'quotations');
    await signIn(page);
    await menuLink(page, 'Requirements').click();
    await page.getByText(ctx.ref, { exact: true }).first().click();
    await expect(page.getByRole('heading', { name: /Step 3 of 8/ })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'AI agent' })).toHaveCount(0);
    await expect(page.getByText(/WhatsApp messages \(\d+\)/)).toHaveCount(0);
  });

  test('saving quotes in the form moves to Rate approval', async ({ page, request }) => {
    const ctx = await advanceTo(request, await authHeaders(request), 'quotations');
    await signIn(page);
    await menuLink(page, 'Requirements').click();
    await page.getByText(ctx.ref, { exact: true }).first().click();
    await page.getByPlaceholder('Amount in ₹').first().fill('47000');
    await page.getByRole('button', { name: /Save quotations/ }).click();
    await expect(page.getByRole('heading', { name: /Step 4 of 8/ })).toBeVisible();
  });

  test('export downloads a spreadsheet', async ({ page }) => {
    await signIn(page);
    await menuLink(page, 'Requirements').click();
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export' }).click()]);
    expect(download.suggestedFilename()).toMatch(/\.(xlsx|csv|xls)$/i);
  });
});

test.describe('Other screens', () => {
  for (const [link, heading] of [['Transporters', /Transporters/], ['Agent workflow', /Agent workflow/], ['Success rate', /Success rate/], ['Audit logs', /Audit log/i], ['Settings', /Settings/]]) {
    test(`${link} opens`, async ({ page }) => {
      await signIn(page);
      await menuLink(page, link).click();
      await expect(page.getByRole('heading', { name: heading }).first()).toBeVisible();
    });
  }

  test('dashboard period filter changes without an error', async ({ page }) => {
    await signIn(page);
    await page.locator('main select').first().selectOption('all');
    await expect(page.getByRole('heading', { name: 'Requirements' }).first()).toBeVisible();
  });
});
