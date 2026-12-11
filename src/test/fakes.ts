import * as v from 'valibot';
import { vi } from 'vite-plus/test';
import type { RpcClient } from 'xrp-dev/client';
import { Wallet } from 'xrp-dev/wallet';
import { FEE_SETTINGS } from '../xrpl/account.ts';
import { utf8 } from '../xrpl/hex.ts';
import type { AccountTxEntry, Flow } from '../xrpl/ledger.ts';

// ed25519 because it signs several times faster than secp256k1, whose first signature also builds tables.
// Tests about the algorithm itself (`keys`, `backup`) derive their own keys.
export const testWallet = (seed: number) =>
  Wallet.fromEntropy(new Uint8Array(16).fill(seed), { algorithm: 'ed25519' });

/** A 64-hex-digit ledger hash, distinct per `n`. */
export const hash = (n: number) => n.toString(16).toUpperCase().padStart(64, '0');

/** The `error` text of a refused response. */
export const errorOf = async (res: Response) =>
  v.parse(v.object({ error: v.string() }), await res.json()).error;

/** The `{ k, m, s }` body every signed route takes: `m` signed by `wallet`. */
export const signedMessage = (wallet: Wallet, m: string) => ({
  k: wallet.publicKey,
  m,
  s: wallet.signMessage(utf8(m)),
});

/** A validated Payment as `account_tx` (API v2) lists it. */
export const paymentEntry = ({
  amount = '1000000',
  at = '2026-11-20T13:25:00Z',
  from,
  hash,
  ledger,
  memos,
  result = 'tesSUCCESS',
  to,
}: {
  amount?: string | { currency: string; issuer: string; value: string };
  at?: string;
  from: string;
  hash: string;
  ledger?: number;
  memos?: NonNullable<AccountTxEntry['tx_json']>['Memos'];
  result?: string;
  to: string;
}): AccountTxEntry => ({
  close_time_iso: at,
  hash,
  ledger_index: ledger,
  meta: { delivered_amount: amount, TransactionResult: result },
  tx_json: { Account: from, Destination: to, Memos: memos, TransactionType: 'Payment' },
  validated: true,
});

/** An undated flow without a message; the hash is unique per counterparty and amount unless `more` names one. */
export const flow = (
  direction: Flow['direction'],
  counterparty: string,
  drops: bigint,
  more: Partial<Flow> = {},
): Flow => ({
  closedAt: null,
  counterparty,
  direction,
  drops,
  hash: `${counterparty}${drops}`,
  message: null,
  ...more,
});

export type Json =
  | boolean
  | number
  | string
  | null
  | undefined
  | Array<Json>
  | { [key: string]: Json };

type LedgerMethod =
  | 'account_info'
  | 'account_lines'
  | 'account_nfts'
  | 'account_objects'
  | 'account_tx'
  | 'fee'
  | 'ledger'
  | 'ledger_current'
  | 'ledger_entry'
  | 'ripple_path_find'
  | 'simulate'
  | 'submit'
  | 'tx';

export type LedgerParams = {
  account?: string;
  credential?: { credential_type?: string; issuer?: string; subject?: string };
  index?: string;
  ledger_index?: number | string;
  transaction?: string;
  tx_blob?: string;
  tx_json?: { TransactionType?: string };
  type?: string;
};

/** A ledger that answers only the RPC methods a test names. Any other call fails the test. */
export const fakeLedger = (
  handlers: Partial<Record<LedgerMethod, (params: LedgerParams) => Json>>,
) => {
  const calls: Array<string> = [];

  const client: RpcClient = {
    async request<T>(method: string, params: LedgerParams = {}): Promise<T> {
      // readAccount reads the reserves beside every account: these are the 1 XRP base and 0.2 XRP per object both
      // networks use. Kept out of `calls`, which lists what the code under test asked for.
      if (method === 'ledger_entry' && params.index === FEE_SETTINGS) {
        // SAFETY: the FeeSettings answer is the `T` readFeeSettings reads.
        return { node: { ReserveBaseDrops: '1000000', ReserveIncrementDrops: '200000' } } as T;
      }

      calls.push(method);
      // SAFETY: an unknown method finds no handler and fails below.
      const handler = handlers[method as LedgerMethod];

      if (!handler) {
        throw new Error(`unexpected RPC ${method}`);
      }

      // SAFETY: each test returns the reply shape of the method it fakes, which is the `T` its caller reads.
      return handler(params) as T;
    },
  };

  return { calls, client };
};

/** Hands a partial fake to code typed for a framework object it only partly reads. Every caller says why in SAFETY. */
export const partialFake = <Fake, Target>(fake: Fake): Target =>
  // SAFETY: the caller's SAFETY comment names the only members the code under test reads.
  // eslint-disable-next-line quality/no-chained-type-assertions -- the one place tests hand a partial fake to a framework type
  fake as unknown as Target;

/** An empty localStorage for one test. Node has none without `--localstorage-file`. */
export const freshStorage = () => {
  const items = new Map<string, string>();

  vi.stubGlobal('localStorage', {
    getItem: (key: string) => items.get(key) ?? null,
    removeItem: (key: string) => void items.delete(key),
    setItem: (key: string, value: string) => void items.set(key, value),
  });

  return items;
};

/**
 * The Workers Cache API for `caches.open`, keyed by URL. An entry whose `cache-control` max-age has passed is a miss,
 * as at the edge, so a test that waits past it sees the source again. Stub it with `vi.stubGlobal('caches', …)`.
 */
export const fakeCaches = () => {
  const entries = new Map<string, { response: Response; storedAt: number }>();

  const cache = {
    match: async (request: Request) => {
      const entry = entries.get(request.url);

      if (!entry) {
        return undefined;
      }

      const maxAge = /max-age=(\d+)/.exec(entry.response.headers.get('cache-control') ?? '')?.[1];

      if (maxAge && Date.now() - entry.storedAt > Number(maxAge) * 1000) {
        entries.delete(request.url);
        return undefined;
      }

      return entry.response.clone();
    },
    put: async (request: Request, response: Response) => {
      entries.set(request.url, { response: response.clone(), storedAt: Date.now() });
    },
  };

  return { caches: { open: async () => cache }, entries };
};
