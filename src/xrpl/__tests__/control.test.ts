import { expect, test } from 'vite-plus/test';
import { fakeLedger } from '../../test/fakes.ts';
import { readControl } from '../control.ts';

const box = 'rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh';
const other = 'rHsMGQEkVNJmpGWs8XUBoTBiAAbwxZN5v3';

const ledger = (accountData: Record<string, string | number>) =>
  fakeLedger({ account_info: () => ({ account_data: { Account: box, Flags: 0, ...accountData } }) })
    .client;

test('a second key that can also move the money is shown', async () => {
  expect(await readControl(ledger({ RegularKey: other }), box)).toMatchObject({
    master: true,
    regularKey: other,
    signers: null,
  });
});

// API v2 answers the signer list next to account_data, v1 inside it.
test('a signer list shows how many of whom must agree, in either API shape', async () => {
  const list = {
    SignerEntries: [
      { SignerEntry: { Account: other, SignerWeight: 1 } },
      { SignerEntry: { Account: box, SignerWeight: 1 } },
    ],
    SignerQuorum: 2,
  };

  const expected = {
    quorum: 2,
    signers: [
      { account: other, weight: 1 },
      { account: box, weight: 1 },
    ],
  };

  const v2 = fakeLedger({
    account_info: () => ({ account_data: { Flags: 0x00_10_00_00 }, signer_lists: [list] }),
  }).client;

  const v1 = fakeLedger({
    account_info: () => ({ account_data: { Flags: 0, signer_lists: [list] } }),
  }).client;

  expect(await readControl(v2, box)).toMatchObject({
    master: false,
    regularKey: null,
    signers: expected,
  });
  expect(await readControl(v1, box)).toMatchObject({ master: true, signers: expected });
});
