import { expect, test } from 'vite-plus/test';
import { escrowRowAction, returnFailure } from '../escrowRowAction.ts';

const escrowed = { settleHash: null, status: 'escrowed' as const };
const expired = { settleHash: null, status: 'expired_ready' as const };

test('an escrow with a claim code goes to the proxy claim only for an elderly or low-signal household', () => {
  expect(
    escrowRowAction({
      elderlyOrLowSignal: true,
      grant: escrowed,
      hasClaimCode: true,
      hasWallet: false,
    }),
  ).toBe('proxy-claim');
  expect(
    escrowRowAction({
      elderlyOrLowSignal: false,
      grant: escrowed,
      hasClaimCode: true,
      hasWallet: false,
    }),
  ).toBe('claim');
});

test('an escrow without a claim code is fetched, even for an elderly household', () => {
  expect(
    escrowRowAction({
      elderlyOrLowSignal: true,
      grant: escrowed,
      hasClaimCode: false,
      hasWallet: true,
    }),
  ).toBe('fetch-code');
});

test('an expired escrow is returned from the visitor’s wallet when there is one, whatever the claim code', () => {
  expect(
    escrowRowAction({
      elderlyOrLowSignal: false,
      grant: expired,
      hasClaimCode: true,
      hasWallet: true,
    }),
  ).toBe('return');
  expect(
    escrowRowAction({
      elderlyOrLowSignal: false,
      grant: expired,
      hasClaimCode: false,
      hasWallet: true,
    }),
  ).toBe('return');
});

test('an expired escrow without a wallet on the device links to making one', () => {
  expect(
    escrowRowAction({
      elderlyOrLowSignal: false,
      grant: expired,
      hasClaimCode: true,
      hasWallet: false,
    }),
  ).toBe('connect-wallet');
});

test('a settled escrow links to the transaction that closed it', () => {
  expect(
    escrowRowAction({
      elderlyOrLowSignal: false,
      grant: { settleHash: 'ABC', status: 'claimed' },
      hasClaimCode: false,
      hasWallet: true,
    }),
  ).toBe('view-tx');
  expect(
    escrowRowAction({
      elderlyOrLowSignal: false,
      grant: { settleHash: 'ABC', status: 'reclaimed' },
      hasClaimCode: false,
      hasWallet: true,
    }),
  ).toBe('view-tx');
});

test('a refused EscrowCancel is explained by the ledger code it came back with', () => {
  expect(returnFailure('tecNO_TARGET')).toBe('already-returned');
  expect(returnFailure('tecNO_PERMISSION')).toBe('too-early');
  expect(returnFailure('terINSUF_FEE_B')).toBe('no-xrp');
  expect(returnFailure('tecINSUFF_FEE')).toBe('no-xrp');
  expect(returnFailure('terNO_ACCOUNT')).toBe('no-xrp');
  expect(returnFailure('tecUNFUNDED')).toBe('other');
});

test('a wallet never funded is told to get XRP, whether autofill or the ledger refused it', () => {
  expect(returnFailure('account_info: Account not found.')).toBe('no-xrp');
  expect(returnFailure('actNotFound')).toBe('no-xrp');
});
