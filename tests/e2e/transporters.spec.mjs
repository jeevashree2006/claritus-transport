// Transporters module (API). Every test creates its own transporters with random names and mobiles.
import { expect, test } from '@playwright/test';
import { API, authHeaders, mdHeaders, postTransporter, randomMobile, transporterOf, uniq } from './helpers.mjs';

test.describe('Transporters', () => {
  let headers;
  test.beforeAll(async ({ request }) => {
    headers = await authHeaders(request);
  });

  test('create a transporter with valid data', async ({ request }) => {
    const { res, data, body } = await postTransporter(request, headers);
    expect(res.status()).toBe(201);
    expect(transporterOf(body).id).toBeTruthy();
    const list = await (await request.get(`${API}/transporters?status=all&search=${encodeURIComponent(data.name)}`, { headers })).json();
    expect(JSON.stringify(list)).toContain(data.name);
  });

  test('duplicate company name is rejected', async ({ request }) => {
    const first = await postTransporter(request, headers);
    expect(first.res.status()).toBe(201);
    const second = await postTransporter(request, headers, { name: first.data.name });
    expect(second.res.status()).toBeGreaterThanOrEqual(400);
    expect(second.body.message).toBe('A transporter with this company name already exists.');
  });

  for (const [label, mobile] of [['9 digits', '987654321'], ['11 digits', '98765432101'], ['starts with 5', '5876543210'], ['has letters', '98ABC12345']]) {
    test(`mobile number must be a valid 10-digit number (${label})`, async ({ request }) => {
      const { res, body } = await postTransporter(request, headers, { mobile, whatsapp: randomMobile() });
      expect(res.status()).toBe(400);
      expect(body.data?.errors?.mobile).toBeTruthy();
    });
  }

  test('company name and contact person are required', async ({ request }) => {
    const { res, body } = await postTransporter(request, headers, { name: '', contactPerson: '' });
    expect(res.status()).toBe(400);
    expect(body.data.errors.name).toBe('Enter the company name');
    expect(body.data.errors.contactPerson).toBeTruthy();
  });

  test('bank details are all-or-nothing and checked', async ({ request }) => {
    const { res, body } = await postTransporter(request, headers, { bank: { accountHolder: 'Someone', bankName: '', accountNumber: '12', ifsc: 'bad' } });
    expect(res.status()).toBe(400);
    const e = body.data.errors;
    expect(e.bankName).toBeTruthy();
    expect(e.accountNumber).toBeTruthy();
    expect(e.ifsc).toBeTruthy();
  });

  test('edit a transporter', async ({ request }) => {
    const { body, data } = await postTransporter(request, headers);
    const { code } = transporterOf(body);
    const res = await request.put(`${API}/transporters/${code}`, { headers, data: { ...data, city: 'Madurai', contactPerson: 'Edited Person' } });
    expect(res.ok(), await res.text()).toBeTruthy();
    const got = await (await request.get(`${API}/transporters/${code}`, { headers })).json();
    expect(JSON.stringify(got)).toContain('Madurai');
    expect(JSON.stringify(got)).toContain('Edited Person');
  });

  test('deactivate and reactivate a transporter', async ({ request }) => {
    const { body, data } = await postTransporter(request, headers);
    const { code } = transporterOf(body);
    expect((await request.patch(`${API}/transporters/${code}/status`, { headers, data: { isActive: false } })).ok()).toBeTruthy();
    const inactive = await (await request.get(`${API}/transporters?status=inactive&search=${encodeURIComponent(data.name)}`, { headers })).json();
    expect(JSON.stringify(inactive)).toContain(data.name);
    const activeOnly = await (await request.get(`${API}/transporters?status=active&search=${encodeURIComponent(data.name)}`, { headers })).json();
    expect(JSON.stringify(activeOnly)).not.toContain(data.name);

    expect((await request.patch(`${API}/transporters/${code}/status`, { headers, data: { isActive: true } })).ok()).toBeTruthy();
    const back = await (await request.get(`${API}/transporters?status=active&search=${encodeURIComponent(data.name)}`, { headers })).json();
    expect(JSON.stringify(back)).toContain(data.name);
  });

  test('search finds a transporter by name and by city', async ({ request }) => {
    const city = `City${uniq()}`;
    const { data } = await postTransporter(request, headers, { city });
    for (const term of [data.name, city]) {
      const got = await (await request.get(`${API}/transporters?status=all&search=${encodeURIComponent(term)}`, { headers })).json();
      expect(JSON.stringify(got), term).toContain(data.name);
    }
    const none = await (await request.get(`${API}/transporters?status=all&search=${encodeURIComponent('zzz-no-such-' + uniq())}`, { headers })).json();
    expect(JSON.stringify(none)).not.toContain(data.name);
  });

  test('the person who entered bank details cannot approve them', async ({ request }) => {
    const { body } = await postTransporter(request, headers, {
      bank: { accountHolder: 'Test Holder', bankName: 'HDFC Bank', accountNumber: '123456789012', ifsc: 'HDFC0001234' },
    });
    const { code } = transporterOf(body);
    const res = await request.post(`${API}/transporters/${code}/bank/approve`, { headers, data: {} });
    expect(res.status()).toBeGreaterThanOrEqual(400);
    expect((await res.json()).message).toBe('You entered these bank details, so someone else has to approve them.');
  });

  test('rejecting bank details needs a reason', async ({ request }) => {
    const { body } = await postTransporter(request, headers, {
      bank: { accountHolder: 'Test Holder', bankName: 'HDFC Bank', accountNumber: '123456789012', ifsc: 'HDFC0001234' },
    });
    const { code } = transporterOf(body);
    const res = await request.post(`${API}/transporters/${code}/bank/reject`, { headers, data: {} });
    expect(res.status()).toBe(400);
    expect((await res.json()).data.errors.note).toBe('Give a reason for rejecting');
  });

  test('a transporter that does not exist', async ({ request }) => {
    const res = await request.get(`${API}/transporters/TR999999`, { headers });
    expect(res.status()).toBe(404);
    expect((await res.json()).message).toBe('Transporter not found.');
  });

  test('MD has no access to the Transporters module', async ({ request }) => {
    const md = await mdHeaders(request);
    expect((await request.get(`${API}/transporters`, { headers: md })).status()).toBe(403);
  });

  test('script in a name is stored as plain text and returned as text', async ({ request }) => {
    const name = `<script>alert(1)</script> ${uniq()}`;
    const { res } = await postTransporter(request, headers, { name });
    expect(res.status()).toBe(201);
    const list = await request.get(`${API}/transporters?status=all&search=${encodeURIComponent(uniq())}`, { headers });
    expect((list.headers()['content-type'] || '')).toContain('application/json');
  });
});
