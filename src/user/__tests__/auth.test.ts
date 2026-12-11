import { expect, test } from 'vite-plus/test';
import { safeNext } from '../next.ts';
import { passkeyFailure } from '../passkeyError.ts';
import { passkeyOrigins } from '../passkeyOrigins.ts';

test('a same-site path is kept', () => {
  expect(safeNext('/new')).toBe('/new');
  expect(safeNext('/c/abc?tab=1#donate')).toBe('/c/abc?tab=1#donate');
});

test.each([
  null,
  undefined,
  '',
  'new',
  '//evil.example',
  String.raw`/\evil.example`,
  String.raw`/a\b`,
  'https://evil.example',
  'javascript:alert(1)',
  '/new\n',
  '/\tnew',
  '/a\u0000b',
])('unsafe next target %j falls back to /', (next) => {
  expect(safeNext(next)).toBe('/');
});

test('without AUTH_ORIGINS the request origin is trusted on any host and port', () => {
  expect(passkeyOrigins('http://localhost:5173/api/auth/passkey', undefined)).toEqual([
    'http://localhost:5173',
  ]);
  expect(passkeyOrigins('http://localhost:4173/api/auth/passkey', '')).toEqual([
    'http://localhost:4173',
  ]);
});

test('a listed origin is trusted alone; an unlisted one gets the list, so verification fails', () => {
  const list = ' https://xrp.eco/ , https://xrpeco.example.workers.dev ';

  expect(passkeyOrigins('https://xrp.eco/api/auth/x', list)).toEqual(['https://xrp.eco']);
  expect(passkeyOrigins('https://xrpeco.example.workers.dev/x', list)).toEqual([
    'https://xrpeco.example.workers.dev',
  ]);
  expect(passkeyOrigins('https://evil.example/x', list)).toEqual([
    'https://xrp.eco',
    'https://xrpeco.example.workers.dev',
  ]);
});

test('passkey error codes map to what the person can do about them', () => {
  expect(passkeyFailure('AUTH_CANCELLED')).toBe('cancelled');
  expect(passkeyFailure('ERROR_CEREMONY_ABORTED')).toBe('cancelled');
  expect(passkeyFailure('ERROR_INVALID_DOMAIN')).toBe('wrong-site');
  expect(passkeyFailure('ERROR_INVALID_RP_ID')).toBe('wrong-site');
  expect(passkeyFailure('PASSKEY_NOT_FOUND')).toBe('unknown-passkey');
  expect(passkeyFailure('FAILED_TO_VERIFY_REGISTRATION')).toBe('failed');
  expect(passkeyFailure(undefined)).toBe('failed');
});
