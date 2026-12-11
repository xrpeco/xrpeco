import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';
import { ClientError, type RpcClient } from 'xrp-dev/client';
import { fakeLedger, freshStorage, testWallet } from '../../test/fakes.ts';
import {
  addToOutbox,
  buildOfflineChannelClaim,
  buildOfflinePayment,
  cachedTickets,
  flushOutbox,
  markTicketSpent,
  queueSigned,
  saveTickets,
  offlineAssetBudget,
  offlineBudget,
  OFFLINE_FEE_CONGESTED,
  type OutboxEntry,
  readOutbox,
  readTickets,
  readTicketsAfter,
  removeFromOutbox,
  rememberSpendable,
} from '../offline.ts';

const payer = testWallet(1);
const payee = testWallet(2);

const paymentFrom = (
  sender: typeof payer,
  receiver: typeof payer,
  ticket: number,
  drops: bigint,
  status: 'queued' | 'sent' = 'queued',
): OutboxEntry => {
  const { hash, tx_blob } = sender.sign(
    buildOfflinePayment({ account: sender.address, destination: receiver.address, drops, ticket }),
  );

  return { blob: tx_blob, drops: String(drops), from: sender.address, hash, receivedAt: 0, status };
};

const received = (ticket: number, status: 'queued' | 'sent' = 'queued'): OutboxEntry =>
  paymentFrom(payer, payee, ticket, 1n, status);

const mine = (ticket: number, drops: string): OutboxEntry =>
  paymentFrom(payee, payer, ticket, BigInt(drops));

const validated = (result: string) => () => ({
  meta: { TransactionResult: result },
  validated: true,
});

const notFound = () => {
  throw new ClientError({ message: 'tx: Transaction not found.', reason: 'rippled_error' });
};

// A refused blob (tefNO_TICKET) is looked up by xrp-dev's submitAndWait until 5 more ledgers validate, so the fake
// ledger advances on every look, and the clock runs fast so its one-second waits take no real time.
const advancing = () => {
  let index = 100;

  return () => ({ ledger_index: index++ });
};

const flushed = async (client: RpcClient) => {
  const done = flushOutbox(client);

  await vi.runAllTimersAsync();
  await done;
};

beforeEach(() => {
  freshStorage();
});

afterEach(() => {
  vi.useRealTimers();
});

test('a queued payment the ledger validates becomes settled', async () => {
  addToOutbox(received(7));

  const { client } = fakeLedger({
    ledger: () => ({ ledger_index: 100 }),
    submit: () => ({ engine_result: 'tesSUCCESS', engine_result_message: '' }),
    tx: validated('tesSUCCESS'),
  });

  await flushOutbox(client);

  expect(readOutbox()).toMatchObject([{ status: 'settled' }]);
});

test('a relayed Ticket-signed channel claim is submitted and settles', async () => {
  const { hash, tx_blob } = payee.sign(
    buildOfflineChannelClaim({
      account: payee.address,
      amountDrops: 3_000_000n,
      channelId: 'AB'.repeat(32),
      publicKey: `ED${'CD'.repeat(32)}`,
      signature: 'EF'.repeat(64),
      ticket: 4,
    }),
  );

  addToOutbox({
    blob: tx_blob,
    drops: '0',
    from: payee.address,
    hash,
    receivedAt: 0,
    status: 'queued',
    ticket: 4,
  });

  const submitted: Array<unknown> = [];

  const { client } = fakeLedger({
    ledger: () => ({ ledger_index: 100 }),
    submit: (params) => {
      submitted.push(params.tx_blob);

      return { engine_result: 'tesSUCCESS', engine_result_message: '' };
    },
    tx: validated('tesSUCCESS'),
  });

  await flushOutbox(client);

  expect(submitted).toEqual([tx_blob]);
  expect(readOutbox()).toMatchObject([{ hash, status: 'settled' }]);
});

test('a payment the node refuses is bounced with its engine code', async () => {
  addToOutbox(received(7));

  const { client } = fakeLedger({
    submit: () => ({ engine_result: 'temBAD_AMOUNT', engine_result_message: 'bad amount' }),
    tx: notFound,
  });

  await flushOutbox(client);

  expect(readOutbox()).toMatchObject([{ result: 'temBAD_AMOUNT', status: 'bounced' }]);
});

// The payer submits the same blob when they have signal, so the receiver's copy finds the Ticket used.
test('a payment the payer already submitted settles instead of bouncing', async () => {
  addToOutbox(received(7));

  const { client } = fakeLedger({
    ledger: advancing(),
    submit: () => ({ engine_result: 'tefNO_TICKET', engine_result_message: 'ticket used' }),
    tx: validated('tesSUCCESS'),
  });

  await flushOutbox(client);

  expect(readOutbox()).toMatchObject([{ status: 'settled' }]);
});

// The payer's submit can sit in a closed ledger that is not validated yet when the receiver's copy finds the Ticket used.
test('a payment the payer submitted moments ago stays sent until it is validated', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  addToOutbox(received(7));

  const { client } = fakeLedger({
    ledger: advancing(),
    submit: () => ({ engine_result: 'tefNO_TICKET', engine_result_message: 'ticket used' }),
    tx: () => ({ validated: false }),
  });

  await flushed(client);

  expect(readOutbox()).toMatchObject([{ status: 'sent' }]);
});

// Both devices regain signal at once; the other's copy is not indexed on this node yet.
test('a refused Ticket whose twin is not found yet waits, and is bounced only after two minutes', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  addToOutbox(received(7));

  const { client } = fakeLedger({
    ledger: advancing(),
    submit: () => ({ engine_result: 'tefNO_TICKET', engine_result_message: 'ticket used' }),
    tx: notFound,
  });

  await flushed(client);
  expect(readOutbox()).toMatchObject([{ status: 'sent' }]);

  vi.advanceTimersByTime(60_000);
  await flushed(client);
  expect(readOutbox()).toMatchObject([{ status: 'sent' }]);

  vi.advanceTimersByTime(61_000);
  await flushed(client);
  expect(readOutbox()).toMatchObject([{ result: 'tefNO_TICKET', status: 'bounced' }]);

  vi.useRealTimers();
});

const rateLimited = () => {
  throw new Error('tx: slowDown');
};

// A node that is rate-limiting or unreachable says nothing about the ledger: the payment may well have settled.
test('a failed lookup never turns a payment into bounced, however long it lasts, and it settles once the node answers', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  addToOutbox(received(7));

  let lookup: () => ReturnType<ReturnType<typeof validated>> = rateLimited;

  const { client } = fakeLedger({
    ledger: advancing(),
    submit: () => ({ engine_result: 'tefNO_TICKET', engine_result_message: 'ticket used' }),
    tx: () => lookup(),
  });

  await flushOutbox(client);
  vi.advanceTimersByTime(10 * 60_000);
  await flushOutbox(client);
  expect(readOutbox()).toMatchObject([{ status: 'queued' }]);

  lookup = validated('tesSUCCESS');
  await flushOutbox(client);
  expect(readOutbox()).toMatchObject([{ status: 'settled' }]);
});

test('a sent payment whose lookup fails stays sent instead of being judged', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  addToOutbox(received(7, 'sent'));

  const { calls, client } = fakeLedger({
    tx: () => {
      throw new Error('request failed');
    },
  });

  await flushOutbox(client);
  vi.advanceTimersByTime(10 * 60_000);
  await flushOutbox(client);

  expect(readOutbox()).toMatchObject([{ status: 'sent' }]);
  expect(calls).not.toContain('submit');
});

test('a sent payment is resolved by lookup without resubmitting', async () => {
  addToOutbox(received(7, 'sent'));
  const { calls, client } = fakeLedger({ tx: validated('tecUNFUNDED_PAYMENT') });

  await flushOutbox(client);

  expect(readOutbox()).toMatchObject([{ result: 'tecUNFUNDED_PAYMENT', status: 'bounced' }]);
  expect(calls).toEqual(['tx']);
});

// Two tabs (or the queue event and an `online` event) flush at once: the lock runs them one after the other.
test('overlapping flushes submit each payment once', async () => {
  addToOutbox(received(7));

  const { calls, client } = fakeLedger({
    ledger: () => ({ ledger_index: 100 }),
    submit: () => ({ engine_result: 'tesSUCCESS', engine_result_message: '' }),
    tx: validated('tesSUCCESS'),
  });

  await Promise.all([flushOutbox(client), flushOutbox(client)]);

  expect(readOutbox()).toMatchObject([{ status: 'settled' }]);
  expect(calls.filter((call) => call === 'submit')).toHaveLength(1);
});

test('without a connection every payment stays queued and the flush stops at the first', async () => {
  addToOutbox(received(7));
  addToOutbox(received(8));

  const { calls, client } = fakeLedger({
    submit: () => {
      throw new TypeError('fetch failed');
    },
  });

  await flushOutbox(client);

  expect(readOutbox().map((entry) => entry.status)).toEqual(['queued', 'queued']);
  expect(calls).toEqual(['submit']);
});

test('the offline budget subtracts my payments the remembered balance misses, and their fees, once each', () => {
  rememberSpendable(10_000_000n, 1000);

  addToOutbox(mine(1, '2000000'));
  addToOutbox(mine(1, '2000000'));
  addToOutbox({ ...mine(2, '3000000'), settledAt: 999, status: 'settled' });
  // Settled after the balance was read: the balance still holds it.
  addToOutbox({ ...mine(4, '1000000'), settledAt: 1000, status: 'settled' });
  addToOutbox(paymentFrom(payer, payee, 3, 5_000_000n));

  // 10 XRP − 2 XRP pending − 1 XRP settled after the read − 2 × 100-drop Ticket fees.
  expect(offlineBudget(payee.address)).toBe(6_999_800n);
});

// The congestion preset burns more of the balance per payment; the budget counts the Fee signed into each blob.
test('the offline budget counts the congestion fee a payment was signed with', () => {
  rememberSpendable(10_000_000n, 1000);

  const { hash, tx_blob } = payee.sign(
    buildOfflinePayment({
      account: payee.address,
      destination: payer.address,
      drops: 2_000_000n,
      fee: OFFLINE_FEE_CONGESTED,
      ticket: 1,
    }),
  );

  addToOutbox({
    blob: tx_blob,
    drops: '2000000',
    from: payee.address,
    hash,
    receivedAt: 0,
    status: 'queued',
  });

  expect(offlineBudget(payee.address)).toBe(7_999_000n);
});

test('a payment settled online lowers the budget until the balance is read again', async () => {
  vi.useFakeTimers({ now: 1_000_000, toFake: ['Date'] });
  rememberSpendable(10_000_000n, 0);
  addToOutbox(mine(7, '2000000'));

  const { client } = fakeLedger({
    ledger: () => ({ ledger_index: 100 }),
    submit: () => ({ engine_result: 'tesSUCCESS', engine_result_message: '' }),
    tx: validated('tesSUCCESS'),
  });

  await flushOutbox(client);

  expect(readOutbox()).toMatchObject([{ status: 'settled' }]);
  expect(offlineBudget(payee.address)).toBe(7_999_900n);
  rememberSpendable(7_999_900n, 1_000_001);
  expect(offlineBudget(payee.address)).toBe(7_999_900n);
});

test('a node transiently refusing (tel) keeps the payment queued', async () => {
  addToOutbox(received(7));

  const { client } = fakeLedger({
    submit: () => ({ engine_result: 'telINSUF_FEE_P', engine_result_message: 'Fee insufficient.' }),
  });

  await flushOutbox(client);

  expect(readOutbox()).toMatchObject([{ status: 'queued' }]);
});

test('a tel refusal on one entry does not block later entries from settling', async () => {
  addToOutbox(received(7));
  addToOutbox(received(8));

  let calls = 0;

  const { client } = fakeLedger({
    ledger: () => ({ ledger_index: 100 }),
    submit: () => {
      calls++;

      return calls === 1
        ? { engine_result: 'telINSUF_FEE_P', engine_result_message: 'Fee insufficient.' }
        : { engine_result: 'tesSUCCESS', engine_result_message: '' };
    },
    tx: validated('tesSUCCESS'),
  });

  await flushOutbox(client);

  expect(readOutbox().map((entry) => entry.status)).toEqual(['queued', 'settled']);
});

// A ledger node that lists exactly these tickets for any account.
const listing = (tickets: Array<number>) =>
  fakeLedger({
    account_objects: () => ({
      account_objects: tickets.map((TicketSequence) => ({ TicketSequence })),
    }),
  }).client;

test('a ticket spent offline is never offered again, even after a ledger refresh', async () => {
  markTicketSpent(payer.address, 3);
  markTicketSpent(payer.address, 7);
  markTicketSpent(payer.address, 12);
  markTicketSpent(payee.address, 5);

  const { client } = fakeLedger({
    account_objects: () => ({
      account_objects: [{ TicketSequence: 9 }, { TicketSequence: 7 }, { TicketSequence: 8 }],
    }),
  });

  expect(await readTickets(client, payer.address)).toEqual([8, 9]);
  expect(cachedTickets()).toEqual([8, 9]);

  // 3 is gone from the ledger, so it is consumed; 12 may be from a TicketCreate this node has not seen.
  expect(await readTickets(listing([3, 7, 12, 13]), payer.address)).toEqual([3, 13]);
  expect(await readTickets(listing([5, 6]), payee.address)).toEqual([6]);
  // A node that lists no Tickets at all proves nothing consumed: 7 and 12 stay spent.
  expect(await readTickets(listing([]), payer.address)).toEqual([]);
  expect(await readTickets(listing([7, 12, 13]), payer.address)).toEqual([13]);
});

test('after a TicketCreate the count comes from the ledger that validated it, not a node a ledger behind', async () => {
  const { client } = fakeLedger({
    account_objects: ({ ledger_index }) => ({
      account_objects: ledger_index === 900 ? [{ TicketSequence: 41 }, { TicketSequence: 42 }] : [],
    }),
  });

  expect(await readTicketsAfter(client, payer.address, { tx: { ledger_index: 900 } })).toEqual([
    41, 42,
  ]);
  expect(cachedTickets()).toEqual([41, 42]);
});

const DAY = 86_400_000;
const PRUNE_NOW = 100 * DAY;
const MONTH_AGO = PRUNE_NOW - 31 * DAY;

// No signal: the flush prunes first, then stops at any queued payment.
const offline = () =>
  fakeLedger({
    submit: () => {
      throw new TypeError('fetch failed');
    },
  }).client;

test('settled and bounced entries older than 30 days are dropped, pending ones never', async () => {
  vi.useFakeTimers({ now: PRUNE_NOW, toFake: ['Date'] });
  rememberSpendable(10_000_000n, PRUNE_NOW);
  addToOutbox({ ...received(1), receivedAt: MONTH_AGO });
  addToOutbox({ ...received(2, 'sent'), receivedAt: MONTH_AGO });
  addToOutbox({ ...received(3), receivedAt: MONTH_AGO, settledAt: MONTH_AGO, status: 'settled' });
  addToOutbox({
    ...received(4),
    receivedAt: MONTH_AGO,
    settledAt: PRUNE_NOW - DAY,
    status: 'settled',
  });
  addToOutbox({
    ...received(5),
    receivedAt: MONTH_AGO,
    result: 'tecUNFUNDED_PAYMENT',
    status: 'bounced',
  });
  addToOutbox({
    ...received(6),
    receivedAt: PRUNE_NOW - DAY,
    result: 'tecUNFUNDED_PAYMENT',
    status: 'bounced',
  });

  await flushOutbox(offline());

  expect(readOutbox().map((entry) => entry.status)).toEqual([
    'queued',
    'sent',
    'settled',
    'bounced',
  ]);
});

test('an old settled payment is kept while the remembered balance predates it, since it still lowers the offline budget', async () => {
  vi.useFakeTimers({ now: PRUNE_NOW, toFake: ['Date'] });
  rememberSpendable(10_000_000n, MONTH_AGO - 1);
  addToOutbox({ ...received(3), receivedAt: MONTH_AGO, settledAt: MONTH_AGO, status: 'settled' });

  await flushOutbox(offline());

  expect(readOutbox().map((entry) => entry.status)).toEqual(['settled']);
});

test('removing an entry forgets only that one and leaves the rest queued', async () => {
  const first = received(1);
  const second = received(2);

  addToOutbox(first);
  addToOutbox(second);

  await removeFromOutbox(first.hash);

  expect(readOutbox().map(({ hash }) => hash)).toEqual([second.hash]);
});

// What the pay page does for one signature: take the first cached Ticket, queue the payment that uses it.
const sign = () => {
  const ticket = cachedTickets()[0]!;
  queueSigned({ ...received(ticket), ticket });

  return ticket;
};

test('signing twice in a row uses two different Tickets', () => {
  saveTickets([4, 5, 6]);

  expect([sign(), sign()]).toEqual([4, 5]);
  expect(cachedTickets()).toEqual([6]);
});

// An entry that fails the schema (damage, or a schema change between versions) must not make the outbox read as empty:
// the next write would replace every signed payment with one.
test('an unreadable entry costs only itself: the other payments survive a write, and its text is kept aside', () => {
  const first = received(7);
  const raw = JSON.stringify([first, { status: 'queued', unexpected: true }]);

  localStorage.setItem('eco:outbox', raw);

  const second = received(8);

  addToOutbox(second);

  expect(readOutbox().map((entry) => entry.hash)).toEqual([first.hash, second.hash]);
  expect(localStorage.getItem('eco:outbox:bad')).toBe(raw);
});

test('the RLUSD budget is the held balance minus my unsettled RLUSD payments only', () => {
  const rlusd = (value: string, from = payer.address): OutboxEntry => ({
    ...received(1),
    asset: { kind: 'rlusd', value },
    from,
  });

  const entries: Array<OutboxEntry> = [
    rlusd('3.5'),
    rlusd('1', payee.address),
    { ...received(2), asset: { issuanceId: 'AB', kind: 'mpt', value: '2' } },
    { ...received(3), asset: { kind: 'rlusd', value: '9' }, status: 'settled' as const },
  ];

  expect(offlineAssetBudget(entries, payer.address, { kind: 'rlusd' }, 5_000_000n)).toBe(
    1_500_000n,
  );
});

const mptPayment = (issuanceId: string, value: string): OutboxEntry => ({
  ...received(1),
  asset: { issuanceId, kind: 'mpt', value },
});

test('an MPT budget counts only payments of the same issuance, and can go negative', () => {
  const entries = [mptPayment('AB', '4'), mptPayment('CD', '5'), mptPayment('AB', '3')];

  expect(offlineAssetBudget(entries, payer.address, { issuanceId: 'AB', kind: 'mpt' }, 10n)).toBe(
    3n,
  );
  expect(offlineAssetBudget(entries, payer.address, { issuanceId: 'AB', kind: 'mpt' }, 5n)).toBe(
    -2n,
  );
});

// /wallet rereads after every send; an older read answering last must not put the older balance back.
test('the remembered balance keeps the read that started last, whatever order they answer in', () => {
  rememberSpendable(7_000_000n, 2000);
  rememberSpendable(9_000_000n, 1000);

  expect(JSON.parse(localStorage.getItem('eco:spendable') ?? 'null')).toEqual({
    at: 2000,
    drops: '7000000',
  });
});
