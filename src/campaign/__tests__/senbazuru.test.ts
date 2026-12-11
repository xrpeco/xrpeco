import { expect, test } from 'vite-plus/test';
import { CREDENTIALS } from '../../xrpl/credential.ts';
import { utf8FromHex } from '../../xrpl/hex.ts';
import {
  parseSenbazuruLink,
  senbazuruAcceptTx,
  senbazuruCreateTx,
  senbazuruLink,
  verifiedReportTx,
} from '../senbazuru.ts';

const verifier = 'rVerifierxxxxxxxxxxxxxxxxxxxxxxxxx';
const boxAccount = 'rKumamotoBoxxxxxxxxxxxxxxxxxxxxxx';
const payout = 'A1'.repeat(32);

test('the verifier issues the credential to the box account, naming the box, its verified payout and its donor count', () => {
  const tx = senbazuruCreateTx({
    campaignId: 'kumamoto-2026',
    report: { donors: 312, tx: payout.toLowerCase() },
    subject: boxAccount,
    verifier,
  });

  expect(tx).toMatchObject({
    Account: verifier,
    CredentialType: CREDENTIALS.SENBAZURU,
    Subject: boxAccount,
    TransactionType: 'CredentialCreate',
  });

  const uri = String(utf8FromHex(String(tx.URI)));

  expect(uri).toBe(`xrp.eco/senbazuru/v1/kumamoto-2026/${payout}/312`);
  expect(parseSenbazuruLink(uri)).toEqual({
    campaignId: 'kumamoto-2026',
    donors: 312,
    reportTx: payout,
  });
  expect(tx).not.toHaveProperty('Expiration');
});

test('the URI stays inside the ledger limit for the longest box id and a huge donor count', () => {
  const link = senbazuruLink('x'.repeat(40), { donors: 999_999_999, tx: payout });

  expect(Buffer.byteLength(link)).toBeLessThan(256);
});

test('the box accepts from its own account, naming the verifier as issuer', () => {
  expect(senbazuruAcceptTx({ subject: boxAccount, verifier })).toEqual({
    Account: boxAccount,
    CredentialType: CREDENTIALS.SENBAZURU,
    Issuer: verifier,
    TransactionType: 'CredentialAccept',
  });
});

test('credentials from before reports were named still read, and foreign or malformed URIs do not', () => {
  expect(parseSenbazuruLink('xrp.eco/senbazuru/v1/abc123')).toEqual({
    campaignId: 'abc123',
    donors: null,
    reportTx: null,
  });
  expect(parseSenbazuruLink(`xrp.eco/senbazuru/v1/abc123/${payout}`)).toEqual({
    campaignId: 'abc123',
    donors: null,
    reportTx: payout,
  });
  expect(parseSenbazuruLink('xrp.eco/kigan/v1/abc123')).toBeNull();
  expect(parseSenbazuruLink('xrp.eco/senbazuru/v1/abc123/not-a-hash')).toBeNull();
  expect(parseSenbazuruLink(`xrp.eco/senbazuru/v1/abc123/${payout}/many`)).toBeNull();
});

test('a spending report earns a crane only when a payout it cites left the box on the ledger', () => {
  const other = 'B2'.repeat(32);
  const reports = [{ txHashes: ['short', other.toLowerCase(), payout] }, { txHashes: [] }];

  // Words alone, or a cited payment the ledger does not show the box sending, verify nothing.
  expect(verifiedReportTx([{ txHashes: [] }], new Set([payout]))).toBeNull();
  expect(verifiedReportTx(reports, new Set())).toBeNull();
  // The first cited payout that did leave the box is the one the credential names.
  expect(verifiedReportTx(reports, new Set([payout]))).toBe(payout);
  expect(verifiedReportTx(reports, new Set([payout, other]))).toBe(other);
});
