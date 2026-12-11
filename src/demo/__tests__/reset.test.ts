import * as v from 'valibot';
import { expect, test } from 'vite-plus/test';
import { decode, encode } from 'xrp-dev/codec';
import { hexUtf8 } from '../../xrpl/hex.ts';
import { readMemo } from '../../xrpl/meaning.ts';
import { demoCredentials, resetCredentialTx } from '../reset.ts';
import {
  AFTERSHOCK_SCENARIO,
  MOCK_HOUSEHOLDS,
  RELIEF_ISSUER,
  RELIEF_PROXY,
  RELIEF_SCENARIO,
} from '../scenario.ts';

test('a reset deletes the credential from the issuer and says on the ledger it was a demo reset, not a revocation', () => {
  const tx = resetCredentialTx(RELIEF_ISSUER, {
    kind: 'DAIRI',
    subject: RELIEF_PROXY,
    type: hexUtf8('ECO_DAIRI'),
  });

  expect(tx).toMatchObject({
    Account: RELIEF_ISSUER,
    CredentialType: hexUtf8('ECO_DAIRI'),
    Issuer: RELIEF_ISSUER,
    Subject: RELIEF_PROXY,
    TransactionType: 'CredentialDelete',
  });
  expect(decode(encode(tx)).TransactionType).toBe('CredentialDelete');
  expect(readMemo(tx, 'control', v.object({ action: v.string(), reason: v.string() }))).toEqual({
    action: 'revoke',
    reason: 'demo reset',
  });
});

test('a reset takes back a household’s eligibility of each event and any plain ECO_RISAI from before', () => {
  const sato = MOCK_HOUSEHOLDS.find((household) => household.id === 'hh-sato')!;

  expect(
    demoCredentials([sato], RELIEF_PROXY, [
      RELIEF_SCENARIO.eventCode,
      AFTERSHOCK_SCENARIO.eventCode,
    ]).map((credential) => [
      credential.kind,
      resetCredentialTx(RELIEF_ISSUER, credential).CredentialType,
    ]),
  ).toEqual([
    ['RISAI', hexUtf8('ECO_RISAI_JMA-2026-TOKYO-BAY-M71-D2')],
    ['RISAI', hexUtf8(`ECO_RISAI_${AFTERSHOCK_SCENARIO.eventCode}`)],
    ['RISAI', hexUtf8('ECO_RISAI')],
    ['DAIRI', hexUtf8('ECO_DAIRI')],
  ]);
});
