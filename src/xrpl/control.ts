import * as v from 'valibot';
import type { RpcClient } from 'xrp-dev/client';
import type { TxJson } from 'xrp-dev/codec';
import type { LedgerIndex } from './account.ts';
import type { IssuedAmount } from './escrow.ts';
import { memo } from './meaning.ts';

const LSF_DISABLE_MASTER = 0x00_10_00_00;

const signerList = v.object({
  SignerEntries: v.array(
    v.object({ SignerEntry: v.object({ Account: v.string(), SignerWeight: v.number() }) }),
  ),
  SignerQuorum: v.number(),
});

// API v2 puts `signer_lists` next to `account_data`; v1 put it inside.
const accountInfo = v.object({
  account_data: v.object({
    Flags: v.number(),
    RegularKey: v.optional(v.string()),
    signer_lists: v.optional(v.array(signerList)),
  }),
  ledger_hash: v.optional(v.string()),
  ledger_index: v.optional(v.number()),
  signer_lists: v.optional(v.array(signerList)),
});

export type Control = {
  /** The validated ledger this answer is bound to; it says nothing about any other ledger. */
  ledger: { hash: string | null; index: number | null };
  master: boolean;
  regularKey: string | null;
  signers: { quorum: number; signers: Array<{ account: string; weight: number }> } | null;
};

/** Who can move this account's money, as the ledger says: the master key, a regular key, a signer list. */
export const readControl = async (
  client: RpcClient,
  account: string,
  ledgerIndex: LedgerIndex = 'validated',
): Promise<Control> => {
  const info = v.parse(
    accountInfo,
    await client.request('account_info', {
      account,
      ledger_index: ledgerIndex,
      signer_lists: true,
    }),
  );

  const list = (info.signer_lists ?? info.account_data.signer_lists)?.[0];

  return {
    ledger: { hash: info.ledger_hash ?? null, index: info.ledger_index ?? null },
    master: (info.account_data.Flags & LSF_DISABLE_MASTER) === 0,
    regularKey: info.account_data.RegularKey ?? null,
    signers: list
      ? {
          quorum: list.SignerQuorum,
          signers: list.SignerEntries.map(({ SignerEntry }) => ({
            account: SignerEntry.Account,
            weight: SignerEntry.SignerWeight,
          })),
        }
      : null,
  };
};

export const refundPaymentTx = ({
  account,
  amount,
  destination,
  originalTxHash,
  reason,
}: {
  account: string;
  amount: string | IssuedAmount;
  destination: string;
  originalTxHash: string;
  reason: string;
}): TxJson => ({
  Account: account,
  Amount: amount,
  Destination: destination,
  Memos: [memo('control', { action: 'refund', originalTxHash, reason })],
  TransactionType: 'Payment',
});

export const revokeCredentialTx = ({
  credentialTypeHex,
  issuer,
  subject,
}: {
  credentialTypeHex: string;
  issuer: string;
  subject: string;
}): TxJson => ({
  Account: issuer,
  CredentialType: credentialTypeHex,
  Issuer: issuer,
  Subject: subject,
  TransactionType: 'CredentialDelete',
});
