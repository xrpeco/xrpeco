import * as v from 'valibot';
import { decodeAccountId, publicKeyToAddress } from 'xrp-dev/address';
import type { RpcClient } from 'xrp-dev/client';
import { encode, type TxJson, verifyTransaction } from 'xrp-dev/codec';
import { bytesToHex } from 'xrp-dev/crypto';
import { readObjects } from './account.ts';
import type { SignerEntry } from './keys.ts';

export type SignerList = { quorum: number; weights: ReadonlyMap<string, number> };

/** Every signer weighs 1, so `quorum` of them must sign. */
export const signerListSetTx = (
  account: string,
  quorum: number,
  signers: ReadonlyArray<string>,
): TxJson => ({
  Account: account,
  SignerEntries: signers.map((signer) => ({
    SignerEntry: { Account: signer, SignerWeight: 1 },
  })),
  SignerQuorum: quorum,
  TransactionType: 'SignerListSet',
});

/** rippled charges a multisigned transaction the base fee once for itself and once per signature. */
export const multisignFee = (baseDrops: string, signatures: number) =>
  String(BigInt(baseDrops) * BigInt(1 + signatures));

const signerListObject = v.object({
  SignerEntries: v.array(
    v.object({ SignerEntry: v.object({ Account: v.string(), SignerWeight: v.number() }) }),
  ),
  SignerQuorum: v.number(),
});

/** The account's SignerList on the validated ledger, or null when it has none (it signs alone, as before). */
export const readSignerList = async (
  client: RpcClient,
  account: string,
): Promise<SignerList | null> => {
  const [list] = await readObjects(client, account, 'signer_list');

  if (!list) {
    return null;
  }

  const { SignerEntries, SignerQuorum } = v.parse(signerListObject, list);

  return {
    quorum: SignerQuorum,
    weights: new Map(
      SignerEntries.map(({ SignerEntry }) => [SignerEntry.Account, SignerEntry.SignerWeight]),
    ),
  };
};

const accountKey = (address: string) => bytesToHex(decodeAccountId(address));

/** rippled takes `Signers` only in ascending order of the 20-byte account ID, which is not the order of the addresses. */
const sortSigners = (signers: ReadonlyArray<SignerEntry>) =>
  signers.toSorted((a, b) => (accountKey(a.Account) < accountKey(b.Account) ? -1 : 1));

/** The signed blob: the unsigned transaction with every signature under `Signers`. */
export const combineSigners = (tx: TxJson, signers: ReadonlyArray<SignerEntry>) =>
  encode({
    ...tx,
    SigningPubKey: '',
    Signers: sortSigners(signers).map((signer) => ({ Signer: signer })),
  });

/** Whether `signer` signed exactly `tx` with the master key of its own account. */
export const verifySigner = (tx: TxJson, signer: SignerEntry) => {
  try {
    return (
      publicKeyToAddress(signer.SigningPubKey) === signer.Account &&
      verifyTransaction(combineSigners(tx, [signer]))
    );
  } catch {
    return false;
  }
};

/** The weight the present signatures add up to under `list`; signers not on it count nothing. */
export const signedWeight = (list: SignerList, signers: ReadonlyArray<SignerEntry>) =>
  signers.reduce((sum, signer) => sum + (list.weights.get(signer.Account) ?? 0), 0);
