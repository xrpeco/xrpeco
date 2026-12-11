import { expect, test } from 'vite-plus/test';
import { buildPayment } from '../usePayForm.ts';

const base = {
  account: 'rSender',
  destination: { address: 'rReceiver', tag: 7 },
  drops: null,
  issuer: null,
  mptUnits: null,
  rlusdMicro: null,
  selectedMpt: null,
  ticket: 42,
};

test('an XRP amount queues its drops and no asset', () => {
  const built = buildPayment({ ...base, drops: 1_500_000n });

  expect(built?.drops).toBe('1500000');
  expect(built?.asset).toBeUndefined();
  expect(built?.label).toBe('1.5 XRP');
  expect(built?.payment).toMatchObject({
    Amount: '1500000',
    Destination: 'rReceiver',
    DestinationTag: 7,
    TicketSequence: 42,
  });
});

test('an RLUSD amount queues zero drops and the RLUSD value', () => {
  const built = buildPayment({ ...base, issuer: 'rIssuer', rlusdMicro: 2_500_000n });

  expect(built?.drops).toBe('0');
  expect(built?.asset).toEqual({ kind: 'rlusd', value: '2.5' });
  expect(built?.label).toBe('2.5 RLUSD');
});

test('RLUSD without a known issuer builds nothing', () => {
  expect(buildPayment({ ...base, rlusdMicro: 2_500_000n })).toBeNull();
});

test('a voucher amount queues the issuance and its units', () => {
  const built = buildPayment({ ...base, mptUnits: 3n, selectedMpt: 'ab12' });

  expect(built?.asset).toEqual({ issuanceId: 'ab12', kind: 'mpt', value: '3' });
  expect(built?.label).toBe('3 MPT');
  expect(built?.payment).toMatchObject({ Amount: { mpt_issuance_id: 'AB12', value: '3' } });
});
