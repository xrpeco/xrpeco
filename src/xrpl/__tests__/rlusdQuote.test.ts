import { expect, test } from 'vite-plus/test';
import { fakeLedger, type Json } from '../../test/fakes.ts';
import { formatDecimal } from '../decimal.ts';
import { RLUSD_TESTNET_ISSUER } from '../escrow.ts';
import { quotePayment, slippageMax } from '../rlusdQuote.ts';

const OTHER_ISSUER = 'rOtherIssuer';

const clientAnswering = (alternatives: Array<Json>) =>
  fakeLedger({ ripple_path_find: () => ({ alternatives }) }).client;

const rlusdTo = (value: string) => ({
  currency: '524C555344000000000000000000000000000000',
  issuer: RLUSD_TESTNET_ISSUER,
  value,
});

test('the send limit is the quote plus 1%, rounded up, in whole drops', () => {
  expect(slippageMax(0n)).toBe(0n);
  expect(slippageMax(1n)).toBe(2n);
  expect(slippageMax(100n)).toBe(101n);
  expect(slippageMax(1000n)).toBe(1010n);
  expect(slippageMax(1001n)).toBe(1012n);
});

test('an XRP source quotes the cheapest drops amount, with no Paths and a drops SendMax', async () => {
  const quote = await quotePayment(
    clientAnswering([{ source_amount: '500' }, { source_amount: '300' }]),
    {
      destination: 'rDest',
      destinationAmount: rlusdTo('2.5'),
      source: 'rSrc',
      sourceAsset: { currency: 'XRP' },
    },
  );

  expect(quote?.sendMax).toBe('303');
  expect(quote?.paths).toBeUndefined();
  expect(quote && formatDecimal(quote.cost)).toBe('300');
});

test('a token source quotes the cheapest amount in that token, with its Paths and an IOU SendMax', async () => {
  const paths = [[{ account: 'rHop', type: 1 }]];
  const quote = await quotePayment(
    clientAnswering([
      {
        paths_computed: paths,
        source_amount: { currency: 'USD', issuer: OTHER_ISSUER, value: '2.5' },
      },
      { source_amount: '1000' },
    ]),
    {
      destination: 'rDest',
      destinationAmount: rlusdTo('2.5'),
      source: 'rSrc',
      sourceAsset: { currency: 'USD', issuer: OTHER_ISSUER },
    },
  );

  expect(quote?.paths).toEqual(paths);
  expect(quote?.sendMax).toEqual({ currency: 'USD', issuer: OTHER_ISSUER, value: '2.525' });
});

test('no alternative in the chosen source asset means no quote', async () => {
  expect(
    await quotePayment(clientAnswering([{ source_amount: '1000' }]), {
      destination: 'rDest',
      destinationAmount: rlusdTo('2.5'),
      source: 'rSrc',
      sourceAsset: { currency: 'USD', issuer: OTHER_ISSUER },
    }),
  ).toBeNull();
  expect(
    await quotePayment(clientAnswering([]), {
      destination: 'rDest',
      destinationAmount: rlusdTo('2.5'),
      source: 'rSrc',
      sourceAsset: { currency: 'XRP' },
    }),
  ).toBeNull();
});

test('the quote asks the ledger for paths from the chosen source to the exact RLUSD amount', async () => {
  const asked: Array<unknown> = [];
  const { calls, client } = fakeLedger({
    ripple_path_find: (params) => {
      asked.push(params);

      return { alternatives: [{ source_amount: '4200' }] };
    },
  });

  await quotePayment(client, {
    destination: 'rDest',
    destinationAmount: rlusdTo('2.5'),
    source: 'rSrc',
    sourceAsset: { currency: 'USD', issuer: OTHER_ISSUER },
  });

  expect(calls).toEqual(['ripple_path_find']);
  expect(asked).toEqual([
    {
      destination_account: 'rDest',
      destination_amount: {
        currency: '524C555344000000000000000000000000000000',
        issuer: RLUSD_TESTNET_ISSUER,
        value: '2.5',
      },
      source_account: 'rSrc',
      source_currencies: [{ currency: 'USD', issuer: OTHER_ISSUER }],
    },
  ]);
});
