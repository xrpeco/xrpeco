import { expect, test } from 'vite-plus/test';
import { encodeAccountId } from 'xrp-dev/address';
import { createChallenge } from 'xrp-dev/auth';
import { Wallet } from 'xrp-dev/wallet';
import { signedReportMessage, type SpendingReport } from '../../src/campaign/proofName.ts';
import { DONOR_LAYERS, MOCK_HOUSEHOLDS } from '../../src/demo/scenario.ts';
import type { LedgerGrant } from '../../src/relief/engine.ts';
import { paymentEntry, testWallet } from '../../src/test/fakes.ts';
import { attest, tieredGrant } from '../../src/test/oracleAnswer.ts';
import { ECO_APP } from '../../src/xrpl/app.ts';
import { utf8 } from '../../src/xrpl/hex.ts';
import type { AccountTxEntry } from '../../src/xrpl/ledger.ts';
import { auditReport, type FeedBox, signAuditReport, verifyAuditReport } from '../auditReport.ts';

const BOX = encodeAccountId(new Uint8Array(20).fill(1));
const DONOR = encodeAccountId(new Uint8Array(20).fill(2));
const SHOP = encodeAccountId(new Uint8Array(20).fill(3));
const OPENED_AT = Date.parse('2026-11-26T09:00:00Z');
const INDEXED = 1_204_000;

// Before the opening (the organizer's top-up), two gifts, a payout, and a gift the index has not reached yet.
const history: Array<AccountTxEntry> = [
  paymentEntry({
    amount: '5000000',
    at: '2026-11-26T08:00:00Z',
    from: DONOR,
    hash: 'A'.repeat(64),
    ledger: 1_203_000,
    to: BOX,
  }),
  paymentEntry({
    amount: '25000000',
    at: '2026-11-27T01:00:00Z',
    from: DONOR,
    hash: 'B'.repeat(64),
    ledger: 1_203_500,
    to: BOX,
  }),
  paymentEntry({
    amount: '12500000',
    at: '2026-11-27T02:00:00Z',
    from: SHOP,
    hash: 'C'.repeat(64),
    ledger: 1_203_600,
    to: BOX,
  }),
  paymentEntry({
    amount: '10000000',
    at: '2026-11-27T03:00:00Z',
    from: BOX,
    hash: 'D'.repeat(64),
    ledger: 1_203_900,
    to: SHOP,
  }),
  paymentEntry({
    amount: '99000000',
    at: '2026-11-28T03:00:00Z',
    from: DONOR,
    hash: 'E'.repeat(64),
    ledger: 1_204_100,
    to: BOX,
  }),
];

const feedBox = (receivedXrp: string): FeedBox => ({
  account: BOX,
  donors: 2,
  id: 'box-wajima',
  indexedLedger: INDEXED,
  openedAt: OPENED_AT,
  paidOutXrp: '10',
  receivedXrp,
});

const donor = DONOR_LAYERS[0]!;
const household = MOCK_HOUSEHOLDS[0]!;
const createdAtUnix = Date.parse('2026-11-27T05:00:00Z') / 1000;

const grant: LedgerGrant = {
  lockedRlusd: 30,
  cancelAfterUnix: createdAtUnix + donor.defaultTermSeconds,
  condition: `A0258020${'C'.repeat(64)}810120`,
  createHash: 'F'.repeat(64),
  createdAtUnix,
  donorId: donor.id,
  donorTitle: donor.title,
  householdId: household.id,
  householdName: household.name,
  id: '9'.repeat(64),
  memo: null,
  owner: donor.wallet,
  sequence: 4812,
  settleHash: null,
  status: 'escrowed',
  useRestriction: donor.useRestriction,
  zoneName: '',
};

const emptyRelief = { api: [], attestation: null, ledger: [] };

const base = {
  generatedAt: '2026-11-28T12:00:00.000Z',
  network: 'xrpl:testnet',
  reports: [],
  url: 'https://old.example',
};

test('box totals recounted from the ledger alone match the feed: gifts after opening, payouts all, index range only', () => {
  const report = auditReport({
    ...base,
    boxes: [{ feed: feedBox('37.5'), history: { complete: true, entries: history } }],
    relief: emptyRelief,
  });

  expect(report.mismatches).toEqual([]);
  expect(report.boxes).toEqual([
    {
      account: BOX,
      api: { donors: 2, paidOutXrp: '10', receivedXrp: '37.5' },
      id: 'box-wajima',
      ledger: { donors: 2, paidOutXrp: '10', receivedXrp: '37.5' },
      status: 'checked',
    },
  ]);
  expect(report.verdict).toBe('CLEAN');
});

test('a feed figure the ledger does not back is listed as a mismatch', () => {
  const report = auditReport({
    ...base,
    boxes: [{ feed: feedBox('40'), history: { complete: true, entries: history } }],
    relief: emptyRelief,
  });

  expect(report.mismatches).toEqual([
    { api: '40', field: 'receivedXrp', id: 'box-wajima', ledger: '37.5', scope: 'box' },
  ]);
  expect(report.verdict).toBe('FINDINGS');
});

test('a box whose history was cut or never indexed is reported, not counted as a mismatch', () => {
  const report = auditReport({
    ...base,
    boxes: [
      { feed: feedBox('1'), history: { complete: false, entries: history } },
      { feed: { ...feedBox('0'), id: 'box-new', indexedLedger: 0 }, history: null },
      { feed: { donors: 0, id: 'box-old-api', paidOutXrp: '0', receivedXrp: '0' }, history: null },
    ],
    relief: emptyRelief,
  });

  expect(report.boxes.map(({ id, status }) => [id, status])).toEqual([
    ['box-wajima', 'history_cut'],
    ['box-new', 'not_indexed'],
    ['box-old-api', 'unverifiable'],
  ]);
  expect(report.mismatches).toEqual([]);
  expect(report.verdict).toBe('PARTIAL');
});

test('a relief grant the API reports differently from the ledger escrow is listed field by field', () => {
  const report = auditReport({
    ...base,
    boxes: [],
    relief: {
      api: [
        { ...grant, lockedRlusd: 50 },
        { ...grant, id: '8'.repeat(64) },
      ],
      attestation: null,
      ledger: [grant],
    },
  });

  expect(report.mismatches).toEqual([
    { api: '50', field: 'lockedRlusd', id: grant.id, ledger: '30', scope: 'relief' },
    { api: '8'.repeat(64), field: 'grant', id: '8'.repeat(64), ledger: '(none)', scope: 'relief' },
  ]);
  expect(report.relief.grants).toBe(1);
});

test('the audit recomputes a tiered grant from the published attestation, and flags it without one', () => {
  const attestation = attest();
  const tiered = tieredGrant(attestation);
  const audit = (published: string | null) =>
    auditReport({
      ...base,
      boxes: [],
      relief: { api: [tiered], attestation: published, ledger: [tiered] },
    });

  expect(audit(attestation)).toMatchObject({ diverged: [], verdict: 'CLEAN' });
  expect(audit(null)).toMatchObject({
    diverged: [tiered.id],
    relief: { rules: [{ failed: [{ field: 'tier' }], verdict: 'DIVERGED' }] },
    verdict: 'FINDINGS',
  });
});

const boxKey = testWallet(4);
const spent: SpendingReport = {
  body: '炊き出しの食材を購入しました',
  photo: null,
  txHashes: ['C'.repeat(64)],
};

// The proof the box's wallet made when the report was posted, as /fate lists it with the report.
const proofOf = async (contents: SpendingReport) => {
  const origin = 'https://xrp.eco';
  const challenge = await createChallenge('test-report-secret', { app: ECO_APP, origin });
  const message = signedReportMessage({
    campaignId: 'box-wajima',
    challenge,
    origin,
    report: contents,
  });

  return {
    app: ECO_APP,
    challenge,
    origin,
    publicKey: boxKey.publicKey,
    signature: boxKey.signMessage(utf8(message)),
  };
};

test('each spending report is checked against its box key: a forged one is a finding, an unsigned one is only named', async () => {
  const proof = await proofOf(spent);
  const report = (id: string, contents: SpendingReport, signed: typeof proof | null) => ({
    account: boxKey.address,
    campaignId: 'box-wajima',
    id,
    proof: signed,
    ...contents,
  });

  const audited = auditReport({
    ...base,
    boxes: [],
    relief: emptyRelief,
    reports: [
      report('r1', spent, proof),
      report('r2', { ...spent, body: '別の用途に使いました' }, proof),
      report('r3', spent, null),
    ],
  });

  expect(audited.reports).toEqual([
    { campaignId: 'box-wajima', id: 'r1', signature: 'checked' },
    { campaignId: 'box-wajima', id: 'r2', signature: 'failed' },
    { campaignId: 'box-wajima', id: 'r3', signature: 'unsigned' },
  ]);
  expect(audited.verdict).toBe('FINDINGS');

  expect(
    auditReport({ ...base, boxes: [], relief: emptyRelief, reports: [report('r3', spent, null)] })
      .verdict,
  ).toBe('CLEAN');
});

test('signed audit report verifies round-trip and rejects a changed file or wrong signer', () => {
  const wallet = Wallet.fromEntropy(new Uint8Array(16).fill(7));
  const text = '{"verdict":"CLEAN"}\n';
  const signed = signAuditReport(text, wallet);

  expect(verifyAuditReport(text, signed)).toEqual({
    digest: signed.digest,
    ok: true,
    signer: wallet.address,
  });
  expect(verifyAuditReport('{"verdict":"FINDINGS"}\n', signed)).toEqual({
    digest: expect.any(String),
    ok: false,
    reason: 'changed',
  });
  expect(verifyAuditReport(text, { ...signed, address: DONOR })).toEqual({
    digest: signed.digest,
    ok: false,
    reason: 'signature',
  });
});
