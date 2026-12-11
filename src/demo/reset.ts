import type { TxJson } from 'xrp-dev/codec';
import { revokeCredentialTx } from '../xrpl/control.ts';
import { CREDENTIALS, risaiType } from '../xrpl/credential.ts';
import { memo } from '../xrpl/meaning.ts';

// Deletes the credentials the issuer issued (tools/demo/relief-accounts.ts --reset-credentials). Testnet accounts only.

export type DemoCredential = { kind: 'DAIRI' | 'RISAI'; subject: string; type: string };

/** The plain ECO_RISAI, issued before eligibility types were per event; still read and still reset. */
export const isLegacyRisai = ({ type }: DemoCredential) => type === CREDENTIALS.RISAI;

export const demoCredentials = (
  households: ReadonlyArray<{ wallet: string }>,
  proxy: string,
  /** The events whose ECO_RISAI_<event> the households may hold (src/demo/scenario.ts). */
  eventCodes: ReadonlyArray<string>,
): Array<DemoCredential> => [
  ...households.flatMap((household) =>
    [...eventCodes.map(risaiType), CREDENTIALS.RISAI].map((type) => ({
      kind: 'RISAI' as const,
      subject: household.wallet,
      type,
    })),
  ),
  { kind: 'DAIRI' as const, subject: proxy, type: CREDENTIALS.DAIRI },
];

/** The memo says on the ledger that this was a demo reset, not a revocation. */
export const resetCredentialTx = (issuer: string, { subject, type }: DemoCredential): TxJson => ({
  ...revokeCredentialTx({ credentialTypeHex: type, issuer, subject }),
  Memos: [memo('control', { action: 'revoke', reason: 'demo reset' })],
});
