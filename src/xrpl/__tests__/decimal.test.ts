import { expect, test } from 'vite-plus/test';
import { compareDecimal, formatDecimal, parseDecimal, sendLimit } from '../decimal.ts';

const parsed = (text: string) => {
  const value = parseDecimal(text);

  if (value === null) {
    throw new Error(`not a decimal: ${text}`);
  }

  return value;
};

test('reads plain and exponent amounts exactly', () => {
  expect(parsed('4200')).toEqual({ digits: 4200n, scale: 0 });
  expect(parsed('2.50')).toEqual({ digits: 250n, scale: 2 });
  expect(parsed('2e3')).toEqual({ digits: 2000n, scale: 0 });
  expect(parseDecimal('-1')).toBeNull();
});

test('compares across different scales', () => {
  expect(compareDecimal(parsed('2.5'), parsed('2.50'))).toBe(0);
  expect(compareDecimal(parsed('2.49'), parsed('2.5'))).toBe(-1);
  expect(compareDecimal(parsed('10'), parsed('9.99'))).toBe(1);
});

test('formats back to the same text', () => {
  expect(formatDecimal(parsed('2.05'))).toBe('2.05');
  expect(formatDecimal(parsed('0.001'))).toBe('0.001');
});

test('raises a cost by 1% and keeps it a ceiling', () => {
  expect(formatDecimal(sendLimit(parsed('2')))).toBe('2.02');
  expect(formatDecimal(sendLimit(parsed('1234567890123456')))).toBe('1246913569024700');
});
