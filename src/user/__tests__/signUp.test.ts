import { expect, test } from 'vite-plus/test';
import {
  afterSignUpPath,
  isHumanCheckError,
  signUpEmailOk,
  signUpFailureFor,
  signUpNameOk,
} from '../signUp.ts';

test('a name counts its trimmed length against the limits', () => {
  expect(signUpNameOk('  A  ')).toBe(false);
  expect(signUpNameOk('Ab')).toBe(true);
  expect(signUpNameOk(`  ${'x'.repeat(50)}  `)).toBe(true);
  expect(signUpNameOk('x'.repeat(51))).toBe(false);
});

test('an email needs a non-blank value with an @', () => {
  expect(signUpEmailOk('   ')).toBe(false);
  expect(signUpEmailOk('taro.example.jp')).toBe(false);
  expect(signUpEmailOk(' taro@example.jp ')).toBe(true);
});

test('only Turnstile error codes ask for a new human check', () => {
  expect(isHumanCheckError('TURNSTILE_FAILED')).toBe(true);
  expect(isHumanCheckError('PASSKEY_EMAIL_TAKEN')).toBe(false);
  expect(isHumanCheckError(undefined)).toBe(false);
});

test('a taken email gets its own failure, other codes go through the passkey mapping', () => {
  expect(signUpFailureFor('PASSKEY_EMAIL_TAKEN')).toBe('email-taken');
  expect(signUpFailureFor(undefined)).toBe('failed');
  expect(signUpFailureFor('AUTH_CANCELLED')).toBe('cancelled');
});

test('after sign up, a verified-email account goes to the confirmation page with next kept', () => {
  expect(afterSignUpPath(true, '/c/abc', true)).toBe('/verify-email?next=%2Fc%2Fabc');
  expect(afterSignUpPath(false, '/c/abc', true)).toBe('/c/abc');
});

test('a new account with no wallet on this device makes one first, then goes where it was headed', () => {
  expect(afterSignUpPath(false, '/new', false)).toBe('/wallet?next=%2Fnew');
  expect(afterSignUpPath(false, null, false)).toBe('/wallet?next=%2F');
  // The confirmation page passes next on, so the wallet step survives it.
  expect(afterSignUpPath(true, '/new', false)).toBe(
    '/verify-email?next=%2Fwallet%3Fnext%3D%252Fnew',
  );
  // Another site in next never survives the round trip.
  expect(afterSignUpPath(false, '//evil.example', false)).toBe('/wallet?next=%2F');
});
