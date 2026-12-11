import { expect, test } from 'vite-plus/test';
import { decode, type TxJson } from 'xrp-dev/codec';
import { fakeLedger, testWallet } from '../../test/fakes.ts';
import { clientKey, dripDecision, grantTestXrp } from '../faucet.ts';

const fresh = {
  alreadyGranted: false,
  destinationBalance: null,
  dripsFromIpToday: 0,
  dripsToday: 0,
};

test('an address gets test XRP once', () => {
  expect(dripDecision(fresh)).toEqual({ ok: true });
  expect(dripDecision({ ...fresh, alreadyGranted: true })).toEqual({
    ok: false,
    reason: 'already_granted',
  });
});

// The public faucet refills one shared account, so a runaway script must not empty it for everyone else.
test('grants stop for the day once the daily cap is reached', () => {
  expect(dripDecision({ ...fresh, dripsToday: 199 })).toEqual({ ok: true });
  expect(dripDecision({ ...fresh, dripsToday: 200 })).toEqual({
    ok: false,
    reason: 'daily_cap',
  });
});

test('an account already holding 10 XRP or more does not need test XRP', () => {
  expect(dripDecision({ ...fresh, destinationBalance: 9_999_999n })).toEqual({ ok: true });
  expect(dripDecision({ ...fresh, destinationBalance: 10_000_000n })).toEqual({
    ok: false,
    reason: 'already_funded',
  });
});

const distributor = testWallet(9);
const newcomer = testWallet(10).address;

const ledger = (balance: bigint) => {
  const submitted: Array<TxJson> = [];

  const { client } = fakeLedger({
    account_info: () => ({
      account_data: { Balance: String(balance), OwnerCount: 0, Sequence: 5 },
    }),
    fee: () => ({ drops: { base_fee: '10', open_ledger_fee: '10' }, ledger_current_index: 100 }),
    simulate: () => ({ applied: false, engine_result: 'tesSUCCESS' }),
    ledger: () => ({ ledger_index: 100 }),
    submit: ({ tx_blob }) => {
      submitted.push(decode(String(tx_blob)));

      return { engine_result: 'tesSUCCESS', engine_result_message: '' };
    },
    tx: () => ({ meta: { TransactionResult: 'tesSUCCESS' }, validated: true }),
  });

  return { client, submitted };
};

const signer = {
  address: distributor.address,
  sign: async (txs: ReadonlyArray<TxJson>) => txs.map((tx) => distributor.sign(tx).tx_blob),
};

test('the distribution account pays the drip from its own balance down to 50 XRP spendable', async () => {
  const { client, submitted } = ledger(51_000_000n);
  let refills = 0;

  const result = await grantTestXrp(client, {
    destination: newcomer,
    distributor: signer,
    refill: async () => {
      refills++;
    },
  });

  expect(result).toMatchObject({ status: 'sent' });
  expect(refills).toBe(0);
  expect(submitted).toMatchObject([
    {
      Account: distributor.address,
      Amount: '25000000',
      Destination: newcomer,
      TransactionType: 'Payment',
    },
  ]);
});

// Below 50 XRP spendable (balance minus the 1 XRP base reserve) it refills and pays once the refill settles.
test('a short distribution account refills and pays right away once funded', async () => {
  let balance = 0n;
  const submitted: Array<TxJson> = [];
  const { client } = fakeLedger({
    account_info: () => ({
      account_data: { Balance: String(balance), OwnerCount: 0, Sequence: 5 },
    }),
    fee: () => ({ drops: { base_fee: '10', open_ledger_fee: '10' }, ledger_current_index: 100 }),
    ledger: () => ({ ledger_index: 100 }),
    simulate: () => ({ applied: false, engine_result: 'tesSUCCESS' }),
    submit: ({ tx_blob }) => {
      submitted.push(decode(String(tx_blob)));

      return { engine_result: 'tesSUCCESS', engine_result_message: '' };
    },
    tx: () => ({ meta: { TransactionResult: 'tesSUCCESS' }, validated: true }),
  });
  let refills = 0;

  const result = await grantTestXrp(client, {
    destination: newcomer,
    distributor: signer,
    refill: async () => {
      refills++;
      balance = 100_000_000n;
    },
    refillPollMs: 0,
    refillWaitAttempts: 2,
  });

  expect(result).toMatchObject({ status: 'sent' });
  expect(refills).toBe(1);
  expect(submitted).toHaveLength(1);
});

test('a short distribution account returns refilling when the refill has not settled in time', async () => {
  const { client, submitted } = ledger(50_999_999n);
  let refills = 0;

  const result = await grantTestXrp(client, {
    destination: newcomer,
    distributor: signer,
    refill: async () => {
      refills++;
    },
    refillPollMs: 0,
    refillWaitAttempts: 1,
  });

  expect(result).toEqual({ status: 'refilling' });
  expect(refills).toBe(1);
  expect(submitted).toEqual([]);
});

// One phone can make any number of fresh addresses; the network it comes from is the thing to count.
test('one network stops after a few drips a day', () => {
  expect(dripDecision({ ...fresh, dripsFromIpToday: 19 })).toEqual({ ok: true });
  expect(dripDecision({ ...fresh, dripsFromIpToday: 20 })).toEqual({
    ok: false,
    reason: 'ip_cap',
  });
});

const key = (ip: string) => clientKey('secret', ip);

// The limiter keys an IPv6 client by its /64 (a household or carrier hands out the whole prefix), so the per-IP drip
// cap has to count the same way: keyed by the exact address, one /64 could take every daily drip.
test('addresses in one IPv6 /64 share a faucet client key; another /64 and IPv4 do not', () => {
  expect(key('2001:db8:1:2::1')).toBe(key('2001:db8:1:2:aaaa:bbbb:cccc:dddd'));
  expect(key('2001:db8:1:2::1')).not.toBe(key('2001:db8:1:3::1'));
  expect(key('203.0.113.7')).not.toBe(key('203.0.113.8'));
  expect(key('203.0.113.7')).not.toBe(clientKey('other secret', '203.0.113.7'));
  expect(clientKey('secret', undefined)).toBeNull();
});
