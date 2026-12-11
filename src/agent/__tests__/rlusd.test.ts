import { expect, test } from 'vite-plus/test';
import { testWallet } from '../../test/fakes.ts';
import { RLUSD_CURRENCY } from '../../xrpl/escrow.ts';
import type { AccountTxEntry } from '../../xrpl/ledger.ts';
import { GIFT_PURPOSE, memo } from '../../xrpl/meaning.ts';
import { rlusdIssuer } from '../../xrpl/rlusd.ts';
import { rlusdGiftRows, rlusdSent } from '../rlusdGifts.ts';

const issuer = rlusdIssuer('xrpl:testnet')!;
const donor = testWallet(1).address;
const box = testWallet(2).address;
const hash = 'C'.repeat(64);

// The donor's trust line to the issuer fell from 10 to 5 RLUSD while the Payment named a larger Amount.
const gift: AccountTxEntry = {
  hash,
  meta: {
    AffectedNodes: [
      {
        ModifiedNode: {
          FinalFields: {
            Balance: { currency: RLUSD_CURRENCY, value: '5' },
            HighLimit: { currency: RLUSD_CURRENCY, issuer },
            LowLimit: { currency: RLUSD_CURRENCY, issuer: donor },
          },
          LedgerEntryType: 'RippleState',
          PreviousFields: { Balance: { value: '10' } },
        },
      },
    ],
    TransactionResult: 'tesSUCCESS',
  },
  tx_json: {
    Account: donor,
    Destination: box,
    DestinationTag: GIFT_PURPOSE.shienkin,
    Memos: [memo('gift', { box: 'b1', message: 'ありがとう' })],
    TransactionType: 'Payment',
  },
  validated: true,
};

test('my_gifts: an RLUSD gift is counted by the trust line change, in RLUSD, apart from XRP', () => {
  const sent = rlusdSent(donor, [gift], issuer);

  const rows = rlusdGiftRows(
    sent,
    [gift],
    new Map([[box, { id: 'b1', title: '熊本支援' }]]),
    'https://xrp.eco',
    () => null,
  );

  expect(rows).toEqual([
    {
      box: '熊本支援',
      date: null,
      message: 'ありがとう',
      purpose: 'shienkin',
      receipt: `https://xrp.eco/tx/${hash}`,
      rlusd: '5',
      url: 'https://xrp.eco/c/b1',
    },
  ]);

  expect(rows[0]).not.toHaveProperty('xrp');
});

test('my_gifts: RLUSD sent to an address that is not a donation box is left out', () => {
  expect(
    rlusdGiftRows(rlusdSent(donor, [gift], issuer), [gift], new Map(), '', () => null),
  ).toEqual([]);
});
