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

test('a requirement created through the API shows with the AI agent and its WhatsApp buttons', async ({ page, request }) => {
  const headers = await authHeaders(request);
  const ref = await createRequirement(request, headers);
  await expect.poll(async () => (await agentView(request, headers, ref)).run?.status, { timeout: 20_000 }).toBe('enquiry_sent');

  await signIn(page);

  // it is in the requirements list
  await page.goto('/requirements');
  await expect(page.getByText(ref, { exact: true })).toBeVisible();

  // its page shows the agent in test mode and the messages with their buttons
  await page.getByText(ref, { exact: true }).click();
  await expect(page.getByRole('heading', { name: new RegExp(`${ref}: Chennai to Bengaluru`) })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'AI agent' })).toBeVisible();
  await expect(page.getByText('WhatsApp: test mode')).toBeVisible();

  await page.getByText(/WhatsApp messages \(\d+\)/).click();
  await expect(page.getByLabel('Buttons sent with this message').first()).toBeVisible();

  // tap a button the way the transporter would (test-mode simulator)
  await page.getByText('Simulate a WhatsApp reply (test mode)').click();
  const tap = page.getByRole('group', { name: 'Tap a WhatsApp button' }).getByRole('button').first();
  await expect(tap).toBeVisible();
  await tap.click();
  await expect(page.getByText(/WhatsApp messages \(\d+\)/)).not.toHaveText(/WhatsApp messages \(0\)/);
});
