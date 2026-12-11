import { expect, test } from 'vite-plus/test';
import { createChallenge } from 'xrp-dev/auth';
import { provesAccount } from '../../fate/walletProof.ts';
import { fakeLedger, testWallet } from '../../test/fakes.ts';
import { ECO_APP } from '../../xrpl/app.ts';
import { utf8 } from '../../xrpl/hex.ts';
import {
  reportProofName,
  reportSignature,
  signedReportMessage,
  type SpendingReport,
  verifySpendingReport,
} from '../proofName.ts';

const secret = 'test-report-secret';
const origin = 'https://xrp.eco';
const box = testWallet(1);
const report: SpendingReport = {
  body: '炊き出しの食材を購入しました',
  photo: 'AB'.repeat(32),
  txHashes: ['C'.repeat(64)],
};

const signed = async (contents: SpendingReport) => {
  const challenge = await createChallenge(secret, { app: ECO_APP, origin });
  const message = signedReportMessage({ campaignId: 'c1', challenge, origin, report: contents });

  return { challenge, publicKey: box.publicKey, signature: box.signMessage(utf8(message)) };
};

const altered: Array<SpendingReport> = [
  { ...report, body: '別の用途に使いました' },
  { ...report, txHashes: ['D'.repeat(64)] },
  { ...report, photo: 'EF'.repeat(32) },
  { ...report, photo: null },
];

test('anyone checks with verifyMessage that the box key signed exactly these report contents', async () => {
  const proof = await signed(report);

  expect(
    verifySpendingReport({ ...proof, app: ECO_APP, campaignId: 'c1', origin, ...report }),
  ).toBe(box.address);

  for (const contents of altered) {
    expect(
      verifySpendingReport({ ...proof, app: ECO_APP, campaignId: 'c1', origin, ...contents }),
    ).toBeUndefined();
  }
});

test('the server’s proof check refuses a signature that does not cover the submitted contents', async () => {
  const ledger = fakeLedger({ account_info: () => ({ account_data: { Flags: 0 } }) }).client;
  const check = async (signedFor: SpendingReport, submitted: SpendingReport) =>
    provesAccount(
      secret,
      {
        account: box.address,
        app: ECO_APP,
        ...(await signed(signedFor)),
        name: reportProofName('c1', submitted),
        origin,
      },
      ledger,
    );

  expect(await check(report, report)).toBe(true);

  for (const contents of altered) {
    expect(await check(report, contents)).toBe(false);
  }
});

test('the signed contents are the ones the server stores: trimmed body, uppercase unique hashes and photo', () => {
  expect(
    reportProofName('c1', {
      body: `  ${report.body}\n`,
      photo: 'ab'.repeat(32),
      txHashes: ['c'.repeat(64), 'C'.repeat(64)],
    }),
  ).toBe(reportProofName('c1', report));
});

test('a reader sees whether the stored proof checks out against the box account', async () => {
  const proof = { ...(await signed(report)), app: ECO_APP, origin };

  expect(reportSignature({ campaignId: 'c1', proof, ...report }, box.address)).toBe('checked');
  expect(reportSignature({ campaignId: 'c1', proof, ...report }, testWallet(2).address)).toBe(
    'failed',
  );

  for (const contents of altered) {
    expect(reportSignature({ campaignId: 'c1', proof, ...contents }, box.address)).toBe('failed');
  }

  expect(reportSignature({ campaignId: 'c1', proof: null, ...report }, box.address)).toBe(
    'missing',
  );
});
