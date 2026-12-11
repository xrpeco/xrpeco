import { expect, test } from 'vite-plus/test';
import { formatXrp, parseXrp } from '../network.ts';

test.each([
  ['1.5', 1_500_000n],
  ['5', 5_000_000n],
  [' 5 ', 5_000_000n],
  ['0.000001', 1n],
  ['99999999999', 99_999_999_999_000_000n],
])('parseXrp accepts %j', (text, drops) => {
  expect(parseXrp(text)).toBe(drops);
});

test.each(['0.0000001', '0', '0.000000', '', '1.', '.5', '1,5', '-1', '1e3', '123456789012'])(
  'parseXrp rejects %j',
  (text) => {
    expect(parseXrp(text)).toBeNull();
  },
);

test('formatXrp drops trailing zeros and keeps a single drop', () => {
  expect(formatXrp(1n)).toBe('0.000001');
  expect(formatXrp(1_500_000n)).toBe('1.5');
  expect(formatXrp(2_000_000n)).toBe('2');
});
