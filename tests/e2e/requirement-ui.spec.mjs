// UI tests: the admin signs in and sees what the API created, including the AI agent's WhatsApp chat.
import { expect, test } from '@playwright/test';
import { ADMIN, agentView, authHeaders, createRequirement } from './helpers.mjs';

async function signIn(page) {
  await page.goto('/login');
  await page.getByPlaceholder('admin').fill(ADMIN.username);
  await page.getByPlaceholder('Your password').fill(ADMIN.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard/);
}

test('wrong password is refused on the sign-in page', async ({ page }) => {
  await page.goto('/login');
  await page.getByPlaceholder('admin').fill(ADMIN.username);
  await page.getByPlaceholder('Your password').fill('wrong-password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('Username or password is wrong.')).toBeVisible();
});

test('a requirement created through the API shows the AI agent card but not the WhatsApp message log', async ({ page, request }) => {
  const headers = await authHeaders(request);
  const ref = await createRequirement(request, headers);
  // the agent still does its work in the background (the enquiry goes out) ...
  await expect.poll(async () => (await agentView(request, headers, ref)).run?.status, { timeout: 20_000 }).toBe('enquiry_sent');

  await signIn(page);

  // it is in the requirements list
  await page.goto('/requirements');
  await expect(page.getByText(ref, { exact: true })).toBeVisible();

  // ... its page shows the AI agent card (status and buttons) but NOT the WhatsApp message log (the chat of what was sent)
  await page.getByText(ref, { exact: true }).click();
  await expect(page.getByRole('heading', { name: new RegExp(`${ref}: Chennai to Bengaluru`) })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'AI agent' })).toBeVisible();
  await expect(page.getByText(/WhatsApp messages \(\d+\)/)).toHaveCount(0);
});
