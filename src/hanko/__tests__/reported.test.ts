import { expect, test } from 'vite-plus/test';
import { CREDENTIALS, type Credential } from '../../xrpl/credential.ts';
import { reportedBox } from '../reported.ts';

const verifier = 'rVerifierxxxxxxxxxxxxxxxxxxxxxxxxx';
const box = { account: 'rKumamotoBoxxxxxxxxxxxxxxxxxxxxxx', id: 'kumamoto-2026' };
const donor = 'rDonorxxxxxxxxxxxxxxxxxxxxxxxxxxx';
const payout = 'C3'.repeat(32);

const crane = (over: Partial<Credential> = {}): Credential => ({
  CredentialType: CREDENTIALS.SENBAZURU,
  Flags: 0x01_00_00,
  Issuer: verifier,
  Subject: box.account,
  accepted: true,
  expired: false,
  link: `xrp.eco/senbazuru/v1/${box.id}/${payout}/312`,
  ...over,
});

test('a donor’s stamp is marked once the box holds the verifier’s crane, with its payout and donor count', () => {
  expect(reportedBox(box, crane(), verifier)).toEqual({ donors: 312, reportTx: payout });
});

test('an older crane without a payout or count still marks the stamp, with nothing to follow', () => {
  expect(reportedBox(box, crane({ link: `xrp.eco/senbazuru/v1/${box.id}` }), verifier)).toEqual({
    donors: null,
    reportTx: null,
  });
});

test('no mark while the box has not accepted, the crane expired, or no crane exists', () => {
  expect(reportedBox(box, null, verifier)).toBeNull();
  expect(reportedBox(box, crane({ accepted: false }), verifier)).toBeNull();
  expect(reportedBox(box, crane({ expired: true }), verifier)).toBeNull();
});

test('a crane the verifier did not issue, or issued to someone else or for another box, earns no mark', () => {
  for (const bad of [
    // The box vouching for itself, or the donor-held credential an earlier version issued.
    crane({ Issuer: box.account }),
    crane({ Issuer: box.account, Subject: donor }),
    crane({ Subject: donor }),
    crane({ link: `xrp.eco/senbazuru/v1/iwate-2026/${payout}/9` }),
    crane({ link: null }),
    crane({ CredentialType: CREDENTIALS.SHOP }),
  ]) {
    expect(reportedBox(box, bad, verifier)).toBeNull();
  }
});
