import { expect, test } from 'vite-plus/test';
import { ClientError } from 'xrp-dev/client';
import { fakeLedger } from '../../test/fakes.ts';
import { type DestinationProblem, preflight, SimulationError } from '../destination.ts';

const payment = {
  Account: 'rUmPFmwBDoQJpfA3vRPbwCikGzDFEdYgBq',
  Amount: '1000000',
  Destination: 'rsneKBVPGMaL9rsT32h5Z3XS8mUzgMQSuu',
  TransactionType: 'Payment',
};

const refusing = (result: string) => fakeLedger({ simulate: () => ({ engine_result: result }) });

test.each<[string, DestinationProblem]>([
  ['tecDST_TAG_NEEDED', 'needs_tag'],
  ['tecNO_DST_INSUF_XRP', 'below_reserve'],
  ['tecNO_PERMISSION', 'deposit_auth'],
])('a payment the destination refuses with %s is a %s problem', async (result, problem) => {
  await expect(preflight(refusing(result).client, payment)).rejects.toMatchObject({ problem });
});

test('a payment the ledger would apply goes ahead', async () => {
  await expect(preflight(refusing('tesSUCCESS').client, payment)).resolves.toBeUndefined();
});

// Nodes that predate `simulate` must not block sending.
test('a node without simulate lets the payment go without a dry run', async () => {
  const { client } = fakeLedger({
    simulate: () => {
      throw new ClientError({ message: 'unknownCmd: Unknown method.', reason: 'rippled_error' });
    },
  });

  await expect(preflight(client, payment)).resolves.toBeUndefined();
});

test('any other refusal, or the same code outside a payment, is a plain simulation error', async () => {
  await expect(preflight(refusing('tecUNFUNDED_PAYMENT').client, payment)).rejects.toBeInstanceOf(
    SimulationError,
  );
  await expect(
    preflight(refusing('tecNO_PERMISSION').client, { ...payment, TransactionType: 'EscrowCreate' }),
  ).rejects.toBeInstanceOf(SimulationError);
});
