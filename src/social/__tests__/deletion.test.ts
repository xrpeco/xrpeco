import { expect, test } from 'vite-plus/test';
import { signedMessage, testWallet } from '../../test/fakes.ts';
import { checkDeletion, type DeletionFields, deletionMessage, tombstoneKey } from '../deletion.ts';

const wallet = testWallet(3);
const other = testWallet(4);
const now = 1_795_000_000;

const fields: DeletionFields = {
  address: wallet.address,
  at: now,
  id: 'A'.repeat(64),
  kind: 'post',
};

const sign = (input: DeletionFields, signer = wallet) =>
  signedMessage(signer, deletionMessage(input));

// Ten minutes of clock skew either way: a deletion is sent right after signing, so a carried old copy is refused.
test('accepts a deletion signed within ten minutes either way of the server clock', () => {
  expect(checkDeletion(sign(fields), now)).toEqual(fields);
  expect(checkDeletion(sign(fields), now + 600)).toEqual(fields);
  expect(checkDeletion(sign(fields), now - 600)).toEqual(fields);
});

test('rejects a deletion a second past ten minutes old or ahead', () => {
  expect(checkDeletion(sign(fields), now + 601)).toBeNull();
  expect(checkDeletion(sign(fields), now - 601)).toBeNull();
});

test('rejects another key claiming the address', () => {
  expect(checkDeletion(sign(fields, other), now)).toBeNull();
  expect(checkDeletion({ ...sign(fields), k: other.publicKey }, now)).toBeNull();
});

test('rejects a changed target', () => {
  const signed = sign(fields);
  expect(checkDeletion({ ...signed, m: signed.m.replace('AAAA', 'BBBB') }, now)).toBeNull();
});

test('rejects an unknown kind', () => {
  // @ts-expect-error -- the kind a client might forge
  expect(checkDeletion(sign({ ...fields, kind: 'campaign' }), now)).toBeNull();
});

test('tombstone keys differ per owner and hide the id', () => {
  const key = tombstoneKey('secret', 'proxy-anpi', wallet.address, '山田太郎');
  expect(key).toMatch(/^[0-9A-F]{64}$/);
  expect(key).not.toBe(tombstoneKey('secret', 'proxy-anpi', other.address, '山田太郎'));
});
