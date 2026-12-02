// Playwright end-to-end tests (tests/e2e). Run against a TEST-MODE setup so no real WhatsApp message is sent:
//   API  E2E_API_URL  (default http://localhost:5001/api)  started with WHATSAPP_ACCESS_TOKEN= WHATSAPP_PHONE_NUMBER_ID=
//   Web  E2E_WEB_URL  (default http://localhost:5176)      the web app pointing at that API
//   npm run test:e2e         (npx playwright show-report  for the HTML report)
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 60_000,
  fullyParallel: false, // the tests share one database
  workers: 1,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: process.env.E2E_WEB_URL || 'http://localhost:5176',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
});
