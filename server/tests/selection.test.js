import test from 'node:test';
import assert from 'node:assert/strict';
import { listsRoute, sameRegion } from '../src/modules/agent/agent.selection.js';

test('listsRoute matches a listed route in either direction', () => {
  assert.equal(listsRoute('Chennai - Bengaluru, Hosur to Pune', 'Bengaluru', 'Chennai'), true);
  assert.equal(listsRoute('Chennai - Bengaluru, Hosur to Pune', 'Pune', 'Hosur'), true);
});

test('listsRoute understands spelling variants and dash styles', () => {
  assert.equal(listsRoute('Bangalore \u2013 Chennai', 'Bengaluru', 'Madras'), true);
});

test('listsRoute ignores the region code in a loading point name', () => {
  assert.equal(listsRoute('Bangalore - Salem', 'Bangalore (BLR)', 'Salem'), true);
});

test('listsRoute needs both ends in the same route', () => {
  assert.equal(listsRoute('Chennai, Bengaluru', 'Chennai', 'Bengaluru'), false);
  assert.equal(listsRoute('Chennai - Bengaluru', 'Chennai', 'Hyderabad'), false);
  assert.equal(listsRoute('', 'Chennai', 'Bengaluru'), false);
});

test('sameRegion matches a short region code with the full one', () => {
  assert.equal(sameRegion('BLR', 'BLR-1/2/3'), true);
  assert.equal(sameRegion('kdr', 'KDR/MVM'), true);
  assert.equal(sameRegion('CBE', 'BLR-1/2/3'), false);
  assert.equal(sameRegion('', ''), false);
  assert.equal(sameRegion(null, 'CBE'), false);
});
