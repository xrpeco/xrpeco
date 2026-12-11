import { expect, test } from 'vite-plus/test';
import { rateLimitKey } from '../rateLimitKey.ts';

test('every address in one IPv6 /64 shares a rate limit bucket', () => {
  expect(rateLimitKey('2001:db8:1:2::1')).toBe('2001:db8:1:2::/64');
  expect(rateLimitKey('2001:db8:1:2:ffff:ee:dd:cc')).toBe('2001:db8:1:2::/64');
  expect(rateLimitKey('2001:DB8:1:2::1%eth0')).toBe('2001:db8:1:2::/64');
  expect(rateLimitKey('2001:db8:1:3::1')).toBe('2001:db8:1:3::/64');
});

test('IPv4 and IPv4-mapped IPv6 count as the same IPv4 address', () => {
  expect(rateLimitKey('203.0.113.7')).toBe('203.0.113.7');
  expect(rateLimitKey('::ffff:203.0.113.7')).toBe('203.0.113.7');
  expect(rateLimitKey('::ffff:cb00:7107')).toBe('203.0.113.7');
});

test.each([
  'unknown',
  '1:2:3',
  '1::2::3',
  '::ffff:999.0.0.1',
  '::ffff:1..2.3',
  '::ffff:0x1.0.0.1',
  '::ffff: 1.0.0.1',
  '::ffff:1.0.0.1234',
  '1:2:3:4:5:6:7:8:9',
])('non-IP value %j is kept as is', (value) => {
  expect(rateLimitKey(value)).toBe(value);
});
