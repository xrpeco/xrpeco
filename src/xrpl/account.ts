import * as v from 'valibot';
import type { RpcClient } from 'xrp-dev/client';

type AccountInfo = {
  account_data: { Balance: string; OwnerCount: number; PreviousTxnID?: string };
  ledger_index: number;
};

export type AccountState =
  | { status: 'missing' }
  | {
      balance: bigint;
      lastTx: string | null;
      /** The validated ledger this answer is from. */
      ledgerIndex: number;
      ownerCount: number;
      /** The ledger's live reserves, read with the account: spendable() subtracts them. */
      reserves: Reserves;
      status: 'active';
    };

export type Reserves = { base: bigint; increment: bigint };

/** Figures for UI copy only. Spendable balances use the live FeeSettings reserves (`Reserves`). */
export const BASE_RESERVE_DROPS = 1_000_000n;
export const OWNER_RESERVE_DROPS = 200_000n;

// The FeeSettings singleton: its ID is fixed by the protocol.
export const FEE_SETTINGS = '4BC50C9B0D8515D3EAAE1E74B29A95804346C491EE1A95BF25E4AAB854A6A651';

// Before the XRPFees amendment the reserves were numbers named without "Drops", and BaseFee a UInt64 in hex.
export const feeSettings = v.object({
  BaseFee: v.optional(v.pipe(v.string(), v.regex(/^[0-9A-Fa-f]{1,16}$/))),
  BaseFeeDrops: v.optional(v.pipe(v.string(), v.regex(/^\d+$/))),
  ReserveBase: v.optional(v.number()),
  ReserveBaseDrops: v.optional(v.string()),
  ReserveIncrement: v.optional(v.number()),
  ReserveIncrementDrops: v.optional(v.string()),
});

export const reservesOf = (fees: v.InferOutput<typeof feeSettings>): Reserves => ({
  base: BigInt(fees.ReserveBaseDrops ?? fees.ReserveBase ?? 0),
  increment: BigInt(fees.ReserveIncrementDrops ?? fees.ReserveIncrement ?? 0),
});

export const readFeeSettings = async (client: RpcClient) =>
  v.parse(
    feeSettings,
    (
      await client.request<{ node: unknown }>('ledger_entry', {
        index: FEE_SETTINGS,
        ledger_index: 'validated',
      })
    ).node,
  );

// Validators change the reserves only by a SetFee vote on a flag ledger (https://xrpl.org/docs/concepts/accounts/reserves),
// so one read per client is enough.
// ponytail: cached for the client's life; a long-open tab misses a vote until reload. Add a TTL if votes become common.
const reserveReads = new WeakMap<RpcClient, Promise<Reserves>>();

export const readReserves = (client: RpcClient): Promise<Reserves> => {
  const cached = reserveReads.get(client);

  if (cached) {
    return cached;
  }

  const read = readFeeSettings(client).then(reservesOf);
  reserveReads.set(client, read);
  // A failed read is not kept: the next readAccount tries again.
  read.catch(() => reserveReads.delete(client));

  return read;
};

// rippled's error code is entryNotFound, but xrp-dev reports its message ("Entry not found.") as well.
export const isEntryMissing = (error: Error) =>
  /entryNotFound|objectNotFound|Entry not found|Object not found/i.test(error.message);

export const isMissing = (error: Error) => /actNotFound|Account not found/i.test(error.message);

export const readAccount = async (client: RpcClient, account: string): Promise<AccountState> => {
  try {
    const [{ account_data, ledger_index }, reserves] = await Promise.all([
      client.request<AccountInfo>('account_info', { account, ledger_index: 'validated' }),
      readReserves(client),
    ]);

    return {
      balance: BigInt(account_data.Balance),
      lastTx: account_data.PreviousTxnID ?? null,
      ledgerIndex: ledger_index,
      ownerCount: account_data.OwnerCount,
      reserves,
      status: 'active',
    };
  } catch (error) {
    if (error instanceof Error && isMissing(error)) {
      return { status: 'missing' };
    }

    throw error;
  }
};

export const spendable = (state: AccountState) => {
  if (state.status !== 'active') {
    return 0n;
  }

  const free =
    state.balance - state.reserves.base - state.reserves.increment * BigInt(state.ownerCount);

  return free > 0n ? free : 0n;
};

export type LedgerIndex = number | 'validated';

// Entries are whatever the node sent: each caller validates the fields it reads.
export const readObjects = async (
  client: RpcClient,
  account: string,
  type?: string,
  ledgerIndex: LedgerIndex = 'validated',
): Promise<Array<unknown>> => {
  const objects: Array<unknown> = [];
  let ledger = ledgerIndex;
  let marker: unknown;

  for (let page = 0; page < 10; page++) {
    let result;

    try {
      result = await client.request<{
        account_objects: Array<unknown>;
        ledger_index?: number;
        marker?: unknown;
      }>('account_objects', { account, ledger_index: ledger, limit: 400, marker, type });
    } catch (error) {
      // An account the ledger has never seen holds nothing: a box nobody has funded yet is empty, not broken.
      if (error instanceof Error && isMissing(error)) {
        marker = undefined;

        break;
      }

      throw error;
    }

    objects.push(...result.account_objects);
    marker = result.marker;
    // A marker belongs to the ledger it was read from; 'validated' may name a newer one on the next page.
    ledger = result.ledger_index ?? ledger;

    if (!marker) {
      break;
    }
  }

  if (marker) {
    throw new Error('account_objects has more than 4000 entries; refusing a partial read.');
  }

  return objects;
};
