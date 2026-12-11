import { expect, test } from 'vite-plus/test';
import { fakeLedger } from '../../test/fakes.ts';
import { RLUSD_CURRENCY } from '../../xrpl/escrow.ts';
import { closeRefusal } from '../close.ts';

const BOX = 'rBoxAccount';

// A box account as the validated ledger shows it: `drops` in all, `owned` objects, its escrows and RLUSD.
const ledger = ({
  drops,
  escrows = 0,
  owned = 0,
  rlusd = null,
}: {
  drops: string;
  escrows?: number;
  owned?: number;
  rlusd?: string | null;
}) =>
  fakeLedger({
    account_info: () => ({
      account_data: { Balance: drops, OwnerCount: owned },
      ledger_index: 100,
    }),
    account_lines: () => ({
      lines: rlusd === null ? [] : [{ balance: rlusd, currency: RLUSD_CURRENCY, limit: '100000' }],
    }),
    account_objects: () => ({
      account_objects: Array.from({ length: escrows }, () => ({ LedgerEntryType: 'Escrow' })),
    }),
  }).client;

test('a box holding only its reserve, no RLUSD and no escrow can close', async () => {
  // 1 XRP base + 0.2 XRP for the RLUSD trust line, and a few drops left over from fees.
  expect(
    await closeRefusal(ledger({ drops: '1200012', owned: 1, rlusd: '0' }), BOX, 'xrpl:testnet'),
  ).toBe(null);
});

test('XRP above the reserve, RLUSD or an open escrow keep the box open', async () => {
  expect(await closeRefusal(ledger({ drops: '6200000', owned: 1 }), BOX, 'xrpl:testnet')).toBe(
    'xrp',
  );
  expect(
    await closeRefusal(ledger({ drops: '1200000', owned: 1, rlusd: '2.5' }), BOX, 'xrpl:testnet'),
  ).toBe('rlusd');
  // A pledge escrow to the box: its owner reserve is the donor's, so the box itself looks empty.
  expect(await closeRefusal(ledger({ drops: '1000000', escrows: 1 }), BOX, 'xrpl:testnet')).toBe(
    'escrows',
  );
});

test('RLUSD is not asked for where the network has no issuer', async () => {
  expect(await closeRefusal(ledger({ drops: '1000000', rlusd: '9' }), BOX, 'xrpl:devnet')).toBe(
    null,
  );
});
