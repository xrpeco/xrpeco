import { expect, test } from 'vite-plus/test';
import { decode, hashTransaction, type TxJson } from 'xrp-dev/codec';
import { entropyToSeed, Wallet } from 'xrp-dev/wallet';
import { fakeLedger, type Json, testWallet } from '../../test/fakes.ts';
import { CREDENTIALS } from '../../xrpl/credential.ts';
import { fromHex, hexUtf8 } from '../../xrpl/hex.ts';
import { cardRelease } from '../cardRelease.ts';
import {
  backfillReleases,
  issueRelease,
  pledgeStage,
  readRelease,
  RELEASE_BACKFILL_MAX,
  releaseLink,
} from '../release.ts';

const VERIFIER_SEED = entropyToSeed(new Uint8Array(16).fill(1), 'ed25519');
const VERIFIER = (() => {
  const wallet = Wallet.fromSeed(VERIFIER_SEED);
  const { address } = wallet;

  wallet.destroy();

  return address;
})();
const BOX = testWallet(2).address;
const NOTE = '2026/11/21 03:12:00 熊本県熊本地方 震度6弱';

const ledgerWith = (credential: Json | null, issued: Array<Json> = []) => {
  const submitted: Array<TxJson> = [];
  const seen = new Set<string>();

  const { client } = fakeLedger({
    account_info: () => ({
      account_data: { Balance: '100000000', Flags: 0, OwnerCount: 0, Sequence: 50 },
      ledger_index: 100,
    }),
    account_objects: () => ({ account_objects: issued, ledger_index: 100 }),
    fee: () => ({ drops: { base_fee: '10', open_ledger_fee: '10' }, ledger_current_index: 100 }),
    ledger: () => ({ ledger_index: 100 }),
    ledger_entry: () => {
      if (!credential) {
        throw new Error('entryNotFound');
      }

      return { index: 'A'.repeat(64), node: credential };
    },
    simulate: () => ({ applied: false, engine_result: 'tesSUCCESS' }),
    submit: ({ tx_blob }) => {
      const blob = String(tx_blob);
      const txHash = hashTransaction(blob);

      if (!seen.has(txHash)) {
        seen.add(txHash);
        submitted.push(decode(blob));
      }

      return { engine_result: 'tesSUCCESS', engine_result_message: '' };
    },
    tx: () => ({ meta: { TransactionResult: 'tesSUCCESS' }, validated: true }),
  });

  return { client, submitted };
};

const releaseEntry = (flags: number, subject = BOX): Json => ({
  CredentialType: CREDENTIALS.KAIHO,
  Flags: flags,
  Issuer: VERIFIER,
  Subject: subject,
  URI: hexUtf8(releaseLink('c1', NOTE)),
});

test('a pledge release issues the verifier’s release credential to the box, and asks the box for nothing', async () => {
  const { client, submitted } = ledgerWith(null);

  await issueRelease(client, { box: BOX, campaignId: 'c1', note: NOTE, seed: VERIFIER_SEED });

  expect(submitted).toHaveLength(1);
  expect(submitted[0]).toMatchObject({
    Account: VERIFIER,
    CredentialType: CREDENTIALS.KAIHO,
    Subject: BOX,
    TransactionType: 'CredentialCreate',
    URI: hexUtf8(`xrp.eco/kaiho/v1/c1/${NOTE}`),
  });
});

test('a box already holding the release credential is not issued a second one', async () => {
  const { client, submitted } = ledgerWith(releaseEntry(0));

  await issueRelease(client, { box: BOX, campaignId: 'c1', note: NOTE, seed: VERIFIER_SEED });

  expect(submitted).toEqual([]);
});

test('a long trigger note is cut so the release link stays within the 256-byte credential URI', () => {
  const link = releaseLink('c1', '震'.repeat(200));

  expect(fromHex(hexUtf8(link)).length).toBeLessThanOrEqual(256);
  expect(link.startsWith('xrp.eco/kaiho/v1/c1/震')).toBe(true);
});

test('the release is read from the ledger: the verifier’s credential, accepted or not, and the note it names', async () => {
  const box = { box: BOX, campaignId: 'c1', verifier: VERIFIER };

  expect(await readRelease(ledgerWith(releaseEntry(0)).client, box)).toEqual({ note: NOTE });
  expect(await readRelease(ledgerWith(null).client, box)).toBeNull();
  // The issuer's statement is about the account; a link naming another box only loses the note.
  expect(
    await readRelease(ledgerWith(releaseEntry(0)).client, { ...box, campaignId: 'c2' }),
  ).toEqual({ note: null });
});

test('a card says released only from the ledger; the database only marks a release the ledger could not confirm', () => {
  const other = testWallet(71).address;

  expect(cardRelease({ account: BOX, released: [BOX], releasedInDb: false })).toBe('released');
  expect(cardRelease({ account: other, released: [BOX], releasedInDb: true })).toBeNull();
  expect(cardRelease({ account: other, released: null, releasedInDb: true })).toBe('unconfirmed');
  expect(cardRelease({ account: other, released: null, releasedInDb: false })).toBeNull();
});

test('a pledge box takes pledges only while neither the ledger nor the database records its release', () => {
  expect(pledgeStage({ released: { note: NOTE }, releasedInDb: true })).toBe('released');
  expect(pledgeStage({ released: { note: null }, releasedInDb: false })).toBe('released');
  // Before the ledger read is back, when it failed, or before the credential lands.
  expect(pledgeStage({ released: null, releasedInDb: true })).toBe('confirming');
  expect(pledgeStage({ released: null, releasedInDb: false })).toBe('open');
});

test('the back-fill issues the credential to released boxes that lack one, at most RELEASE_BACKFILL_MAX per run', async () => {
  const boxes = Array.from({ length: RELEASE_BACKFILL_MAX + 3 }, (_, index) => ({
    account: testWallet(index + 10).address,
    id: `c${index}`,
    note: NOTE,
  }));
  const { client, submitted } = ledgerWith(null, [releaseEntry(0, boxes[0].account)]);

  await backfillReleases(client, { boxes, seed: VERIFIER_SEED });

  expect(submitted.map((tx) => [tx.TransactionType, tx.Subject])).toEqual(
    boxes.slice(1, RELEASE_BACKFILL_MAX + 1).map((box) => ['CredentialCreate', box.account]),
  );
});
