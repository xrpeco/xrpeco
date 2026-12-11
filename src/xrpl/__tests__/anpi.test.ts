import { expect, test } from 'vite-plus/test';
import { checkProxyAnpi, proxyAnpiMessage } from '../../proxy/anpi.ts';
import { signedMessage, testWallet } from '../../test/fakes.ts';
import { type AnpiFields, anpiMessage, checkAnpi, isClockAhead } from '../anpi.ts';

const wallet = testWallet(3);
const other = testWallet(4);
const now = 1_795_000_000;

const fields: AnpiFields = {
  address: wallet.address,
  at: now,
  note: '公民館にいます',
  status: 'SAFE',
};

const report = (input: AnpiFields) => signedMessage(wallet, anpiMessage(input));

test('accepts a signed report', () => {
  expect(checkAnpi(report(fields), now)).toEqual(fields);
});

test('rejects an altered note', () => {
  const signed = report(fields);

  expect(checkAnpi({ ...signed, m: signed.m.replace('公民館', '体育館') }, now)).toBeNull();
});

// Ten minutes of clock skew: a phone running fast still reports.
test('accepts a report up to 600 seconds ahead, not as early, and rejects one a second later', () => {
  const ahead = { ...fields, at: now + 600 };

  expect(checkAnpi(report(ahead), now)).toEqual(ahead);
  expect(isClockAhead(checkAnpi, report(ahead), now)).toBe(false);
  expect(checkAnpi(report({ ...fields, at: now + 601 }), now)).toBeNull();
});

test('rejects another key', () => {
  expect(checkAnpi({ ...report(fields), k: other.publicKey }, now)).toBeNull();
});

// The routes answer 425 (keep and retry) for exactly these, and 400 (drop) for every other refusal.
test('a report dated a few hours ahead is early, not invalid: it becomes valid when this clock catches up', () => {
  const early = report({ ...fields, at: now + 6 * 3600 });

  expect(checkAnpi(early, now)).toBeNull();
  expect(isClockAhead(checkAnpi, early, now)).toBe(true);
  expect(checkAnpi(early, now + 6 * 3600)).not.toBeNull();
});

test('a date far ahead, or a broken signature, stays a plain refusal', () => {
  expect(isClockAhead(checkAnpi, report({ ...fields, at: now + 30 * 86_400 }), now)).toBe(false);
  expect(isClockAhead(checkAnpi, { ...report({ ...fields, at: now + 3600 }), s: 'AA' }, now)).toBe(
    false,
  );
  expect(isClockAhead(checkAnpi, { k: 'x', m: 'not a report', s: 'AA' }, now)).toBe(false);
});

test('a proxy report is early the same way', () => {
  const early = signedMessage(
    wallet,
    proxyAnpiMessage({
      address: wallet.address,
      at: now + 3600,
      name: 'Hanako',
      note: '',
      relation: 'FAMILY',
      status: 'SAFE',
    }),
  );

  expect(checkProxyAnpi(early, now)).toBeNull();
  expect(isClockAhead(checkProxyAnpi, early, now)).toBe(true);
});
