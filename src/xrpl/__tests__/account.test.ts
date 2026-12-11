import * as v from 'valibot';
import { expect, test } from 'vite-plus/test';
import type { RpcClient } from 'xrp-dev/client';
import { fakeLedger } from '../../test/fakes.ts';
import { readAccount, readObjects, spendable } from '../account.ts';

const ACCOUNT = 'rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh';

// `fakeLedger` types its params without the paging fields, so the test reads them with a schema.
const paging = v.object({
  ledger_index: v.optional(v.union([v.number(), v.string()])),
  marker: v.optional(v.unknown()),
});

test('the next page carries the marker and the ledger the first reply came from', async () => {
  const requests: Array<v.InferOutput<typeof paging>> = [];

  const { client } = fakeLedger({
    account_objects: (params) => {
      const request = v.parse(paging, params);

      requests.push(request);

      return request.marker === undefined
        ? { account_objects: [{ index: 'A' }], ledger_index: 77, marker: 'next' }
        : { account_objects: [{ index: 'B' }], ledger_index: 77 };
    },
  });

  await expect(readObjects(client, ACCOUNT, 'Escrow')).resolves.toEqual([
    { index: 'A' },
    { index: 'B' },
  ]);

  expect(requests[0]).toMatchObject({ ledger_index: 'validated' });
  expect(requests[1]).toMatchObject({ ledger_index: 77, marker: 'next' });
});

test('an account the ledger has never seen holds nothing', async () => {
  const { client } = fakeLedger({
    account_objects: () => {
      throw new Error('actNotFound');
    },
  });

  await expect(readObjects(client, ACCOUNT, 'Escrow')).resolves.toEqual([]);
});

test('any other RPC error is rethrown, not read as an empty account', async () => {
  const { client } = fakeLedger({
    account_objects: () => {
      throw new Error('tooBusy');
    },
  });

  await expect(readObjects(client, ACCOUNT, 'Escrow')).rejects.toThrow('tooBusy');
});

test('a marker left after the page cap throws instead of returning a partial list', async () => {
  const { calls, client } = fakeLedger({
    account_objects: () => ({
      account_objects: [{ index: 'A' }],
      ledger_index: 77,
      marker: 'more',
    }),
  });

  await expect(readObjects(client, ACCOUNT, 'Escrow')).rejects.toThrow('refusing a partial read');
  expect(calls).toHaveLength(10);
});

test('spendable balance subtracts the reserves the ledger holds now, not the app’s figures', async () => {
  const client: RpcClient = {
    async request<T>(method: string): Promise<T> {
      // SAFETY: each answer is the reply shape readAccount reads for that method.
      return (
        method === 'account_info'
          ? { account_data: { Balance: '15000000', OwnerCount: 1 }, ledger_index: 9 }
          : { node: { ReserveBaseDrops: '10000000', ReserveIncrementDrops: '2000000' } }
      ) as T;
    },
  };

  expect(spendable(await readAccount(client, ACCOUNT))).toBe(3_000_000n);
});
