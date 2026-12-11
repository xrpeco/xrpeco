import { expect, test, vi } from 'vite-plus/test';
import { ClientError } from 'xrp-dev/client';
import { fakeLedger } from '../../test/fakes.ts';
import { simulateTransaction } from '../simulate.ts';

const TEST_ACCOUNT = 'rUmPFmwBDoQJpfA3vRPbwCikGzDFEdYgBq';
const TEST_DEST = 'rsneKBVPGMaL9rsT32h5Z3XS8mUzgMQSuu';

test('uses native XRPL simulate RPC when node supports it', async () => {
  const { client } = fakeLedger({
    simulate: () => ({
      engine_result: 'tesSUCCESS',
      engine_result_message: 'The transaction was applied.',
      tx_json: { Fee: '15' },
    }),
  });

  const result = await simulateTransaction(client, {
    Account: TEST_ACCOUNT,
    Amount: '1000000',
    Destination: TEST_DEST,
    TransactionType: 'Payment',
  });

  // xrpl.org simulate: nothing is applied or validated by a dry run, whatever the engine code says.
  expect(result).toMatchObject({ applied: false, validated: false, wouldSucceed: true });
  expect(result.engineResult).toBe('tesSUCCESS');
  expect(result.mode).toBe('xrpl-simulate-rpc');
  expect(result.feeDrops).toBe('15');
});

test('a node without simulate gets the codec + account_info preflight, which claims no ledger result', async () => {
  const { client } = fakeLedger({
    account_info: () => ({
      account_data: {
        Balance: '25000000',
        Sequence: 42,
      },
    }),
    simulate: () => {
      throw new ClientError({ message: 'unknownCmd: Unknown method.', reason: 'rippled_error' });
    },
  });

  const result = await simulateTransaction(client, {
    Account: TEST_ACCOUNT,
    Amount: '1000000',
    Destination: TEST_DEST,
    TransactionType: 'Payment',
  });

  expect(result).toMatchObject({
    applied: false,
    engineResult: 'unchecked',
    mode: 'preflight-fallback',
    validated: false,
  });
});

test('detects unactivated account during preflight fallback', async () => {
  const { client } = fakeLedger({
    account_info: () => {
      throw new ClientError({
        message: 'actNotFound: Account not found.',
        reason: 'rippled_error',
      });
    },
    simulate: () => {
      throw new ClientError({ message: 'unknownCmd: Unknown method.', reason: 'rippled_error' });
    },
  });

  const result = await simulateTransaction(client, {
    Account: TEST_ACCOUNT,
    Amount: '1000000',
    Destination: TEST_DEST,
    TransactionType: 'Payment',
  });

  expect(result.applied).toBe(false);
  expect(result.engineResult).toBe('terNO_ACCOUNT');
});

const payment = {
  Account: TEST_ACCOUNT,
  Amount: '1000000',
  Destination: TEST_DEST,
  TransactionType: 'Payment',
};

const unknownMethod = () => {
  throw new ClientError({ message: 'unknownCmd: Unknown method.', reason: 'rippled_error' });
};

test('a node too busy to read the account is not reported as a pass', async () => {
  const { client } = fakeLedger({
    account_info: () => {
      throw new ClientError({
        message: 'slowDown: You are placing too much load on the server.',
        reason: 'rippled_error',
      });
    },
    simulate: unknownMethod,
  });

  const result = await simulateTransaction(client, payment);

  expect(result).toMatchObject({ applied: false, engineResult: 'unchecked', validated: false });
});

test('an account_info reply that cannot be read is not reported as a pass', async () => {
  const { client } = fakeLedger({
    account_info: () => ({ status: 'success' }),
    simulate: unknownMethod,
  });

  expect(await simulateTransaction(client, payment)).toMatchObject({
    applied: false,
    engineResult: 'unchecked',
  });
});

test('a simulate call that times out is not dressed up as a ledger result', async () => {
  const { client } = fakeLedger({
    simulate: () => {
      throw new ClientError({ message: 'Request timed out after 10000 ms', reason: 'timeout' });
    },
  });

  const result = await simulateTransaction(client, payment);

  expect(result).toMatchObject({ applied: false, engineResult: 'unchecked', validated: false });
});

test('notImpl means simulate cannot run this transaction type, not that the node lacks simulate', async () => {
  const { client } = fakeLedger({
    account_info: () => ({ account_data: { Balance: '25000000', Sequence: 42 } }),
    simulate: () => {
      throw new ClientError({ message: 'notImpl: Not implemented.', reason: 'rippled_error' });
    },
  });

  const result = await simulateTransaction(client, {
    Account: TEST_ACCOUNT,
    TransactionType: 'Batch',
  });

  expect(result).toMatchObject({
    engineResult: 'unchecked',
    engineResultMessage: 'simulate does not support Batch',
    mode: 'xrpl-simulate-rpc',
  });
});

test('a program error while reading the account stays out of the answer', async () => {
  const { client } = fakeLedger({
    account_info: () => {
      throw new TypeError("Cannot read properties of undefined (reading 'secretBinding')");
    },
    simulate: unknownMethod,
  });

  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});

  const result = await simulateTransaction(client, payment);

  expect(result).toMatchObject({ engineResult: 'unchecked', wouldSucceed: false });
  expect(JSON.stringify(result)).not.toContain('secretBinding');
  expect(logged).toHaveBeenCalledOnce();
});
