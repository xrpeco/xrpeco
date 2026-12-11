import { type Handler, Hono } from 'hono';
import * as v from 'valibot';
import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';
import { ClientError, type RpcClient } from 'xrp-dev/client';
import { campaign, campaignPayee, matchEscrow, matchRelease } from '../../../db/schema.ts';
import { GET, POST } from '../../../routes/api/match.ts';
import { errorOf, hash, partialFake, testWallet } from '../../test/fakes.ts';
import { clearTables, db, seedUser } from '../../test/sqliteDb.ts';
import { conditionOfFulfillment } from '../../xrpl/condition.ts';
import { memo } from '../../xrpl/meaning.ts';
import { RIPPLE_EPOCH } from '../../xrpl/rippleTime.ts';
import { matchKeys } from '../match.ts';

// The same value the mocked env hands out for every secret, so the test derives the conditions the route expects.
const KEY = 'e'.repeat(40);
const box = testWallet(30).address;
const otherBox = testWallet(31).address;
const payee = testWallet(32).address;
const sponsor = testWallet(6).address;
const donor = testWallet(33).address;
const UNIT = '5000000';
const now = 1_795_000_000_000;

// Ripple time, as a validated transaction carries it.
const LOCKED_AT = now / 1000 - RIPPLE_EPOCH - 1000;

type LedgerParams = { escrow?: { owner: string; seq: number }; transaction?: string };

// The route asks for `tx` without api_version, so the node answers in v1: the transaction's fields and `date` sit at
// the top level beside `meta` and `validated`.
type Answer =
  | { account_flags: { depositAuth: boolean } }
  | {
      node: {
        Account: string;
        Amount: string;
        CancelAfter: number;
        Condition: string;
        Destination: string;
        PreviousTxnID: string;
      };
    }
  | {
      Account?: string;
      date: number;
      Destination?: string;
      Memos?: Array<ReturnType<typeof memo>>;
      meta?: { delivered_amount: string; TransactionResult: string };
      TransactionType?: string;
      validated?: boolean;
    };

// The route reads the ledger through serverClient and historyClient; the test answers from what `escrows` and `txs` hold.
// SAFETY: the holder starts empty and every test sets it in beforeEach before the route runs.
const { ledger } = vi.hoisted(() => ({ ledger: { current: undefined as RpcClient | undefined } }));

vi.mock('../../xrpl/serverClient.ts', () => ({
  historyClient: () => ledger.current,
  serverClient: () => ledger.current,
}));

vi.mock('void/db', () => import('../../test/voidDb.ts'));

vi.mock('void/env', () => ({
  env: new Proxy(
    {},
    { get: (_, key) => (key === 'XRPL_NETWORK' ? 'xrpl:testnet' : 'e'.repeat(40)) },
  ),
}));

// Void's guide keeps tests out of routes/; the route is mounted on a bare Hono app.
// SAFETY: the route reads only the request and answers with plain data; Void's context adds members it never touches.
const app = new Hono()
  .post('/api/match', partialFake<typeof POST, Handler>(POST))
  .get('/api/match', partialFake<typeof GET, Handler>(GET));

// Whether the box account requires deposit authorization, as account_info's account_flags says.
let boxDepositAuth = false;

// Escrows on the ledger by `owner:sequence`, each with the condition and creating transaction it was made with.
let escrows = new Map<string, { cancelAfter: number; condition: string; created: string }>();
let txs = new Map<string, Answer>();

// A sponsor's match escrow, as the ledger and its creating transaction show it.
const open = async (sequence: number, secondsLeft = 86_400) => {
  const slot = sequence.toString(16).padStart(16, '0');
  const { condition } = await matchKeys(KEY, { campaign: 'c1', slot, sponsor });
  const created = hash(1000 + sequence);

  escrows.set(`${sponsor}:${sequence}`, {
    cancelAfter: now / 1000 + secondsLeft - RIPPLE_EPOCH,
    condition,
    created,
  });
  txs.set(created, {
    date: LOCKED_AT,
    Memos: [memo('match', { campaign: 'c1', slot, unit: UNIT })],
  });
};

// A gift closes after the sponsor's unit was locked, unless a test says otherwise.
const gift = (n: number, from: string, date = LOCKED_AT + 100) =>
  txs.set(hash(n), {
    Account: from,
    date,
    Destination: box,
    meta: { delivered_amount: UNIT, TransactionResult: 'tesSUCCESS' },
    TransactionType: 'Payment',
    validated: true,
  });

const answer = (method: string, params: LedgerParams): Answer => {
  if (method === 'account_info') {
    return { account_flags: { depositAuth: boxDepositAuth } };
  }

  if (method === 'ledger_entry' && params.escrow) {
    const held = escrows.get(`${params.escrow.owner}:${params.escrow.seq}`);

    if (!held) {
      throw new Error('entryNotFound');
    }

    return {
      node: {
        Account: params.escrow.owner,
        Amount: UNIT,
        CancelAfter: held.cancelAfter,
        Condition: held.condition,
        Destination: box,
        PreviousTxnID: held.created,
      },
    };
  }

  const found = txs.get(params.transaction ?? '');

  if (!found) {
    throw new ClientError({ message: 'txnNotFound', reason: 'rippled_error' });
  }

  return found;
};

beforeEach(async () => {
  vi.useFakeTimers({ now, toFake: ['Date'] });
  clearTables('match_escrow', 'match_release', 'campaign_payee', 'campaign');
  await seedUser('organizer');
  escrows = new Map();
  txs = new Map();
  boxDepositAuth = false;

  // SAFETY: the route calls only `request`, with ledger_entry or tx, and reads the answer's own fields.
  ledger.current = partialFake<
    { request: (method: string, params?: LedgerParams) => Promise<Answer> },
    RpcClient
  >({
    request: async (method, params = {}) => answer(method, params),
  });

  await db.insert(campaign).values([
    {
      account: box,
      condition: 'C',
      fulfillment: 'F',
      id: 'c1',
      kind: 'SONAE',
      ownerId: 'organizer',
      title: 'box',
    },
    {
      account: otherBox,
      condition: 'C',
      fulfillment: 'F',
      id: 'c2',
      kind: 'SONAE',
      ownerId: 'organizer',
      title: 'other',
    },
  ]);
});

afterEach(() => {
  vi.useRealTimers();
});

const ask = (sequence: number, gifts: Array<number>) =>
  app.request('/api/match', {
    body: JSON.stringify({ campaign: 'c1', gifts: gifts.map(hash), owner: sponsor, sequence }),
    headers: { 'content-type': 'application/json' },
    method: 'POST',
  });

const fulfillmentOf = async (res: Response) =>
  v.parse(v.object({ fulfillment: v.string() }), await res.json());

const claimedEscrows = async () => (await db.select().from(matchEscrow)).map((row) => row.escrow);
const releasedEscrows = async () => (await db.select().from(matchRelease)).map((row) => row.escrow);

test('the same donor asking again for the same gifts gets the same fulfillment and no second claim', async () => {
  await open(7);
  gift(1, donor);

  const first = await ask(7, [1]);
  const again = await ask(7, [1]);

  expect(first.status).toBe(200);
  const { fulfillment } = await fulfillmentOf(first);

  // The answer is the preimage of the condition the sponsor locked escrow 7 with, so the ledger will accept it.
  expect(conditionOfFulfillment(fulfillment)).toBe(escrows.get(`${sponsor}:7`)?.condition);
  expect(await fulfillmentOf(again)).toEqual({ fulfillment });
  expect(await claimedEscrows()).toEqual([`${sponsor}:7`]);
  expect(await releasedEscrows()).toEqual([`${sponsor}:7`]);
});

test('a gift already spent on one escrow cannot open another, and the first claim stays', async () => {
  await open(7);
  await open(8);
  gift(1, donor);

  expect((await ask(7, [1])).status).toBe(200);

  const reused = await ask(8, [1]);

  expect(reused.status).toBe(409);
  expect(await errorOf(reused)).toBe('already_matched');
  // All or nothing: the second escrow left no row behind.
  expect(await claimedEscrows()).toEqual([`${sponsor}:7`]);
  expect(await releasedEscrows()).toEqual([`${sponsor}:7`]);
});

// The boundaries (lock time, the 120 s margin) are pinned in match.test.ts; the route must refuse and write nothing.
test.each([
  ['a gift made before the sponsor locked the unit', donor, LOCKED_AT - 1, 86_400, 'before_escrow'],
  ['an escrow with under 120 seconds left', donor, LOCKED_AT + 100, 119, 'expired'],
  ["a gift from the organizer's other box", otherBox, LOCKED_AT + 100, 86_400, 'organizer_gift'],
  ['a gift from a payee the box names in D1', payee, LOCKED_AT + 100, 86_400, 'organizer_gift'],
])('a refused gift writes no claim: %s', async (_label, from, date, secondsLeft, error) => {
  await db.insert(campaignPayee).values({ address: payee, campaignId: 'c1', label: 'shop' });
  await open(7, secondsLeft);
  gift(1, from, date);

  const res = await ask(7, [1]);

  expect(res.status).toBe(422);
  expect(await errorOf(res)).toBe(error);
  expect(await claimedEscrows()).toEqual([]);
  expect(await releasedEscrows()).toEqual([]);
});

test('a database failure that is not a used key is a 503 to retry, never already_matched', async () => {
  await open(7);
  gift(1, donor);

  // The batch dies the way a D1 outage does; no row exists, so reading rows back would wrongly refuse the donor.
  const batch = vi
    .spyOn(db, 'batch')
    .mockRejectedValueOnce(new Error('D1_ERROR: Network connection lost'));

  const failed = await ask(7, [1]);

  expect(failed.status).toBe(503);
  expect(await errorOf(failed)).toBe('unavailable');
  expect(await claimedEscrows()).toEqual([]);

  // Asked again once the database answers, the same gift opens the escrow.
  expect((await ask(7, [1])).status).toBe(200);
  batch.mockRestore();
});

// freeStaleClaim: a claim made 10 minutes and 1 second ago, whose escrow is still on the ledger, was never used.
const claimOldEscrow = async (sequence: number) => {
  await open(sequence);
  const createdAt = new Date(now - 601_000);

  await db
    .insert(matchEscrow)
    .values({ campaign: 'c1', createdAt, escrow: `${sponsor}:${sequence}` });
  await db
    .insert(matchRelease)
    .values({ createdAt, escrow: `${sponsor}:${sequence}`, gift: hash(1) });
};

test('a claim older than 10 minutes whose escrow is still on the ledger is freed for the next asker of that escrow', async () => {
  await claimOldEscrow(7);
  gift(2, donor);

  expect((await ask(7, [2])).status).toBe(200);
  expect(await claimedEscrows()).toEqual([`${sponsor}:7`]);
});

// The first holder kept an answer that still finishes escrow 7, so a gift they spent stays spent: it must not
// open a second escrow while the first can still be finished.
test('a stale claim frees its escrow but never its gift for another escrow', async () => {
  await claimOldEscrow(7);
  gift(2, donor);
  await open(8);
  gift(1, donor);

  expect((await ask(7, [2])).status).toBe(200);
  expect((await ask(8, [1])).status).toBe(409);
  expect(await claimedEscrows()).toEqual([`${sponsor}:7`]);
});

// The route reads escrow 7 once to answer the ask, then again to see whether the stale claim's escrow is still on
// the ledger. Failing only that second read is how a test makes the ledger unable to show the stale escrow.
// Why not fail by what is read: both reads send the same ledger_entry params for escrow 7, so only their order
// tells them apart.
const failStaleCheck = () => {
  let entryReads = 0;

  ledger.current = partialFake<
    { request: (method: string, params?: LedgerParams) => Promise<Answer> },
    RpcClient
  >({
    request: async (method, params = {}) => {
      if (method === 'ledger_entry') {
        entryReads += 1;

        if (entryReads > 1) {
          throw new Error('entryNotFound');
        }
      }

      return answer(method, params);
    },
  });
};

test('a claim is not freed when the ledger cannot show its escrow (finished, or the node failed)', async () => {
  await claimOldEscrow(7);
  gift(2, donor);
  // entryNotFound for escrow 7 stands for both: a finished escrow and an unreachable node prove nothing.
  failStaleCheck();

  expect((await ask(7, [2])).status).toBe(409);
  expect(await claimedEscrows()).toEqual([`${sponsor}:7`]);
  expect(await releasedEscrows()).toEqual([`${sponsor}:7`]);
});

test('a claim younger than 10 minutes is never freed, even though its escrow is on the ledger', async () => {
  await open(7);
  gift(1, donor);
  gift(2, donor);
  expect((await ask(7, [1])).status).toBe(200);

  vi.setSystemTime(now + 9 * 60_000);

  expect((await ask(7, [2])).status).toBe(409);
  expect(await claimedEscrows()).toEqual([`${sponsor}:7`]);
});

test('ledger_entry and tx outages return 503 unavailable instead of 422 not_a_match_escrow', async () => {
  await open(7);
  gift(1, donor);

  // Missing escrow is still a definite 422.
  const missing = await ask(99, [1]);
  expect(missing.status).toBe(422);
  expect(await errorOf(missing)).toBe('not_a_match_escrow');

  // Network failure on ledger_entry is 503 unavailable.
  ledger.current = partialFake<
    { request: (method: string, params?: LedgerParams) => Promise<Answer> },
    RpcClient
  >({
    request: async () => {
      throw new ClientError({ message: 'timeout', reason: 'timeout' });
    },
  });
  const entryDown = await ask(7, [1]);
  expect(entryDown.status).toBe(503);
  expect(await errorOf(entryDown)).toBe('unavailable');

  // Network failure on tx lookup for escrow creation is 503 unavailable.
  ledger.current = partialFake<
    { request: (method: string, params?: LedgerParams) => Promise<Answer> },
    RpcClient
  >({
    request: async (method, params = {}) => {
      if (method === 'tx') {
        throw new ClientError({ message: 'http 502', reason: 'http' });
      }

      return answer(method, params);
    },
  });
  const txDown = await ask(7, [1]);
  expect(txDown.status).toBe(503);
  expect(await errorOf(txDown)).toBe('unavailable');
});

const openMatch = () =>
  app.request(`/api/match?campaign=c1&count=2&sponsor=${sponsor}`, { method: 'GET' });

test('opening a match on a box that requires deposit authorization is refused before any slot is handed out', async () => {
  boxDepositAuth = true;

  const res = await openMatch();

  expect(res.status).toBe(409);
  expect(await res.json()).toEqual({ error: 'deposit_auth' });
});

test('a box without deposit authorization gets its fresh slots', async () => {
  const res = await openMatch();

  expect(res.status).toBe(200);
  expect(v.parse(v.object({ slots: v.array(v.unknown()) }), await res.json()).slots).toHaveLength(
    2,
  );
});

test('after a stale claim is freed, the second donor can still retry the same gifts idempotently', async () => {
  await open(7);
  gift(1, donor);
  gift(2, donor);

  expect((await ask(7, [1])).status).toBe(200);

  // Past the 10-minute stale window, donor 2 takes over with gift 2 while gift 1 remains in match_release.
  vi.setSystemTime(now + 11 * 60_000);
  const second = await ask(7, [2]);
  expect(second.status).toBe(200);
  const { fulfillment } = await fulfillmentOf(second);

  // Donor 2 retrying the same gift after a dropped response gets the same fulfillment instead of 409.
  const retry = await ask(7, [2]);
  expect(retry.status).toBe(200);
  expect(await fulfillmentOf(retry)).toEqual({ fulfillment });

  // Donor 1 retrying the abandoned gift 1 is still refused.
  expect((await ask(7, [1])).status).toBe(409);
});
