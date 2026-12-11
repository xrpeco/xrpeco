import { expect, test } from 'vite-plus/test';
import { ClientError } from 'xrp-dev/client';
import { fakeLedger } from '../../test/fakes.ts';
import { failoverClient } from '../failover.ts';

const down = (reason: ClientError['reason'], message = 'down') =>
  fakeLedger({
    account_info: () => {
      throw new ClientError({ message, reason });
    },
  }).client;

const up = fakeLedger({ account_info: () => ({ account_data: { Sequence: 1 } }) }).client;

test('a node that cannot answer hands the request to the next one', async () => {
  const client = failoverClient([down('timeout'), down('http'), up]);

  expect(await client.request('account_info', { account: 'r' })).toEqual({
    account_data: { Sequence: 1 },
  });
});

test('an answer from rippled is the result, so the next node is not asked', async () => {
  const client = failoverClient([down('rippled_error', 'account_info: Account not found.'), up]);

  await expect(client.request('account_info')).rejects.toThrow('Account not found.');
});

test('when every node is down the last outage is reported', async () => {
  const client = failoverClient([down('http'), down('timeout', 'slow')]);

  await expect(client.request('account_info')).rejects.toThrow('slow');
});

// A node that sheds load answers with a rippled error, but it says nothing about the request itself.
test('a busy node hands the request to the next one', async () => {
  const client = failoverClient([
    down('rippled_error', 'account_tx: You are placing too much load on the server.'),
    up,
  ]);

  expect(await client.request('account_info')).toEqual({ account_data: { Sequence: 1 } });
});

// Asked for the ledger a transaction just validated in, a node one ledger behind has not got it yet.
test('a node without the asked ledger hands the request to the next one', async () => {
  const client = failoverClient([down('rippled_error', 'account_info: ledgerNotFound'), up]);

  expect(await client.request('account_info', { ledger_index: 900 })).toEqual({
    account_data: { Sequence: 1 },
  });
});

// mpt_holders exists only on Clio: a plain rippled (mainnet's xrplcluster, testnet's s.altnet) does not know it.
test.each(['mpt_holders: Unknown method.', 'mpt_holders: unknownCmd'])(
  'a node that lacks the method (%s) hands the request to the next one',
  async (message) => {
    const client = failoverClient([down('rippled_error', message), up]);

    expect(await client.request('account_info')).toEqual({ account_data: { Sequence: 1 } });
  },
);
