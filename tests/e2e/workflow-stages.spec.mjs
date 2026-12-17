// Stages 2 to 8, driven through the real API. Each test builds its own requirement.
import { expect, test } from '@playwright/test';
import { API, advanceTo, agentView, authHeaders, createRequirement, giveFinalApproval, uniq } from './helpers.mjs';

let headers;
test.beforeAll(async ({ request }) => {
  headers = await authHeaders(request);
});
const act = (request, ref, path, data) => request.post(`${API}/requirements/${ref}/${path}`, { headers, data });
const message = async (res) => (await res.json()).message;

test.describe('Enquiry and quotations (stages 2 and 3)', () => {
  test('the agent picks transporters for a new requirement', async ({ request }) => {
    const { transporterIds } = await advanceTo(request, headers, 'quotations');
    expect(transporterIds.length).toBeGreaterThanOrEqual(1);
    expect(transporterIds.length).toBeLessThanOrEqual(6);
  });

  test('quotes are recorded and the requirement moves to rate approval', async ({ request }) => {
    const ctx = await advanceTo(request, headers, 'quotations');
    const res = await act(request, ctx.ref, 'quotations', { quotes: [{ transporterId: ctx.transporterIds[0], amount: 48000 }] });
    expect(res.status()).toBe(200);
    const got = JSON.stringify(await (await request.get(`${API}/requirements/${ctx.ref}`, { headers })).json());
    expect(got).toContain('48000');
  });

  test('a quote for a transporter that was not asked is refused', async ({ request }) => {
    const ctx = await advanceTo(request, headers, 'quotations');
    const res = await act(request, ctx.ref, 'quotations', { quotes: [{ transporterId: 999999, amount: 48000 }] });
    expect(res.status()).toBe(400);
    expect(await message(res)).toBe('Quotes can only be recorded for transporters who were sent the enquiry.');
  });

  for (const amount of [0, -100]) {
    test(`a quote of ${amount} is refused`, async ({ request }) => {
      const ctx = await advanceTo(request, headers, 'quotations');
      const res = await act(request, ctx.ref, 'quotations', { quotes: [{ transporterId: ctx.transporterIds[0], amount }] });
      expect(res.status()).toBe(400);
    });
  }

  test('saving no quotes at all is refused', async ({ request }) => {
    const ctx = await advanceTo(request, headers, 'quotations');
    const res = await act(request, ctx.ref, 'quotations', { quotes: [] });
    expect(res.status()).toBe(400);
    expect((await res.json()).data.errors.quotes).toBe('Enter at least one quotation');
  });

  test('a stage cannot be done out of order', async ({ request }) => {
    const ctx = await advanceTo(request, headers, 'quotations');
    const res = await act(request, ctx.ref, 'booking', { vehicleNo: 'TN 70 AB 4521', driverName: 'X', driverMobile: '9876543210' });
    expect(res.status()).toBe(409);
    expect(await message(res)).toMatch(/This requirement is at .*, not .*/);
  });
});

test.describe('Rate approval (stage 4)', () => {
  test('approve a rate for a transporter that quoted', async ({ request }) => {
    const ctx = await advanceTo(request, headers, 'rate');
    const res = await act(request, ctx.ref, 'rate-approval', { transporterId: ctx.transporterId, approvedRate: 50000, note: 'Lowest quote' });
    expect(res.status()).toBe(200);
  });

  test('only a transporter who sent a quotation can be chosen', async ({ request }) => {
    const ctx = await advanceTo(request, headers, 'rate');
    const res = await act(request, ctx.ref, 'rate-approval', { transporterId: ctx.transporterIds[ctx.transporterIds.length - 1], approvedRate: 50000, note: 'x' });
    // the last transporter only quoted if there were just two; otherwise it must be refused
    if (ctx.transporterIds.length > 2) {
      expect(res.status()).toBe(400);
      expect(await message(res)).toBe('Choose a transporter who sent a quotation.');
    }
  });

  test('the final rate and the transporter are required', async ({ request }) => {
    const ctx = await advanceTo(request, headers, 'rate');
    const res = await act(request, ctx.ref, 'rate-approval', {});
    expect(res.status()).toBe(400);
    const e = (await res.json()).data.errors;
    expect(e.transporterId).toBeTruthy();
    expect(e.approvedRate).toBeTruthy();
  });

  test('booking is blocked until a rate is approved', async ({ request }) => {
    const ctx = await advanceTo(request, headers, 'rate');
    const res = await act(request, ctx.ref, 'booking', { vehicleNo: 'TN 70 AB 4521', driverName: 'X', driverMobile: '9876543210' });
    expect(res.status()).toBe(409);
  });

  test('the agent does not approve by itself', async ({ request }) => {
    const ctx = await advanceTo(request, headers, 'rate');
    await new Promise((r) => setTimeout(r, 4000));
    const got = (await (await request.get(`${API}/requirements/${ctx.ref}`, { headers })).json()).data.requirement;
    expect(got.currentStage, 'still at stage 4, Rate approval').toBe(4);
    expect(got.rateApproval ?? null).toBeNull();
  });

  test('the approval is written to the audit log', async ({ request }) => {
    const ctx = await advanceTo(request, headers, 'booking');
    const logs = await (await request.get(`${API}/audit-logs?q=${ctx.ref}`, { headers })).json();
    expect(JSON.stringify(logs)).toContain(ctx.ref);
  });
});

test.describe('Booking (stage 5)', () => {
  test('book a vehicle', async ({ request }) => {
    const ctx = await advanceTo(request, headers, 'booking');
    const res = await act(request, ctx.ref, 'booking', { vehicleNo: 'tn 70 ab 4521', driverName: 'Ravi', driverMobile: '98765 43210' });
    expect(res.status()).toBe(200);
    expect(await message(res)).toBe('Vehicle TN 70 AB 4521 booked.');
  });

  test('driver mobile must be 10 digits starting 6 to 9', async ({ request }) => {
    const ctx = await advanceTo(request, headers, 'booking');
    for (const driverMobile of ['98765432', '1234567890']) {
      const res = await act(request, ctx.ref, 'booking', { vehicleNo: 'TN 70 AB 4521', driverName: 'Ravi', driverMobile });
      expect(res.status(), driverMobile).toBe(400);
      expect((await res.json()).data.errors.driverMobile).toBe('Enter a 10-digit mobile number');
    }
  });

  test('vehicle number must look like a registration number', async ({ request }) => {
    const ctx = await advanceTo(request, headers, 'booking');
    const res = await act(request, ctx.ref, 'booking', { vehicleNo: 'ABC', driverName: 'Ravi', driverMobile: '9876543210' });
    expect(res.status()).toBe(400);
    expect((await res.json()).data.errors.vehicleNo).toBeTruthy();
  });

  test('driver name is required', async ({ request }) => {
    const ctx = await advanceTo(request, headers, 'booking');
    const res = await act(request, ctx.ref, 'booking', { vehicleNo: 'TN 70 AB 4521', driverName: '', driverMobile: '9876543210' });
    expect(res.status()).toBe(400);
  });

  test('a requirement cannot be booked twice', async ({ request }) => {
    const ctx = await advanceTo(request, headers, 'trip');
    const res = await act(request, ctx.ref, 'booking', { vehicleNo: 'TN 70 AB 4521', driverName: 'Ravi', driverMobile: '9876543210' });
    expect(res.status()).toBe(409);
  });
});

test.describe('Trip follow-up (stage 6)', () => {
  test('milestones must go in order', async ({ request }) => {
    const ctx = await advanceTo(request, headers, 'trip');
    const res = await act(request, ctx.ref, 'milestones', { milestone: 'reached' });
    expect(res.status()).toBe(409);
    expect(await message(res)).toBe('Milestones go in order. Mark "Loaded" first.');
  });

  test('an unknown milestone is refused', async ({ request }) => {
    const ctx = await advanceTo(request, headers, 'trip');
    const res = await act(request, ctx.ref, 'milestones', { milestone: 'teleported' });
    expect(res.status()).toBe(400);
  });

  test('record loaded, departed, reached and unloaded in order', async ({ request }) => {
    const ctx = await advanceTo(request, headers, 'trip');
    for (const milestone of ['loaded', 'departed', 'reached', 'unloaded']) {
      expect((await act(request, ctx.ref, 'milestones', { milestone })).status(), milestone).toBe(200);
    }
    const got = (await (await request.get(`${API}/requirements/${ctx.ref}`, { headers })).json()).data.requirement;
    expect(got.currentStage, 'moved to stage 7, Delivery').toBe(7);
  });

  test('delivery cannot be recorded before the trip is complete', async ({ request }) => {
    const ctx = await advanceTo(request, headers, 'trip');
    const res = await act(request, ctx.ref, 'delivery', { podNumber: 'POD1', damageAmount: 0 });
    expect(res.status()).toBe(409);
  });
});

test.describe('Delivery (stage 7)', () => {
  test('verify the POD', async ({ request }) => {
    const ctx = await advanceTo(request, headers, 'delivery');
    const res = await act(request, ctx.ref, 'delivery', { podNumber: `pod${uniq()}`, damageAmount: 0 });
    expect(res.status()).toBe(200);
    expect(await message(res)).toBe('POD verified.');
  });

  test('the POD number is required', async ({ request }) => {
    const ctx = await advanceTo(request, headers, 'delivery');
    const res = await act(request, ctx.ref, 'delivery', { podNumber: '', damageAmount: 0 });
    expect(res.status()).toBe(400);
    expect((await res.json()).data.errors.podNumber).toBe('Enter the POD number');
  });

  test('damage must be explained', async ({ request }) => {
    const ctx = await advanceTo(request, headers, 'delivery');
    const res = await act(request, ctx.ref, 'delivery', { podNumber: 'POD9', damageAmount: 1000 });
    expect(res.status()).toBe(400);
    expect((await res.json()).data.errors.damageNote).toBe('Describe the damage or shortage');
  });

  test('damage cannot be equal to or more than the freight', async ({ request }) => {
    const ctx = await advanceTo(request, headers, 'delivery');
    const res = await act(request, ctx.ref, 'delivery', { podNumber: 'POD9', damageAmount: 50000, damageNote: 'Everything lost' });
    expect(res.status()).toBe(400);
    expect(await message(res)).toBe('Damage can’t be equal to or more than the freight amount.');
  });
});

test.describe('Payment (stage 8)', () => {
  test('payable is the approved rate minus damage', async ({ request }) => {
    const ctx = await advanceTo(request, headers, 'payment', { damage: 2000 });
    await giveFinalApproval(request, headers, ctx.ref, ctx.transporterId);
    const wrong = await act(request, ctx.ref, 'payment', { amount: 50000, utr: `UTR${uniq()}0000`.slice(0, 16) });
    expect(wrong.status()).toBe(400);
    expect(await message(wrong)).toMatch(/must equal the payable amount, .*48,000/);
  });

  test('the right amount with a UTR closes the requirement', async ({ request }) => {
    const ctx = await advanceTo(request, headers, 'payment');
    await giveFinalApproval(request, headers, ctx.ref, ctx.transporterId);
    const res = await act(request, ctx.ref, 'payment', { amount: 50000, utr: `UTR${uniq()}0000`.slice(0, 16) });
    expect(res.status()).toBe(200);
    expect(await message(res)).toBe('Payment recorded. Trip closed.');
    const closed = JSON.stringify(await (await request.get(`${API}/requirements?status=closed`, { headers })).json());
    expect(closed).toContain(ctx.ref);
  });

  test('the same UTR cannot be used twice', async ({ request }) => {
    const utr = `DUP${uniq()}0000`.slice(0, 16);
    const a = await advanceTo(request, headers, 'payment');
    await giveFinalApproval(request, headers, a.ref, a.transporterId);
    expect((await act(request, a.ref, 'payment', { amount: 50000, utr })).status()).toBe(200);
    const b = await advanceTo(request, headers, 'payment');
    await giveFinalApproval(request, headers, b.ref, b.transporterId);
    const res = await act(request, b.ref, 'payment', { amount: 50000, utr });
    expect(res.status()).toBe(409);
    expect(await message(res)).toBe('This UTR is already recorded against another payment.');
  });

  test('a UTR must be 10 to 22 letters and numbers', async ({ request }) => {
    const ctx = await advanceTo(request, headers, 'payment');
    const res = await act(request, ctx.ref, 'payment', { amount: 50000, utr: 'SHORT' });
    expect(res.status()).toBe(400);
    expect((await res.json()).data.errors.utr).toBeTruthy();
  });

  test('a closed requirement cannot be changed', async ({ request }) => {
    const ctx = await advanceTo(request, headers, 'closed');
    const res = await act(request, ctx.ref, 'payment', { amount: 50000, utr: `NEW${uniq()}0000`.slice(0, 16) });
    expect(res.status()).toBe(409);
    expect(await message(res)).toBe('This requirement is already closed.');
  });

  test('a payment is written to the audit log', async ({ request }) => {
    const ctx = await advanceTo(request, headers, 'closed');
    const logs = JSON.stringify(await (await request.get(`${API}/audit-logs?q=${ctx.ref}`, { headers })).json());
    expect(logs).toContain(ctx.ref);
  });
});

test.describe('Agent behaviour (test mode)', () => {
  test('a "no vehicle" reply declines that transporter', async ({ request }) => {
    const ref = await createRequirement(request, headers);
    await expect.poll(async () => (await agentView(request, headers, ref)).run?.status, { timeout: 20_000 }).toBe('enquiry_sent');
    const t = (await agentView(request, headers, ref)).quotes[0];
    const reply = (text) => request.post(`${API}/agent/requirements/${ref}/simulate-reply`, { headers, data: { transporterId: t.transporterId, text } });
    if (t.step === 'language') await reply('English');
    await reply('no vehicle available');
    const after = (await agentView(request, headers, ref)).quotes.find((q) => q.transporterId === t.transporterId);
    expect(after.amount ?? null).toBeNull();
    expect(after.state).not.toBe('quoted');
  });

  test('a rate typed in words with extra text is read', async ({ request }) => {
    const ref = await createRequirement(request, headers);
    await expect.poll(async () => (await agentView(request, headers, ref)).run?.status, { timeout: 20_000 }).toBe('enquiry_sent');
    const t = (await agentView(request, headers, ref)).quotes[0];
    const reply = (text) => request.post(`${API}/agent/requirements/${ref}/simulate-reply`, { headers, data: { transporterId: t.transporterId, text } });
    if (t.step === 'language') await reply('English');
    await reply('Truck available');
    await reply('Rs 52000 all in');
    const q = (await agentView(request, headers, ref)).quotes.find((x) => x.transporterId === t.transporterId);
    expect(q.amount).toBe(52000);
  });

  test('a Tamil reply is understood', async ({ request }) => {
    const ref = await createRequirement(request, headers);
    await expect.poll(async () => (await agentView(request, headers, ref)).run?.status, { timeout: 20_000 }).toBe('enquiry_sent');
    const t = (await agentView(request, headers, ref)).quotes[0];
    const reply = (text) => request.post(`${API}/agent/requirements/${ref}/simulate-reply`, { headers, data: { transporterId: t.transporterId, text } });
    await reply('Tamil la pesunga');
    const q = (await agentView(request, headers, ref)).quotes.find((x) => x.transporterId === t.transporterId);
    expect(q.language).toBe('ta');
  });
});
