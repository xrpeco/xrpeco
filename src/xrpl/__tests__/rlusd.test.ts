import * as v from 'valibot';
import { expect, test } from 'vite-plus/test';
import type { RpcClient } from 'xrp-dev/client';
import { fakeLedger, testWallet } from '../../test/fakes.ts';
import { RLUSD_CURRENCY, RLUSD_TESTNET_ISSUER } from '../escrow.ts';
import type { AccountTxEntry } from '../ledger.ts';
import { readMemo } from '../meaning.ts';
import {
  escrowBlocker,
  escrowMicro,
  isFundAmount,
  formatMicro,
  lineTakes,
  readEscrowFacts,
  readRlusdLine,
  parseRlusd,
  rlusdGiftPayment,
  toMicro,
  toRlusdFlows,
} from '../rlusd.ts';
import { tokenName } from '../tokens.ts';

const BOX = testWallet(4).address;
const DONOR = testWallet(5).address;
const OTHER_ISSUER = testWallet(3).address;
const HASH = 'C53ECF838647FA5A4C780377025FEC7999AB4182590510CA461444B207AB74A9';

const line = (
  low: string,
  high: string,
  before: string,
  after: string,
  currency = RLUSD_CURRENCY,
) => ({
  ModifiedNode: {
    FinalFields: {
      Balance: { currency, issuer: 'rrrrrrrrrrrrrrrrrrrrBZbvji', value: after },
      HighLimit: { currency, issuer: high, value: '100000' },
      LowLimit: { currency, issuer: low, value: '0' },
    },
    LedgerEntryType: 'RippleState',
    PreviousFields: { Balance: { value: before } },
  },
});

const payment = (
  from: string,
  to: string,
  nodes: ReadonlyArray<ReturnType<typeof line>>,
  { result = 'tesSUCCESS', validated = true } = {},
): AccountTxEntry => ({
  hash: HASH,
  ledger_index: 98_765_432,
  meta: { AffectedNodes: [...nodes], TransactionResult: result },
  tx_json: { Account: from, Destination: to, DestinationTag: 1, TransactionType: 'Payment' },
  validated,
});

test('a gift is what the box line gained, whichever side of the line the box is on', () => {
  // The issuer's side of a line is negative when it owes: 3.5 RLUSD more owed to the box.
  const boxHigh = payment(DONOR, BOX, [line(RLUSD_TESTNET_ISSUER, BOX, '-10', '-13.5')]);
  const boxLow = payment(DONOR, BOX, [line(BOX, RLUSD_TESTNET_ISSUER, '10', '13.5')]);

  for (const entry of [boxHigh, boxLow]) {
    expect(toRlusdFlows(BOX, [entry], RLUSD_TESTNET_ISSUER)).toMatchObject([
      {
        counterparty: DONOR,
        direction: 'in',
        hash: HASH,
        ledger: 98_765_432,
        micro: 3_500_000n,
        purpose: 1,
      },
    ]);
  }
});

test('what leaves the box is an outgoing flow, and the amount the payment names is never read', () => {
  const out = payment(BOX, DONOR, [line(BOX, RLUSD_TESTNET_ISSUER, '10', '4')]);

  expect(toRlusdFlows(BOX, [out], RLUSD_TESTNET_ISSUER)).toMatchObject([
    { counterparty: DONOR, direction: 'out', micro: 6_000_000n },
  ]);
});

test('only the box line to the real issuer counts: other issuers, other codes, failures and XRP do not', () => {
  const entries = [
    payment(DONOR, BOX, [line(OTHER_ISSUER, BOX, '-1', '-50')]),
    payment(DONOR, BOX, [line(RLUSD_TESTNET_ISSUER, BOX, '-1', '-50', 'USD')]),
    payment(DONOR, BOX, [line(RLUSD_TESTNET_ISSUER, BOX, '-1', '-50')], {
      result: 'tecPATH_PARTIAL',
    }),
    payment(DONOR, BOX, [line(RLUSD_TESTNET_ISSUER, BOX, '-1', '-50')], { validated: false }),
    payment(DONOR, BOX, []),
    payment(DONOR, DONOR, [line(RLUSD_TESTNET_ISSUER, BOX, '-1', '-50')]),
  ];

  expect(toRlusdFlows(BOX, entries, RLUSD_TESTNET_ISSUER)).toEqual([]);
});

test('values are read as millionths, with the exponent form the ledger uses, and cut off beyond that', () => {
  expect(toMicro('12.345678')).toBe(12_345_678n);
  expect(toMicro('-2.5')).toBe(-2_500_000n);
  expect(toMicro('5e2')).toBe(500_000_000n);
  expect(toMicro('1.5e-7')).toBe(0n);
  expect(toMicro('0.0000019')).toBe(1n);
  expect(toMicro('1e999')).toBeNull();
  expect(toMicro('twelve')).toBeNull();

  expect(formatMicro(12_345_600n)).toBe('12.3456');
  expect(formatMicro(5_000_000n)).toBe('5');
  expect(formatMicro(-250_000n)).toBe('-0.25');
});

// The box's line as account_lines reports it, with these freeze flags.
const lineWith = (flags: Record<string, boolean>) =>
  readRlusdLine(
    fakeLedger({
      account_lines: () => ({
        lines: [{ balance: '90', currency: RLUSD_CURRENCY, limit: '100', ...flags }],
      }),
    }).client,
    BOX,
    RLUSD_TESTNET_ISSUER,
  );

// xrpl.org Freezes: an individually frozen holder "can still receive payments from others"; a deep-frozen one cannot.
test('a box takes a gift through a line with room left, unless the line is deep-frozen', async () => {
  const line_ = { balance: 90_000_000n, deepFrozen: false, frozen: false, limit: 100_000_000n };

  expect(lineTakes(line_, 10_000_000n)).toBe(true);
  expect(lineTakes(line_, 10_000_001n)).toBe(false);
  expect(lineTakes(null, 1n)).toBe(false);

  expect(lineTakes(await lineWith({ freeze_peer: true }), 1n)).toBe(true);
  expect(lineTakes(await lineWith({ deep_freeze_peer: true, freeze_peer: true }), 1n)).toBe(false);
  expect(lineTakes(await lineWith({ deep_freeze: true }), 1n)).toBe(false);
});

test('an RLUSD gift says what it is for and carries no partial-payment flag', () => {
  const tx = rlusdGiftPayment({
    account: DONOR,
    box: 'c1',
    destination: BOX,
    issuer: RLUSD_TESTNET_ISSUER,
    message: ' 頑張って ',
    nonce: 'n1',
    purpose: 'gienkin',
    value: '2.5',
  });

  expect(tx).toMatchObject({
    Amount: {
      currency: '524C555344000000000000000000000000000000',
      issuer: RLUSD_TESTNET_ISSUER,
      value: '2.5',
    },
    Destination: BOX,
    DestinationTag: 2,
    TransactionType: 'Payment',
  });
  expect(tx.Flags).toBeUndefined();
  expect(readMemo(tx, 'gift', v.object({ box: v.string(), message: v.string() }))).toEqual({
    box: 'c1',
    message: '頑張って',
  });

  const base = {
    account: DONOR,
    box: 'c1',
    destination: BOX,
    issuer: RLUSD_TESTNET_ISSUER,
    nonce: 'n1',
  };

  expect(() => rlusdGiftPayment({ ...base, value: '0' })).toThrow(/above zero/);
  expect(() => rlusdGiftPayment({ ...base, value: '1e3' })).toThrow();
  expect(() => rlusdGiftPayment({ ...base, value: '-5' })).toThrow();
  // RLUSD has 6 decimals here; a 7th would be cut off by the totals.
  expect(() => rlusdGiftPayment({ ...base, value: '1.0000001' })).toThrow();
});

test('a cross-currency RLUSD gift sets SendMax and no path, partial flag, or minimum', () => {
  const tx = rlusdGiftPayment({
    account: DONOR,
    box: 'c1',
    destination: BOX,
    issuer: RLUSD_TESTNET_ISSUER,
    nonce: 'n1',
    sendMax: '1010',
    value: '1',
  });

  expect(tx).toMatchObject({ SendMax: '1010', TransactionType: 'Payment' });
  expect(tx).not.toHaveProperty('Paths');
  expect(tx).not.toHaveProperty('DeliverMin');
  expect(tx.Flags).toBeUndefined();
  expect(
    rlusdGiftPayment({
      account: DONOR,
      box: 'c1',
      destination: BOX,
      issuer: RLUSD_TESTNET_ISSUER,
      nonce: 'n1',
      value: '1',
    }),
  ).not.toHaveProperty('SendMax');
});

// An issuer with these account flags, and the RLUSD balance each account holds (no entry: no trust line).
const ledger = (flags: number, balances: Record<string, string> = {}) =>
  fakeLedger({
    account_info: () => ({ account_data: { Flags: flags } }),
    account_lines: ({ account = '' }) => {
      const balance = balances[account];

      return {
        lines:
          balance === undefined ? [] : [{ balance, currency: RLUSD_CURRENCY, limit: '100000' }],
      };
    },
  }).client;

// The RLUSD issuers' Flags as read from the ledger on 2026-11-28 (0xC19A0000 and 0x819A0000).
const TESTNET_ISSUER_FLAGS = 3_248_095_232;
const MAINNET_ISSUER_FLAGS = 2_174_353_408;

const rlusdOf = (issuer: string) => ({ currency: RLUSD_CURRENCY, issuer, value: '2.5' });

test('an escrow counts as RLUSD only when this issuer wrote it', () => {
  expect(escrowMicro(rlusdOf(RLUSD_TESTNET_ISSUER), RLUSD_TESTNET_ISSUER)).toBe(2_500_000n);
  expect(escrowMicro(rlusdOf(OTHER_ISSUER), RLUSD_TESTNET_ISSUER)).toBe(0n);
  expect(escrowMicro('1000000', RLUSD_TESTNET_ISSUER)).toBe(0n);
});

test('a fund lists XRP and this issuer’s RLUSD, not a token anyone can mint under the same name', () => {
  expect(isFundAmount('1000000', RLUSD_TESTNET_ISSUER)).toBe(true);
  expect(isFundAmount(rlusdOf(RLUSD_TESTNET_ISSUER), RLUSD_TESTNET_ISSUER)).toBe(true);
  expect(isFundAmount(rlusdOf(OTHER_ISSUER), RLUSD_TESTNET_ISSUER)).toBe(false);
  expect(isFundAmount(rlusdOf(RLUSD_TESTNET_ISSUER), null)).toBe(false);
});

const missing = () => {
  throw new Error('actNotFound');
};

test('an RLUSD escrow names the first thing the ledger would refuse it for', async () => {
  const ask = async (client: RpcClient, network = 'xrpl:testnet') =>
    escrowBlocker(await readEscrowFacts(client, { box: BOX, donor: DONOR, network }), 5_000_000n);

  const ready = { [BOX]: '0', [DONOR]: '5' };

  const gone = fakeLedger({ account_info: missing, account_lines: missing }).client;

  expect(await ask(ledger(TESTNET_ISSUER_FLAGS, ready))).toBeNull();
  expect(await ask(ledger(TESTNET_ISSUER_FLAGS, ready), 'xrpl:devnet')).toBe('no-issuer');
  // Mainnet's issuer lacks lsfAllowTrustLineLocking: the answer comes from its flags, not from the network name.
  expect(await ask(ledger(MAINNET_ISSUER_FLAGS, ready), 'xrpl:mainnet')).toBe('locking-off');
  expect(await ask(ledger(TESTNET_ISSUER_FLAGS, ready), 'xrpl:mainnet')).toBeNull();
  expect(await ask(gone)).toBe('locking-off');
  // EscrowCreate does not need the destination's line: the box's own EscrowFinish creates it (xrpl.org Escrow).
  expect(await ask(ledger(TESTNET_ISSUER_FLAGS, { [DONOR]: '5' }))).toBeNull();
  expect(await ask(ledger(TESTNET_ISSUER_FLAGS, { [BOX]: '0', [DONOR]: '4.999999' }))).toBe(
    'donor-balance',
  );
  expect(await ask(ledger(TESTNET_ISSUER_FLAGS, { [BOX]: '0' }))).toBe('donor-balance');
});

test('only a deep-frozen box line blocks an RLUSD escrow: the box can still receive through an individual freeze', async () => {
  const donorLine = { balance: 50_000_000n, deepFrozen: false, frozen: false, limit: 100_000_000n };
  const facts = (boxLine: Awaited<ReturnType<typeof lineWith>>) => ({
    boxLine,
    donorLine,
    locking: true,
  });

  expect(escrowBlocker(facts(await lineWith({ deep_freeze: true })), 5_000_000n)).toBe('box-line');
  expect(escrowBlocker(facts(await lineWith({ freeze_peer: true })), 5_000_000n)).toBeNull();
  // A full line does not stop it either: the limit is not checked when the box finishes the escrow itself.
  expect(escrowBlocker(facts(await lineWith({})), 50_000_000n)).toBeNull();
});

test.each([
  ['5', 5_000_000n],
  [' 5 ', 5_000_000n],
  ['0.000001', 1n],
])('parseRlusd accepts %j', (text, micro) => {
  expect(parseRlusd(text)).toBe(micro);
});

test.each(['-5', '1e3', '0', '', '0.0000001', '1.1234567'])('parseRlusd rejects %j', (text) => {
  expect(parseRlusd(text)).toBeNull();
});

test('tokenName strips padding from 40-hex currency codes and leaves short codes intact', () => {
  expect(tokenName('524C555344000000000000000000000000000000')).toBe('RLUSD');
  expect(tokenName('USD')).toBe('USD');
});
