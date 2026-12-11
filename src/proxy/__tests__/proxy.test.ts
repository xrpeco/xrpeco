import * as v from 'valibot';
import { expect, test } from 'vite-plus/test';
import { freshStorage, signedMessage, testWallet } from '../../test/fakes.ts';
import { conditionOfFulfillment } from '../../xrpl/condition.ts';
import { newCondition } from '../../xrpl/condition.ts';
import {
  checkProxyAnpi,
  nameKey,
  proxyAnpiMessage,
  proxyName,
  type ProxyAnpiFields,
} from '../anpi.ts';
import {
  encodeVoucher,
  parseVoucher,
  saveVoucher,
  voucherCreateTx,
  voucherPaidTo,
} from '../voucher.ts';

const payer = testWallet(5);
const shop = testWallet(6);

const fields: ProxyAnpiFields = {
  address: payer.address,
  at: 1_795_000_000,
  name: '山田 花子',
  note: '公民館にいます',
  relation: 'FAMILY',
  status: 'SAFE',
};

const signed = (input: ProxyAnpiFields, signer = payer) =>
  signedMessage(signer, proxyAnpiMessage(input));

test('proxy anpi: the proxy signs for a named person', () => {
  const report = signed(fields);

  expect(checkProxyAnpi(report, fields.at)).toEqual(fields);
  expect(
    checkProxyAnpi({ ...report, m: report.m.replace('FAMILY', 'FRIEND') }, fields.at),
  ).toBeNull();
});

test('proxy anpi: a report naming one address is refused when another key signed it', () => {
  expect(checkProxyAnpi(signed(fields, shop), fields.at)).toBeNull();
  expect(checkProxyAnpi({ ...signed(fields), k: shop.publicKey }, fields.at)).toBeNull();
});

// Ten minutes of clock skew: a phone running fast is still believed, a report from further ahead is not.
test('proxy anpi: accepts a report up to ten minutes ahead and rejects one a second later', () => {
  const ahead = { ...fields, at: fields.at + 600 };

  expect(checkProxyAnpi(signed(ahead), fields.at)).toEqual(ahead);
  expect(checkProxyAnpi(signed({ ...fields, at: fields.at + 601 }), fields.at)).toBeNull();
});

test('proxy anpi: name variants share a key', () => {
  expect(nameKey('山田　花子')).toBe(nameKey('山田花子'));
  expect(nameKey('ＹＡＭＡＤＡ')).toBe(nameKey('yamada'));
});

test('proxy anpi: a name of only separators is refused', () => {
  const blank = { ...fields, name: ' : ' };

  expect(checkProxyAnpi(signed(blank), blank.at)).toBeNull();
  expect(v.safeParse(proxyName, '：').success).toBe(false);
  expect(v.safeParse(proxyName, '山田 花子').success).toBe(true);
});

test('voucher: the printed code leads back to the escrow condition', () => {
  const { condition, fulfillment } = newCondition();
  const code = parseVoucher(encodeVoucher({ f: fulfillment, n: '山田 花子', o: payer.address }));

  expect(code && conditionOfFulfillment(code.f)).toBe(condition);
  expect(parseVoucher('{"t":"xrp.eco/proxy-pay/v1"}')).toBeNull();
});

test('voucher: the XRP is locked to the shop and comes back to the supporter after the chosen days', () => {
  const { condition } = newCondition();

  const tx = voucherCreateTx({
    account: payer.address,
    condition,
    days: 7,
    destination: shop.address,
    destinationTag: 12,
    drops: 3_000_000n,
    // Ripple time 850197600; seven days later is 850802400.
    now: new Date('2026-12-10T06:00:00Z'),
  });

  expect(tx).toEqual({
    Account: payer.address,
    Amount: '3000000',
    CancelAfter: 850_802_400,
    Condition: condition,
    Destination: shop.address,
    DestinationTag: 12,
    TransactionType: 'EscrowCreate',
  });
});

test('saving a voucher drops the ones whose escrow can no longer be a use, and keeps the rest', () => {
  const items = freshStorage();
  const DAY_MS = 86_400_000;
  const now = 1_795_000_000_000;
  const voucher = (ageDays: number) => ({
    code: `code-${ageDays}`,
    createdAt: now - ageDays * DAY_MS,
    drops: '1',
    shop: shop.address,
  });

  items.set('eco:proxy-vouchers', JSON.stringify([voucher(10), voucher(120)]));
  saveVoucher({ ...voucher(0) });

  expect(
    JSON.parse(items.get('eco:proxy-vouchers')!).map((saved: { code: string }) => saved.code),
  ).toEqual(['code-0', 'code-10']);
});

test('a voucher already finished to this shop is found in the shop’s history, so the shop sees it was paid', () => {
  const { fulfillment } = newCondition();
  const code = { f: fulfillment, o: payer.address };
  const finished = (owner: string, destination: string, result = 'tesSUCCESS') => ({
    hash: `${destination}-${result}`,
    meta: {
      AffectedNodes: [
        { DeletedNode: { FinalFields: { Destination: destination }, LedgerEntryType: 'Escrow' } },
      ],
      TransactionResult: result,
    },
    tx_json: { Fulfillment: fulfillment, Owner: owner, TransactionType: 'EscrowFinish' },
    validated: true,
  });

  expect(voucherPaidTo([finished(payer.address, shop.address)], code, shop.address)).toBe(
    `${shop.address}-tesSUCCESS`,
  );
  expect(
    voucherPaidTo(
      [
        finished(payer.address, testWallet(9).address),
        finished(testWallet(9).address, shop.address),
        finished(payer.address, shop.address, 'tecNO_PERMISSION'),
      ],
      code,
      shop.address,
    ),
  ).toBeNull();
});

test('a voucher finished to this shop is found in the owner’s API v1 history, where the hash sits inside `tx`', () => {
  const { fulfillment } = newCondition();
  const entry = {
    meta: {
      AffectedNodes: [
        { DeletedNode: { FinalFields: { Destination: shop.address }, LedgerEntryType: 'Escrow' } },
      ],
      TransactionResult: 'tesSUCCESS',
    },
    tx: {
      Fulfillment: fulfillment,
      hash: 'FINISH',
      Owner: payer.address,
      TransactionType: 'EscrowFinish',
    },
    validated: true,
  };

  expect(voucherPaidTo([entry], { f: fulfillment, o: payer.address }, shop.address)).toBe('FINISH');
});
