import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { perTonQuote } from '../src/modules/agent/agent.reader.js';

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
