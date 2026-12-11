import * as v from 'valibot';
import { expect, test } from 'vite-plus/test';
import { decode, type TxJson, verifyTransaction } from 'xrp-dev/codec';
import { CREDENTIALS } from '../credential.ts';
import {
  destroyKeypair,
  keypairFromEntropy,
  signAuthorityChange,
  signForMultisig,
} from '../keys.ts';
import { combineSigners, multisignFee, signerListSetTx, verifySigner } from '../multisig.ts';

const keypair = (seed: number) => keypairFromEntropy(new Uint8Array(16).fill(seed), 'ed25519');

const RELIEF_ISSUER = 'rn1PjNo4nyiANXGUxKvtntfjkDtQoL232y';
const household = 'rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh';

// A mock municipality's eligibility credential, filled the way prepareCosign leaves it.
const credential: TxJson = {
  Account: RELIEF_ISSUER,
  CredentialType: CREDENTIALS.RISAI,
  Fee: multisignFee('12', 2),
  LastLedgerSequence: 9_000_300,
  Sequence: 4_812_001,
  SigningPubKey: '',
  Subject: household,
  TransactionType: 'CredentialCreate',
};

const signerAccounts = (blob: string) =>
  v
    .parse(v.array(v.object({ Signer: v.object({ Account: v.string() }) })), decode(blob).Signers)
    .map((entry) => entry.Signer.Account);

test('a multisigned transaction pays the base fee once for itself and once per signature', () => {
  expect(multisignFee('12', 2)).toBe('36');
  expect(multisignFee('10', 3)).toBe('40');
});

test('two signers combine into what rippled accepts: empty SigningPubKey, Signers ascending by account ID', () => {
  // Seeds 1 and 2: their addresses sort the other way round from their account IDs, so string order would be wrong.
  const pair = [keypair(1), keypair(2)] as const;

  const signers = pair.map((key) => signForMultisig(key, credential));
  const blob = combineSigners(credential, signers);
  const signed = decode(blob);

  expect(verifyTransaction(blob)).toBe(true);
  expect(signed.SigningPubKey).toBe('');
  expect(signed.TxnSignature).toBeUndefined();
  expect(signed.Fee).toBe('36');

  expect(signerAccounts(blob)).toEqual([pair[1].address, pair[0].address]);

  pair.forEach(destroyKeypair);
});

test('a signature over any other transaction does not verify for this one', () => {
  const key = keypair(3);
  const signer = signForMultisig(key, { ...credential, Sequence: 4_812_002 });

  expect(verifySigner(credential, signer)).toBe(false);
  expect(verifySigner(credential, signForMultisig(key, credential))).toBe(true);
});

test('co-signing never hands the account to another key, nor signs for the signer’s own account', () => {
  const key = keypair(4);

  expect(() =>
    signForMultisig(key, {
      ...signerListSetTx(RELIEF_ISSUER, 1, [key.address]),
      Fee: '36',
      Sequence: 1,
      SigningPubKey: '',
    }),
  ).toThrow(/SignerListSet/);

  expect(() =>
    signForMultisig(key, { ...credential, Account: key.address, Subject: RELIEF_ISSUER }),
  ).toThrow(/own transaction/);

  expect(() => signForMultisig(key, { ...credential, SigningPubKey: key.publicKey })).toThrow(
    /unsigned/,
  );
});

test('only the setup tool’s two transactions may change who controls an account', () => {
  const key = keypair(5);
  const base = { Account: key.address, Fee: '12', Sequence: 1 };

  const list = signAuthorityChange(key, {
    ...base,
    ...signerListSetTx(key.address, 2, [household, RELIEF_ISSUER]),
  });

  expect(verifyTransaction(list.tx_blob)).toBe(true);
  expect(decode(list.tx_blob).SignerQuorum).toBe(2);

  const off = signAuthorityChange(key, { ...base, SetFlag: 4, TransactionType: 'AccountSet' });
  expect(verifyTransaction(off.tx_blob)).toBe(true);

  expect(() =>
    signAuthorityChange(key, {
      ...base,
      Amount: '1000000',
      Destination: RELIEF_ISSUER,
      TransactionType: 'Payment',
    }),
  ).toThrow(/Only SignerListSet/);

  expect(() =>
    signAuthorityChange(key, {
      ...base,
      Account: RELIEF_ISSUER,
      SignerQuorum: 0,
      TransactionType: 'SignerListSet',
    }),
  ).toThrow(/Only SignerListSet/);

  destroyKeypair(key);
});
