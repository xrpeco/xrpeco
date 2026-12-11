import { describe, expect, test } from 'vite-plus/test';
import { classicToXAddress } from 'xrp-dev/address';
import { parseXrplAddress } from '../schemas.ts';

const CLASSIC = 'rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh';

describe('parseXrplAddress', () => {
  test('accepts classic addresses', () => {
    expect(parseXrplAddress(` ${CLASSIC} `)).toEqual({
      address: CLASSIC,
      tag: null,
      testnet: null,
    });
  });

  test('decodes mainnet and testnet X-Addresses with optional DestinationTag', () => {
    const tagged = classicToXAddress({ address: CLASSIC, tag: 12_345, test: true });
    const untagged = classicToXAddress({ address: CLASSIC, tag: false, test: false });

    expect(parseXrplAddress(tagged)).toEqual({
      address: CLASSIC,
      tag: 12_345,
      testnet: true,
    });
    expect(parseXrplAddress(untagged)).toEqual({
      address: CLASSIC,
      tag: null,
      testnet: false,
    });
  });

  test('parses xrpl:, web+xrpl:, and ripple: payment URIs with dt and amount', () => {
    expect(parseXrplAddress(`xrpl:${CLASSIC}?dt=42&amount=12.5`)).toEqual({
      address: CLASSIC,
      amount: '12.5',
      tag: 42,
      testnet: null,
    });
    expect(parseXrplAddress(`web+xrpl://${CLASSIC}?destinationTag=0`)).toEqual({
      address: CLASSIC,
      tag: 0,
      testnet: null,
    });
    const xAddr = classicToXAddress({ address: CLASSIC, tag: 99, test: true });
    expect(parseXrplAddress(`ripple:${xAddr}?amount=1`)).toEqual({
      address: CLASSIC,
      amount: '1',
      tag: 99,
      testnet: true,
    });
    expect(parseXrplAddress(`xrpl:${xAddr}?dt=100`)).toBeNull();
    // Out-of-range uint32 tag must be rejected.
    expect(parseXrplAddress(`xrpl:${CLASSIC}?dt=4294967296`)).toBeNull();
  });

  test('rejects invalid addresses and corrupted X-Addresses', () => {
    expect(parseXrplAddress('not-an-address')).toBeNull();
    expect(parseXrplAddress('XInvalidAddress123456')).toBeNull();
  });
});
