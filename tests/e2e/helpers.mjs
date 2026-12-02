// Shared helpers for the end-to-end tests: sign in, look up ids, create a requirement through the API.
import { expect } from '@playwright/test';

export const API = process.env.E2E_API_URL || 'http://localhost:5001/api';
export const ADMIN = { username: process.env.E2E_USER || 'admin', password: process.env.E2E_PASSWORD || 'Admin@123' };

/** Signs in through the API and returns the Authorization header. */
export async function authHeaders(request) {
  const res = await request.post(`${API}/auth/login`, { data: ADMIN });
  expect(res.ok(), 'sign-in').toBeTruthy();
  return { Authorization: `Bearer ${(await res.json()).data.token}` };
}

/** The same calls another developer's module makes: look up ids by name, then create the requirement. */
export async function createRequirement(request, headers, { from = 'Chennai', to = 'Bengaluru', vehicle = '10 wheel', ...rest } = {}) {
  const { data: lk } = await (await request.get(`${API}/requirements/lookups`, { headers })).json();
  const id = (list, name) => {
    const hit = list.find((x) => x.name === name);
    expect(hit, `"${name}" in the lookups`).toBeTruthy();
    return hit.id;
  };
  const res = await request.post(`${API}/requirements`, {
    headers,
    data: {
      fromLocationId: id(lk.locations, from),
      toLocationId: id(lk.locations, to),
      material: 'Paper scrap',
      quantityTonnes: 9,
      vehicleTypeId: id(lk.vehicleTypes, vehicle),
      loadingDate: '2026-12-20',
      salesOrderRef: `PW-${Date.now()}`,
      ...rest,
    },
  });
  expect(res.status(), 'create requirement').toBe(201);
  const body = await res.json();
  return (body.data.requirement || body.data).requirementNo;
}

/** The AI agent's view of a requirement. */
export async function agentView(request, headers, ref) {
  return (await (await request.get(`${API}/agent/requirements/${ref}`, { headers })).json()).data.agent;
}
