import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';
import type { TxJson } from 'xrp-dev/codec';
import { COSIGNERS, cosignerAddresses } from '../../demo/keys.ts';
import { MOCK_HOUSEHOLDS, RELIEF_ISSUER } from '../../demo/scenario.ts';
import { clearTables } from '../../test/sqliteDb.ts';
import { multisignFee, type SignerList } from '../../xrpl/multisig.ts';
import {
  addCosignature,
  COSIGN_TTL_MS,
  cosignAs,
  cosignRefusal,
  createCosign,
  openCosigns,
  readCosign,
} from '../cosign.ts';
import { ELIGIBILITY_TYPE } from '../engine.ts';

vi.mock('void/db', () => import('../../test/voidDb.ts'));

const master = 'test seed for the three cosigners';
const now = 1_795_000_000_000;
const household = MOCK_HOUSEHOLDS[0];

// The SignerList tools/demo/relief-accounts.ts --multisig sets: the three cosigners, 2 of 3.
const list: SignerList = {
  quorum: 2,
  weights: new Map(cosignerAddresses(master).map((address) => [address, 1])),
};

// The eligibility credential as prepareCosign fixes it: base fee 12 drops, two signatures.
const credential: TxJson = {
  Account: RELIEF_ISSUER,
  CredentialType: ELIGIBILITY_TYPE,
  Fee: multisignFee('12', 2),
  LastLedgerSequence: 9_000_300,
  Sequence: 4_812_001,
  SigningPubKey: '',
  Subject: household.wallet,
  TransactionType: 'CredentialCreate',
};

// Staff member "u-akiyama" asks; the server's key signs for them.
const request = async () => {
  const created = await createCosign({
    account: RELIEF_ISSUER,
    createdBy: 'u-akiyama',
    householdId: household.id,
    signer: cosignAs(master, COSIGNERS.server, credential),
    tx: credential,
  });

  if ('refused' in created) {
    throw new Error(created.refused);
  }

  const row = await readCosign(created.id);

  if (!row) {
    throw new Error('request not stored');
  }

  return row;
};

beforeEach(() => {
  clearTables('relief_cosign');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(now);
});

afterEach(() => vi.useRealTimers());

test('a credential with only the server’s signature waits: nothing to send, and it is listed for a second signer', async () => {
  const row = await request();

  expect(row.submittedHash).toBeNull();
  expect(cosignRefusal(row, 'u-baba')).toBeNull();

  const waiting = await openCosigns();
  expect(waiting.map((item) => item.id)).toEqual([row.id]);

  // Under a 3-of-3 list a second signature is still not enough.
  const strict = { ...list, quorum: 3 };

  const second = await addCosignature(
    row,
    cosignAs(master, COSIGNERS.reviewer, credential),
    strict,
    'u-baba',
  );

  expect(second).toEqual({ blob: null });
});

test('the same signer twice is refused, and the request keeps its one signature', async () => {
  const row = await request();

  expect(
    await addCosignature(row, cosignAs(master, COSIGNERS.server, credential), list, 'u-baba'),
  ).toEqual({
    refused: 'duplicate_signer',
  });

  expect(JSON.parse((await readCosign(row.id))?.signers ?? '[]')).toHaveLength(1);
});

test('an expired request is refused, drops off the list, and frees the issuer for a new one', async () => {
  const row = await request();
  vi.setSystemTime(now + COSIGN_TTL_MS);
  expect(cosignRefusal(row, 'u-baba')).toBe('cosign_expired');
  expect(await openCosigns()).toEqual([]);
  expect((await request()).id).not.toBe(row.id);
});

test('a second request for the issuer waits until the open one is done', async () => {
  await request();

  vi.setSystemTime(now + 1000);
  const second = await createCosign({
    account: RELIEF_ISSUER,
    createdBy: 'u-baba',
    householdId: MOCK_HOUSEHOLDS[1].id,
    signer: cosignAs(master, COSIGNERS.server, credential),
    tx: credential,
  });

  expect(second).toEqual({ refused: 'cosign_pending' });
});

const ask = (householdId: string) =>
  createCosign({
    account: RELIEF_ISSUER,
    createdBy: 'u-akiyama',
    householdId,
    signer: cosignAs(master, COSIGNERS.server, credential),
    tx: credential,
  });

test('two requests for the issuer at the same moment store one, and the other waits', async () => {
  const answers = await Promise.all([ask(household.id), ask(MOCK_HOUSEHOLDS[1].id)]);

  expect(answers.filter((answer) => 'refused' in answer)).toEqual([{ refused: 'cosign_pending' }]);
  expect(await openCosigns()).toHaveLength(1);
});

test('a key off the list or a signature over another tx counts nothing', async () => {
  const row = await request();

  const stranger = cosignAs('another seed', COSIGNERS.reviewer, credential);
  expect(await addCosignature(row, stranger, list, 'u-baba')).toEqual({ refused: 'not_a_signer' });

  const elsewhere = cosignAs(master, COSIGNERS.oracle, { ...credential, Sequence: 4_812_002 });
  expect(await addCosignature(row, elsewhere, list, 'u-baba')).toEqual({
    refused: 'bad_signature',
  });
});
