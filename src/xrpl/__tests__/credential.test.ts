import { expect, test } from 'vite-plus/test';
import { CREDENTIALS, credentialCreateTx, credentialKind, risaiType } from '../credential.ts';
import { fromHex, hexUtf8 } from '../hex.ts';

const ISSUER = 'rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh';
const HOLDER = 'rPT1Sjq2YGrBMTttX4GZHjKu9dyfzbpAYe';

test('credentialCreateTx enforces the 256 UTF-8 byte URI cap', () => {
  const multibyteOver = 'あ'.repeat(90); // 270 UTF-8 bytes (< 256 UTF-16 chars)
  expect(() =>
    credentialCreateTx({ issuer: ISSUER, kind: 'RISAI', link: multibyteOver, subject: HOLDER }),
  ).toThrow(/256 bytes/);
});

test.each(Object.entries(CREDENTIALS))(
  'credential type %s fits the XLS-70 limit of 1 to 64 bytes',
  (_, type) => {
    expect(fromHex(type).length).toBeGreaterThan(0);
    expect(fromHex(type).length).toBeLessThanOrEqual(64);
  },
);

test('a per-disaster ECO_RISAI_<event> reads as RISAI like the plain ECO_RISAI before it; other types do not', () => {
  expect(risaiType('JMA-2026-TOKYO-BAY-M71')).toBe(hexUtf8('ECO_RISAI_JMA-2026-TOKYO-BAY-M71'));
  expect(credentialKind(risaiType('JMA-2026-TOKYO-BAY-M71').toLowerCase())).toBe('RISAI');
  expect(credentialKind(CREDENTIALS.RISAI)).toBe('RISAI');
  expect(credentialKind(CREDENTIALS.DAIRI)).toBe('DAIRI');
  expect(credentialKind(hexUtf8('ECO_RISAIX'))).toBeNull();
});

test('a per-disaster credential type stays within the ledger’s 64-byte CredentialType', () => {
  // ECO_RISAI_ is 10 bytes, so an event id of 54 fits and 55 does not.
  expect(risaiType('E'.repeat(54)).length / 2).toBe(64);
  expect(() => risaiType('E'.repeat(55))).toThrow('over 64 bytes');
});
