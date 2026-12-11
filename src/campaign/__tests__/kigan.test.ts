import { expect, test } from 'vite-plus/test';
import { sha256 } from 'xrp-dev/crypto';
import { bytesToHex } from 'xrp-dev/crypto';
import { hash, paymentEntry, testWallet } from '../../test/fakes.ts';
import { hexUtf8, utf8, utf8FromHex } from '../../xrpl/hex.ts';
import { toFlows, type AccountTxEntry } from '../../xrpl/ledger.ts';
import { checkKigan, findKigan, KIGAN_COUNT, kiganTx } from '../kigan.ts';
import { giftsSince } from '../stats.ts';

const box = testWallet(1).address;
const donor = testWallet(2).address;

// What anyone recomputes from the ledger: SHA-256 of the gift hashes, upper case, one per line, in fold order.
const digest = (hashes: Array<string>) => bytesToHex(sha256(utf8(hashes.join('\n'))));
const openedAt = Date.parse('2026-11-01T00:00:00Z');
const expectation = { account: box, campaign: 'c1', openedAt };

const gift = (n: number, ledger: number) =>
  paymentEntry({ at: '2026-11-02T00:00:00Z', from: donor, hash: hash(n), ledger, to: box });

// Gifts 2 and 3 share ledger 11, listed out of order: the hash orders them. Gift n > 3 closes in ledger n + 8, and one
// gift past the thousandth shows that only the first KIGAN_COUNT are folded.
const gifts = [
  gift(1, 10),
  gift(3, 11),
  gift(2, 11),
  ...Array.from({ length: KIGAN_COUNT - 2 }, (_, i) => gift(i + 4, i + 12)),
];
const flows = giftsSince(toFlows(box, gifts), openedAt);
const cranes = Array.from({ length: KIGAN_COUNT }, (_, i) => hash(i + 1));
const thousandthLedger = KIGAN_COUNT + 8;

const entryOf = (
  txHash: string,
  ledger: number,
  tx: AccountTxEntry['tx_json'],
): AccountTxEntry => ({
  close_time_iso: '2026-11-03T00:00:00Z',
  hash: txHash,
  ledger_index: ledger,
  meta: { TransactionResult: 'tesSUCCESS' },
  tx_json: tx,
  validated: true,
});

// kiganTx's fields as an account_tx entry carries them: all strings.
const credentialTx = (): AccountTxEntry['tx_json'] => {
  const tx = kiganTx({ ...expectation, cranes: flows });

  return {
    Account: String(tx.Account),
    CredentialType: String(tx.CredentialType),
    Subject: String(tx.Subject),
    TransactionType: String(tx.TransactionType),
    URI: String(tx.URI),
  };
};

const record = (txHash: string, ledger: number, account = box): AccountTxEntry =>
  entryOf(txHash, ledger, { ...credentialTx(), Account: account });

// What boxes wrote before the record became a Credential: an AccountSet carrying a memo.
const legacyRecord = (txHash: string, ledger: number, campaign = 'c1'): AccountTxEntry => {
  const data = {
    campaign,
    count: KIGAN_COUNT,
    cranes: digest(cranes),
    lastGift: hash(KIGAN_COUNT),
    v: 1,
  };

  return entryOf(txHash, ledger, {
    Account: box,
    Memos: [
      {
        Memo: {
          MemoData: hexUtf8(JSON.stringify(data)),
          MemoType: hexUtf8('xrp.eco/kigan'),
        },
      },
    ],
    TransactionType: 'AccountSet',
  });
};

test('the box issues itself an ECO_KIGAN credential with a short URI naming its cranes', () => {
  const tx = kiganTx({ ...expectation, cranes: flows });

  expect(tx).toMatchObject({
    Account: box,
    CredentialType: hexUtf8('ECO_KIGAN'),
    Subject: box,
    TransactionType: 'CredentialCreate',
  });
  expect(tx).not.toHaveProperty('Expiration');

  const uri = utf8FromHex(String(tx.URI));

  expect(uri).toBe(`xrp.eco/kigan/v1/${digest(cranes)}/${hash(KIGAN_COUNT)}`);
});

test('the record names the first cranes in ledger order and verifies against the ledger', () => {
  expect(checkKigan(record('R1', 2000), flows, expectation)).toEqual({
    date: Date.parse('2026-11-03T00:00:00Z'),
    hash: 'R1',
    ledger: 2000,
  });
});

test('a tampered gift list, a wrong signer or an early record fails', () => {
  const tampered = flows.map((flow) => (flow.hash === hash(2) ? { ...flow, hash: hash(0) } : flow));

  expect(checkKigan(record('R1', 2000), tampered, expectation)).toBeNull();
  expect(checkKigan(record('R1', 2000, donor), flows, expectation)).toBeNull();
  // Closed in the same ledger as the thousandth crane, so it could not have known it.
  expect(checkKigan(record('R1', thousandthLedger), flows, expectation)).toBeNull();
});

test('a credential the box issued to someone else, or of another type, is no 満願', () => {
  const tx = credentialTx();

  expect(checkKigan(entryOf('R1', 2000, { ...tx, Subject: donor }), flows, expectation)).toBeNull();
  expect(
    checkKigan(
      entryOf('R1', 2000, { ...tx, CredentialType: hexUtf8('ECO_SENBAZURU') }),
      flows,
      expectation,
    ),
  ).toBeNull();
});

test('a record from an older box (AccountSet memo) is still read, and only for its own campaign', () => {
  expect(checkKigan(legacyRecord('L1', 2000), flows, expectation)).toMatchObject({
    hash: 'L1',
    ledger: 2000,
  });
  expect(checkKigan(legacyRecord('L1', 2000, 'c2'), flows, expectation)).toBeNull();
});

test('only the first valid record counts', () => {
  const entries = [...gifts, record('R2', 3000), record('R1', 2000), record('R0', 2500, donor)];

  expect(findKigan(entries, expectation)?.hash).toBe('R1');
  expect(
    findKigan([...gifts, record('R2', 3000), legacyRecord('L1', 2000)], expectation)?.hash,
  ).toBe('L1');
});
