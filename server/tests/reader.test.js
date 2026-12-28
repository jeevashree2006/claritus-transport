import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { perTonQuote, priceOffer, readDetails, ruleOffer } from '../src/modules/agent/agent.reader.js';

describe('per-tonne rates', () => {
  it('multiplies the rate by the load tonnage', () => {
    for (const text of [
      'One Ton1350',
      '1350.permt',
      '1350 per mt',
      '1350/- PMT',
      '1350 p.m.t',
      'perton 1350',
      '1 ton 1350',
      'per ton 1,350',
      '1350/ton',
      '₹1350 per tonne',
      '1350 pmt',
      'ton ku 1350',
      'ஒரு டன் 1350',
      'vandi irukku\nOne Ton1350',
    ]) {
      assert.equal(perTonQuote(text, 23)?.amount, 31050, text);
    }
  });

  it('leaves whole-trip rates alone', () => {
    for (const text of ['31000', '23 ton 31000', '45k', 'per trip 31000', 'One Ton1350\n32000 final', 'one ton 40000', '2.1 ton 3000', '31000 per month']) {
      assert.equal(perTonQuote(text, 23), null, text);
    }
    assert.equal(perTonQuote('One Ton1350', 0), null);
  });
});

describe('the four details in one message', () => {
  const read = (text) => {
    const { rest, ...d } = readDetails(text);
    const { figure, basis } = ruleOffer(rest);
    return [d.vehicleNo, d.driverMobile, d.vehicleType, figure, basis];
  };
  it('reads them in any order, on one line or many', () => {
    const want = ['TN 30 BC 7788', '9840012345', '12 wheel', 12000];
    for (const text of [
      '12000\n9840012345\nTN30BC7788\n12 wheel',
      'TN 30 BC 7788 12 wheel 98400 12345 12,000',
      '1. 12000\n2. +91 98400 12345\n3. tn-30-bc-7788\n4. 12 wheeler',
      '12k, 9840012345, TN30BC7788, 12wheel',
    ]) assert.deepEqual(read(text).slice(0, 4), want, text);
  });
  it('never takes a phone, truck number or wheel count for a rate', () => {
    for (const text of ['98400 12345', 'TN 30 BC 7788', '12 wheel', '340 km', '10 wheel 9840012345']) assert.equal(read(text)[3], 0, text);
    assert.deepEqual(read('65000 98400 12345').slice(1, 4), ['9840012345', '', 65000]);
  });
  it('knows per ton, total and bare numbers', () => {
    assert.deepEqual(read('1500 per ton').slice(3), [1500, 'per_ton']);
    assert.deepEqual(read('total 120000').slice(3), [120000, 'total']);
    assert.deepEqual(read('2000').slice(3), [2000, '']);
    assert.deepEqual(read('12').slice(3), [12000, 'thousands']);
  });
  it('multiplies by the tonnes, and asks when that makes no sense', () => {
    assert.deepEqual(priceOffer({ figure: 12000, basis: '' }, 10), { total: 120000, rate: 12000 });
    assert.deepEqual(priceOffer({ figure: 120000, basis: 'total' }, 10), { total: 120000 });
    assert.deepEqual(priceOffer({ figure: 48000, basis: '' }, 10), { ask: true });
    assert.deepEqual(priceOffer({ figure: 12000, basis: '' }, 10, 85000), { ask: true });
    assert.deepEqual(priceOffer({ figure: 12000, basis: 'per_ton' }, 10, 85000), { total: 120000, rate: 12000 });
  });
});
