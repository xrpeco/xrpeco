import { expect, test } from 'vite-plus/test';
import { RLUSD_CURRENCY, RLUSD_TESTNET_ISSUER } from '../../xrpl/escrow.ts';
import type { Conversion } from '../../xrpl/rlusdQuote.ts';
import { type DonationInputs, donationPlan, giftSubmission } from '../donation.ts';

// Trust line as the ledger reports it; balances and limits are RLUSD micro units.
const line = (balance: bigint, limit: bigint) => ({
  balance,
  deepFrozen: false,
  frozen: false,
  limit,
});

// The ledger's XRP quote for 2 RLUSD: 2 XRP cost, SendMax at 1% slippage.
const xrpQuote: Conversion = {
  cost: { digits: 2_000_000n, scale: 0 },
  max: { digits: 2_020_000n, scale: 0 },
  paths: undefined,
  sendMax: '2020000',
};

const base: DonationInputs = {
  amount: '5',
  available: 10_000_000n,
  balance: null,
  boxLine: line(0n, 100_000_000n),
  currency: 'XRP',
  donorLine: line(10_000_000n, 100_000_000n),
  issuer: RLUSD_TESTNET_ISSUER,
  payWith: { currency: 'XRP' },
  quote: undefined,
};

const rlusdAsset = { currency: RLUSD_CURRENCY, issuer: RLUSD_TESTNET_ISSUER };

test('an XRP amount above the spendable balance less the fee allowance is too much', () => {
  expect(donationPlan({ ...base, amount: '9.9999' }).tooMuch).toBe(false);
  expect(donationPlan({ ...base, amount: '10' }).tooMuch).toBe(true);
});

test('an RLUSD gift with no trust line on the box is off and falls back to XRP', () => {
  const plan = donationPlan({ ...base, boxLine: null, currency: 'RLUSD' });

  expect(plan.rlusd).toBe(false);
  expect(plan.boxNotice).toBe('no-trust-line');
  expect(plan.drops).toBe(5_000_000n);
});

test('RLUSD paid in XRP with no XRP path blocks the donation without showing a quote', () => {
  const plan = donationPlan({ ...base, currency: 'RLUSD', quote: null });

  expect(plan.hasPath).toBe(false);
  expect(plan.conversion).toBeNull();
  expect(plan.sendBlocked).toBe(true);
  expect(plan.tooMuch).toBe(false);
});

test('RLUSD paid in XRP caps the spend at the quote with slippage', () => {
  const plan = donationPlan({ ...base, currency: 'RLUSD', quote: xrpQuote });

  expect(plan.conversion).toEqual(xrpQuote);
  expect(plan.sendBlocked).toBe(false);
});

test('RLUSD paid in a token is capped by the held token balance', () => {
  const tokenQuote: Conversion = {
    cost: { digits: 5_000_000n, scale: 6 },
    max: { digits: 5_050_000n, scale: 6 },
    paths: undefined,
    sendMax: { currency: 'USD', issuer: 'rOther', value: '5.05' },
  };
  const paid = {
    ...base,
    currency: 'RLUSD' as const,
    payWith: { currency: 'USD', issuer: 'rOther' },
  };

  expect(
    donationPlan({ ...paid, balance: { digits: 5_000_000n, scale: 6 }, quote: tokenQuote }).tooMuch,
  ).toBe(true);
  expect(
    donationPlan({ ...paid, balance: { digits: 6_000_000n, scale: 6 }, quote: tokenQuote }).tooMuch,
  ).toBe(false);
  expect(donationPlan({ ...paid, balance: null, quote: tokenQuote }).sendBlocked).toBe(true);
});

test('RLUSD paid in RLUSD is too much when the donor holds less than the amount', () => {
  const plan = donationPlan({
    ...base,
    currency: 'RLUSD',
    donorLine: line(3_000_000n, 100_000_000n),
    payWith: rlusdAsset,
  });

  expect(plan.tooMuch).toBe(true);
});

test('RLUSD paid in RLUSD with no donor trust line is blocked until the donor adds one', () => {
  const plan = donationPlan({ ...base, currency: 'RLUSD', donorLine: null, payWith: rlusdAsset });

  expect(plan.hasOwnLine).toBe(false);
  expect(plan.sendBlocked).toBe(true);
});

test('giftSubmission sends nothing for an unusable amount and carries the conversion for RLUSD paid in XRP', () => {
  expect(giftSubmission(donationPlan({ ...base, amount: 'abc' }), null)).toBeNull();

  expect(
    giftSubmission(donationPlan({ ...base, currency: 'RLUSD', quote: xrpQuote }), 'rIssuer'),
  ).toEqual({
    conversion: xrpQuote,
    issuer: 'rIssuer',
    kind: 'rlusd',
    micro: 5_000_000n,
  });
  expect(
    giftSubmission(donationPlan({ ...base, currency: 'RLUSD', quote: null }), 'rIssuer'),
  ).toBeNull();
});
