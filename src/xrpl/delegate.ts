import * as v from 'valibot';
import { isValidClassicAddress } from 'xrp-dev/address';
import type { RpcClient } from 'xrp-dev/client';
import type { TxJson } from 'xrp-dev/codec';
import { type LedgerIndex, readObjects } from './account.ts';
import { DROPS_PER_XRP } from './network.ts';

// The whole Payment transaction type. The granular payment permissions (PaymentMint / PaymentBurn) cover only an
// issuer's own tokens, so they do not fit sending XRP.
export const PAYMENT_PERMISSION = 'Payment';

// Granting replaces the whole list; an empty list deletes the Delegate entry.
export const delegateSetTx = (
  account: string,
  authorize: string,
  permissions: ReadonlyArray<string>,
): TxJson => ({
  Account: account,
  Authorize: authorize,
  Permissions: permissions.map((PermissionValue) => ({ Permission: { PermissionValue } })),
  TransactionType: 'DelegateSet',
});

const delegateEntry = v.object({
  Account: v.string(),
  Authorize: v.string(),
  Permissions: v.array(v.object({ Permission: v.object({ PermissionValue: v.string() }) })),
});

export type Delegation = { account: string; delegate: string; permissions: Array<string> };

// Every account `account` lets act for it.
export const readDelegates = async (
  client: RpcClient,
  account: string,
  ledgerIndex: LedgerIndex = 'validated',
): Promise<Array<Delegation>> =>
  (await readObjects(client, account, 'delegate', ledgerIndex)).flatMap((object) => {
    const parsed = v.safeParse(delegateEntry, object);

    return parsed.success && parsed.output.Account === account
      ? [
          {
            account,
            delegate: parsed.output.Authorize,
            permissions: parsed.output.Permissions.map(
              ({ Permission }) => Permission.PermissionValue,
            ),
          },
        ]
      : [];
  });

export const canPayFor = (delegations: ReadonlyArray<Delegation>, delegate: string) =>
  delegations.some(
    (delegation) =>
      delegation.delegate === delegate && delegation.permissions.includes(PAYMENT_PERMISSION),
  );

// The same checks the signer enforces (`src/xrpl/keys.ts`), shown before the passkey prompt.
export const delegateProblem = ({
  address,
  owner,
}: {
  address: string;
  owner: string;
}): 'invalid' | 'self' | null =>
  !isValidClassicAddress(address) ? 'invalid' : address === owner ? 'self' : null;

// The ledger has no spending cap for a delegate, so the only guard is a second look before a big payment: at least
// 100 XRP, or half of what the account can spend.
const LARGE_PAYMENT_DROPS = 100n * DROPS_PER_XRP;

export const isLargePayment = (drops: bigint, available: bigint) =>
  drops >= LARGE_PAYMENT_DROPS || drops * 2n >= available;

// Signed by the delegate, who also pays the fee; the money moves from `account`.
export const delegatedPaymentTx = ({
  account,
  delegate,
  destination,
  drops,
}: {
  account: string;
  delegate: string;
  destination: string;
  drops: bigint;
}): TxJson => ({
  Account: account,
  Amount: String(drops),
  Delegate: delegate,
  Destination: destination,
  TransactionType: 'Payment',
});
