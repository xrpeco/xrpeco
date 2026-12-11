import { expect, test } from 'vite-plus/test';
import { testWallet } from '../../test/fakes.ts';
import type { Credential } from '../../xrpl/credential.ts';
import type { Escrow } from '../../xrpl/escrow.ts';
import { RIPPLE_EPOCH } from '../../xrpl/rippleTime.ts';
import type { BonusCheck } from '../bonus.ts';
import { hasReceivables, receivables } from '../receivables.ts';

const me = testWallet(1).address;
const box = testWallet(2).address;

// 2026-12-01T00:00:00Z in Unix seconds; CancelAfter and Expiration are Ripple seconds on the ledger.
const now = 1_796_083_200;

const credential = (type: string, accepted: boolean, expired = false): Credential => ({
  CredentialType: type,
  Flags: accepted ? 0x00_01_00_00 : 0,
  Issuer: box,
  Subject: me,
  accepted,
  expired,
  link: null,
});

const check = (id: string, sponsor: string, expiresAt: number | null): BonusCheck => ({
  bonus: { box, pledge: 'A'.repeat(64), rank: 1 },
  drops: 500_000n,
  expiresAtUnix: expiresAt,
  id,
  sponsor,
});

const escrow = (sequence: number, account: string, cancelAfter: number | undefined): Escrow => ({
  Account: account,
  Amount: '2000000',
  CancelAfter: cancelAfter === undefined ? undefined : cancelAfter - RIPPLE_EPOCH,
  Destination: box,
  PreviousTxnID: 'B'.repeat(64),
  sequence,
});

test('what a wallet can act on now, and nothing it cannot', () => {
  const found = receivables({
    address: me,
    checks: [check('live', 'rSponsor', now + 1), check('late', 'rSponsor', now)],
    credentials: [
      credential('A', false),
      credential('B', true),
      // Past its own expiry: nothing to accept.
      credential('C', false, true),
    ],
    escrows: [
      // More than ten seconds past CancelAfter: the ledger's close time has caught up.
      escrow(1, me, now - 11),
      // Not yet cancellable, never cancellable, and someone else's.
      escrow(2, me, now + 1),
      escrow(3, me, undefined),
      escrow(4, testWallet(3).address, now - 60),
      // Past CancelAfter by no more than the close-time margin: the ledger may still say no.
      escrow(5, me, now - 10),
    ],
    nowUnix: now,
    sponsored: [
      check('mine-late', me, now - 5),
      check('mine-live', me, now + 5),
      check('theirs', 'rX', now - 5),
    ],
  });

  expect(found.accept.map((c) => c.CredentialType)).toEqual(['A']);
  expect(found.cash.map((c) => c.id)).toEqual(['live']);
  expect(found.cancelEscrows.map((e) => e.sequence)).toEqual([1]);
  expect(found.cancelChecks.map((c) => c.id)).toEqual(['mine-late']);
  expect(hasReceivables(found)).toBe(true);
});

test('a wallet with nothing waiting has no receivables', () => {
  expect(
    hasReceivables(
      receivables({
        address: me,
        checks: [],
        credentials: [credential('A', true)],
        escrows: [],
        nowUnix: now,
        sponsored: [],
      }),
    ),
  ).toBe(false);
});
