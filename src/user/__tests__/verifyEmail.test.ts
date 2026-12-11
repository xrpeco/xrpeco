import { expect, test } from 'vite-plus/test';
import { isEmailConfirmed, needsSessionRefresh, resendResult } from '../verifyEmail.ts';

test('an email counts as confirmed when the account says so or the link arrived without an error', () => {
  expect(isEmailConfirmed({ emailVerified: true }, null, 'TOKEN_EXPIRED')).toBe(true);
  expect(isEmailConfirmed({ emailVerified: false }, '', null)).toBe(true);
  expect(isEmailConfirmed({ emailVerified: false }, '', 'TOKEN_EXPIRED')).toBe(false);
  expect(isEmailConfirmed(null, null, null)).toBe(false);
});

test('the session is refreshed only after a good link for an account that still shows unverified', () => {
  expect(needsSessionRefresh({ emailVerified: false }, '', null)).toBe(true);
  expect(needsSessionRefresh({ emailVerified: true }, '', null)).toBe(false);
  expect(needsSessionRefresh({ emailVerified: false }, '', 'TOKEN_EXPIRED')).toBe(false);
  expect(needsSessionRefresh(null, '', null)).toBe(false);
  expect(needsSessionRefresh({ emailVerified: false }, null, null)).toBe(false);
});

test('a rate-limited resend asks the user to wait, other errors report failure', () => {
  expect(resendResult(null)).toBe('sent');
  expect(resendResult({ status: 429 })).toBe('wait');
  expect(resendResult({ status: 500 })).toBe('failed');
});
