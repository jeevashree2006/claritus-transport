// API tests: what another developer's module does to send us a requirement, and what the AI agent does next.
import { expect, test } from '@playwright/test';
import { API, agentView, authHeaders, createRequirement } from './helpers.mjs';

test.describe('Requirement API (another module creates requirements)', () => {
  let headers;
  test.beforeAll(async ({ request }) => {
    headers = await authHeaders(request);
  });

  test('requires sign-in', async ({ request }) => {
    const res = await request.post(`${API}/requirements`, { data: {} });
    expect(res.status()).toBe(401);
  });

  test('refuses a requirement with missing fields', async ({ request }) => {
    const res = await request.post(`${API}/requirements`, { headers, data: { material: 'Paper scrap' } });
    expect(res.status()).toBe(400);
  });

  test('creates a requirement and the AI agent sends the enquiry', async ({ request }) => {
    const ref = await createRequirement(request, headers);
    expect(ref).toMatch(/^REQ-\d+$/);

    // readable by the other module afterwards
    const detail = await request.get(`${API}/requirements/${ref}`, { headers });
    expect(detail.ok()).toBeTruthy();

    // within a few seconds the agent picks transporters and sends the WhatsApp enquiry (test mode)
    await expect.poll(async () => (await agentView(request, headers, ref)).run?.status, { timeout: 20_000 }).toBe('enquiry_sent');
    const agent = await agentView(request, headers, ref);
    expect(agent.testMode, 'must run in WhatsApp test mode').toBe(true);
    expect(agent.quotes.length).toBeGreaterThan(0);
  });

  test('a transporter taps the buttons and the chat moves on one question at a time', async ({ request }) => {
    const ref = await createRequirement(request, headers);
    await expect.poll(async () => (await agentView(request, headers, ref)).run?.status, { timeout: 20_000 }).toBe('enquiry_sent');

    let agent = await agentView(request, headers, ref);
    const t = agent.quotes[0];
    const reply = (text) => request.post(`${API}/agent/requirements/${ref}/simulate-reply`, { headers, data: { transporterId: t.transporterId, text } });

    // language first if they never chose one
    if (t.step === 'language') expect((await reply('English')).ok()).toBeTruthy();
    agent = await agentView(request, headers, ref);
    const lang = agent.quotes.find((q) => q.transporterId === t.transporterId).language;

    // "truck available" -> asked for the rate
    expect((await reply(lang === 'ta' ? '✅ வண்டி இருக்கு' : '✅ Truck available')).ok()).toBeTruthy();
    agent = await agentView(request, headers, ref);
    expect(agent.quotes.find((q) => q.transporterId === t.transporterId).step).toMatch(/^rate/);

    // a typed rate is read and saved
    expect((await reply('46000')).ok()).toBeTruthy();
    agent = await agentView(request, headers, ref);
    const q = agent.quotes.find((x) => x.transporterId === t.transporterId);
    expect(q.amount).toBe(46000);
    expect(q.state).toBe('quoted');
  });

  test('typed requests are understood ("English la venum", "call pannunga")', async ({ request }) => {
    const ref = await createRequirement(request, headers);
    await expect.poll(async () => (await agentView(request, headers, ref)).run?.status, { timeout: 20_000 }).toBe('enquiry_sent');
    let agent = await agentView(request, headers, ref);
    const t = agent.quotes[0];
    const reply = (text) => request.post(`${API}/agent/requirements/${ref}/simulate-reply`, { headers, data: { transporterId: t.transporterId, text } });
    if (t.step === 'language') await reply('தமிழ்');

    await reply('English la venum');
    agent = await agentView(request, headers, ref);
    expect(agent.quotes.find((q) => q.transporterId === t.transporterId).language).toBe('en');
    expect(agent.log.some((m) => m.direction === 'out' && m.body.includes("I'll continue in English"))).toBe(true);

    await reply('call pannunga');
    agent = await agentView(request, headers, ref);
    expect(agent.log.some((m) => m.direction === 'out' && m.kind === 'manager')).toBe(true);
  });
});
