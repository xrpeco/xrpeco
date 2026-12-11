import * as v from 'valibot';
import type { RpcClient } from 'xrp-dev/client';
import type { TxJson } from 'xrp-dev/codec';
import { RELIEF_SCENARIO } from '../demo/scenario.ts';
import { saveOutbox } from '../lib/outbox.ts';
import { storedAtom } from '../lib/storage.ts';
import { readObjects } from '../xrpl/account.ts';
import { conditionOfFulfillment } from '../xrpl/condition.ts';
import { CREDENTIALS, readCredential } from '../xrpl/credential.ts';
import { cancelDate, escrowFinishTx, finishFee, readEscrows, type Escrow } from '../xrpl/escrow.ts';
import { memo, withMeaning } from '../xrpl/meaning.ts';
import { rippleDate } from '../xrpl/rippleTime.ts';
import type { LedgerGrant } from './engine.ts';

// A proxy with no signal claims for a household like this: while online it reserves Tickets on its own account
// (ticketCreateTx, as /pay does) and prepares the claim (prepareOfflineClaim: the escrow and the index of its accepted
// ECO_DAIRI credential); offline it signs this EscrowFinish on its own device and shows it as a QR; whoever has signal
// scans it on /receive and submits it. The signature covers every field, so the relayer can change nothing. The
// proxy's key never leaves its device.

const preauth = v.object({
  AuthorizeCredentials: v.array(
    v.object({ Credential: v.object({ CredentialType: v.string(), Issuer: v.string() }) }),
  ),
});

type ProxyCredential = { expiresAt?: number; id: string };

/**
 * The proxy's accepted ECO_DAIRI credential that `household` lets claim for it (its DepositPreauth names the
 * issuer), to keep for signing offline; null when it holds none. Keeps its expiration (Unix ms) when set so
 * offline signing will not burn a Ticket on an expired credential.
 */
const readProxyCredential = async (
  client: RpcClient,
  proxy: string,
  household: string,
): Promise<ProxyCredential | null> => {
  const issuers = (await readObjects(client, household, 'deposit_preauth')).flatMap((entry) => {
    const parsed = v.safeParse(preauth, entry);

    return parsed.success
      ? parsed.output.AuthorizeCredentials.flatMap(({ Credential }) =>
          Credential.CredentialType === CREDENTIALS.DAIRI ? [Credential.Issuer] : [],
        )
      : [];
  });

  let expiringSoon: ProxyCredential | null = null;

  for (const issuer of issuers) {
    const credential = await readCredential(client, { issuer, kind: 'DAIRI', subject: proxy });

    if (credential?.accepted && !credential.expired) {
      const expiresAt =
        credential.Expiration === undefined
          ? undefined
          : rippleDate(credential.Expiration).getTime();
      const found: ProxyCredential = { expiresAt, id: credential.index };

      if ((expiresAt ?? Infinity) > Date.now() + RELAY_MARGIN_MS) {
        return found;
      }

      expiringSoon ??= found;
    }
  }

  return expiringSoon;
};

const preparedClaim = v.object({
  amount: v.string(),
  // Milliseconds since the Unix epoch; absent for an escrow without CancelAfter, and for claims saved before it was kept.
  cancelAfter: v.optional(v.number()),
  condition: v.string(),
  // Milliseconds since the Unix epoch; absent when ECO_DAIRI has no Expiration, or for older saved claims.
  credentialExpiresAt: v.optional(v.number()),
  credentialId: v.string(),
  fulfillment: v.string(),
  household: v.string(),
  owner: v.string(),
  proxy: v.string(),
  sequence: v.number(),
});

/** A claim checked online and kept on this device, so it can be signed with no signal. */
type PreparedClaim = v.InferOutput<typeof preparedClaim>;

const PREPARED_KEY = 'eco:relief-claims';

export const preparedClaimsAtom = storedAtom<Array<PreparedClaim>>(
  PREPARED_KEY,
  v.array(preparedClaim),
  [],
);

export const savePreparedClaims = (claims: ReadonlyArray<PreparedClaim>) =>
  saveOutbox(PREPARED_KEY, claims);

// A claim reaches the ledger only once someone relays it, and the ledger's close time lags this clock by a few
// seconds. 30 s, not minutes: the scenario's grants run for 60 to 180 s; for real ones (days) it does not matter.
const RELAY_MARGIN_MS = 30_000;

/** Why a prepared claim can no longer be signed offline, or null when it is still inside its relay margin. */
export const claimExpiry = (
  claim: PreparedClaim,
  nowMs: number,
): 'credential' | 'escrow' | null => {
  if (
    claim.credentialExpiresAt !== undefined &&
    claim.credentialExpiresAt <= nowMs + RELAY_MARGIN_MS
  ) {
    return 'credential';
  }

  if (claim.cancelAfter !== undefined && claim.cancelAfter <= nowMs + RELAY_MARGIN_MS) {
    return 'escrow';
  }

  return null;
};

/** A claim kept for days can outlive its escrow or ECO_DAIRI credential; signing it then spends a Ticket on a tx the ledger refuses. */
export const isClaimExpired = (claim: PreparedClaim, nowMs: number) =>
  claimExpiry(claim, nowMs) !== null;

export type PrepareProblem =
  | 'bad_code'
  | 'credential_expiring'
  | 'expired'
  | 'no_credential'
  | 'no_escrow';

/** Finds the household's escrow the claim code opens, and the credential the proxy will name; online only. */
export const prepareOfflineClaim = async (
  client: RpcClient,
  { fulfillment, household, proxy }: { fulfillment: string; household: string; proxy: string },
): Promise<
  | { claim: Omit<PreparedClaim, 'amount'>; escrow: Escrow; ok: true }
  | { ok: false; problem: PrepareProblem }
> => {
  const code = fulfillment.trim().toUpperCase();

  if (!/^A0228020[0-9A-F]{64}$/.test(code)) {
    return { ok: false, problem: 'bad_code' };
  }

  const condition = conditionOfFulfillment(code);

  const [escrow] = await readEscrows(
    client,
    household,
    (entry) => entry.Condition === condition && entry.Destination === household,
  );

  if (!escrow) {
    return { ok: false, problem: 'no_escrow' };
  }

  const cancelAfterMs = cancelDate(escrow)?.getTime();

  if ((cancelAfterMs ?? Infinity) <= Date.now() + RELAY_MARGIN_MS) {
    return { ok: false, problem: 'expired' };
  }

  const credential = await readProxyCredential(client, proxy, household);

  if (!credential) {
    return { ok: false, problem: 'no_credential' };
  }

  if ((credential.expiresAt ?? Infinity) <= Date.now() + RELAY_MARGIN_MS) {
    return { ok: false, problem: 'credential_expiring' };
  }

  const claim: Omit<PreparedClaim, 'amount'> = {
    cancelAfter: cancelAfterMs,
    condition,
    credentialId: credential.id,
    fulfillment: code,
    household,
    owner: escrow.Account,
    proxy,
    sequence: escrow.sequence,
  };

  if (credential.expiresAt !== undefined) {
    claim.credentialExpiresAt = credential.expiresAt;
  }

  return { claim, escrow, ok: true };
};

/** `congested`: the proxy expects a busy ledger and pays 28 drops a base fee instead of 15 (980 drops, under the relay's cap). */
export const buildOfflineClaim = ({
  congested = false,
  credentialId,
  fulfillment,
  grant,
  proxy,
  ticket,
}: {
  congested?: boolean;
  credentialId: string;
  fulfillment: string;
  grant: Pick<LedgerGrant, 'condition' | 'owner' | 'sequence'>;
  proxy: string;
  ticket: number;
}): TxJson => {
  if (!grant.condition) {
    throw new Error('This grant has no claim condition, so it cannot be claimed offline.');
  }

  return withMeaning({
    ...escrowFinishTx(
      proxy,
      { Account: grant.owner, Condition: grant.condition, sequence: grant.sequence },
      fulfillment,
      { credentialId, ticket },
    ),
    Fee: finishFee(fulfillment, congested ? 28n : 15n),
    Memos: [
      memo('release', { credential: 'ECO_DAIRI', event: RELIEF_SCENARIO.eventCode, offline: true }),
    ],
  });
};
