import { fbs } from 'fbtee';
import { useState } from 'react';
import { FetchError } from 'void/client';
import { SimulationError } from '../../xrpl/destination.ts';
import { trustSetRlusdTx } from '../../xrpl/escrow.ts';
import type { useSend } from '../../xrpl/send.ts';
import type { useWallet } from '../../xrpl/walletStore.ts';
import { buildReclaimTx, type EligibilityResult, type LedgerGrant } from '../engine.ts';
import { type ReturnFailure, returnFailure } from '../escrowRowAction.ts';
import type { Household } from '../types.ts';
import { CLAIM_CODES_KEY, postAction, readClaimCodes } from './reliefView.ts';

/**
 * The last return pressed in the monitor. A row's "Return it with my wallet": the hash it closed with, or why it did
 * not return the money. "Ask the keeper": waiting for the server, the hashes it sent, nothing due yet, or an error.
 */
export type ReturnOutcome =
  | { hash: string; label: string }
  | { detail: string; failure: ReturnFailure; label: string }
  | { keeper: 'pending' }
  | { hashes: Array<string>; keeper: 'sent' }
  | { keeper: 'none' }
  | { detail: string; hashes?: Array<string>; keeper: 'failed' };

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

// postAction keeps the route's refusal on `cause`: not_expired means the ledger had nothing past its deadline yet, or a
// return (the keeper's or a wallet's) already went.
const isNotYetExpired = (error: unknown) =>
  error instanceof Error &&
  error.cause instanceof FetchError &&
  (error.cause.data as { error?: unknown } | undefined)?.error === 'not_expired';

/**
 * What staff and households do on /relief: issue the credential, lock the escrows, claim, fetch a claim code, return
 * the expired ones, set the RLUSD trust line. Owns the options and results those actions show (last hashes, claim codes).
 */
export default function useReliefActions({
  again,
  evaluation,
  fullTerm,
  household,
  refreshLedger,
  rlusdIssuer,
  runSend,
  send,
  wallet,
}: {
  again: boolean;
  evaluation: EligibilityResult;
  fullTerm: boolean;
  household: Household;
  refreshLedger: () => void;
  rlusdIssuer: string;
  runSend: (task: () => Promise<void>) => void;
  send: ReturnType<typeof useSend>['send'];
  wallet: ReturnType<typeof useWallet>;
}) {
  const [issuedCredentials, setIssuedCredentials] = useState<Record<string, true>>({});

  const [claimCodes, setClaimCodes] = useState(readClaimCodes);

  const saveClaimCodes = (entries: Record<string, string>) => {
    const next = { ...readClaimCodes(), ...entries };

    localStorage.setItem(CLAIM_CODES_KEY, JSON.stringify(next));
    setClaimCodes(next);
  };

  const [lastHashes, setLastHashes] = useState<{ hashes: Array<string>; label: string } | null>(
    null,
  );

  const [lastReturn, setLastReturn] = useState<ReturnOutcome | null>(null);
  const [monitorError, setMonitorError] = useState<string | null>(null);

  const [lastTxPreview, setLastTxPreview] = useState<{ label: string; tx: unknown } | null>(null);
  const [lastTxHash, setLastTxHash] = useState<string | null>(null);
  // Bumped when the issuer's part of a credential waits for a second staff member, so the co-sign list reloads.
  const [cosignReloads, setCosignReloads] = useState(0);

  // The issuer's signature waits for a second staff member (ReliefCosign) once the issuer has a SignerList.
  const waitForSecondKey = (hashes: Array<string>) => {
    setCosignReloads((count) => count + 1);
    setLastHashes({
      hashes,
      label: fbs(
        'Signed by the server (1 of 2). The municipality account needs a second key: a different staff member approves it below.',
        'Relief: the eligibility credential waits for a second staff signature under the 2-of-3 multisig',
      ),
    });
  };

  const issueCredential = () => {
    if (!evaluation.eligible) {
      return;
    }

    void runSend(async () => {
      const {
        alreadyIssued = false,
        hashes = [],
        pending,
      } = await postAction({
        action: 'credential',
        householdId: household.id,
      });

      if (pending) {
        waitForSecondKey(hashes);

        return;
      }

      setIssuedCredentials((prev) => ({ ...prev, [household.id]: true }));
      setLastHashes({
        hashes,
        label: alreadyIssued
          ? fbs(
              'Already issued for this disaster: the ledger allows one eligibility credential per account per event, so no second one was created.',
              'Relief: the household already holds this disaster’s eligibility credential',
            )
          : `XLS-70 CredentialCreate + CredentialAccept (ECO_RISAI) → ${household.name}`,
      });
    });
  };

  // The aftershock's credential is the same step for a later event. It is not tracked in issuedCredentials, which
  // marks the disaster's step 1 button.
  const issueAftershock = () => {
    if (!evaluation.eligible) {
      return;
    }

    void runSend(async () => {
      const {
        alreadyIssued = false,
        hashes = [],
        pending,
      } = await postAction({
        action: 'aftershock',
        householdId: household.id,
      });

      if (pending) {
        waitForSecondKey(hashes);

        return;
      }

      setLastHashes({
        hashes,
        label: alreadyIssued
          ? fbs(
              'Already issued for the aftershock: the ledger allows one eligibility credential per account per event, so no second one was created.',
              'Relief: the household already holds the aftershock’s eligibility credential',
            )
          : fbs(
              [
                'XLS-70 CredentialCreate + CredentialAccept (aftershock ECO_RISAI) → ',
                fbs.param('household', household.name),
              ],
              'Relief tx preview label: the aftershock credential issued to one household',
            ),
      });
    });
  };

  // The repeat-disaster top-up: the international pool's escrow, for a household holding both credentials on the ledger.
  const createTopUp = () => {
    if (!evaluation.eligible) {
      return;
    }

    void runSend(async () => {
      const { escrows = [], failed = [] } = await postAction({
        action: 'topup',
        householdId: household.id,
      });

      saveClaimCodes(
        Object.fromEntries(escrows.map((item) => [item.createHash, item.fulfillment])),
      );
      setLastHashes({
        hashes: escrows.map((item) => item.createHash),
        label: fbs(
          'XLS-85 RLUSD TokenEscrow (repeat-disaster top-up from the international relief fund, on top of the statutory aid)',
          'Relief tx preview label: the repeat-disaster top-up escrow from the international pool',
        ),
      });
      refreshLedger();

      if (failed.some((item) => item.error === 'budget_spent')) {
        throw new Error(
          fbs(
            'The international relief fund has no budget left for this top-up.',
            'Relief error: repeat-disaster top-up refused because the pool budget is spent',
          ),
        );
      }

      if (failed.length > 0) {
        throw new Error(
          fbs(
            'The ledger refused the top-up escrow. Nothing was locked.',
            'Relief error: the ledger refused the repeat-disaster top-up escrow',
          ),
        );
      }
    });
  };

  const createEscrowsForSelected = () => {
    if (!evaluation.eligible) {
      return;
    }

    void runSend(async () => {
      const { escrows = [], failed = [] } = await postAction({
        action: 'escrow',
        again,
        fullTerm,
        householdId: household.id,
      });

      saveClaimCodes(
        Object.fromEntries(escrows.map((item) => [item.createHash, item.fulfillment])),
      );
      setLastHashes({
        hashes: escrows.map((item) => item.createHash),
        label: fbs(
          [
            'XLS-85 RLUSD TokenEscrow (',
            fbs.plural('donor layer', escrows.length, { many: 'donor layers', showCount: 'yes' }),
            ', total ',
            fbs.param('total', evaluation.totalRlusd),
            ' RLUSD)',
          ],
          'Relief tx preview label: escrows created for every donor layer, with the RLUSD total',
        ),
      });
      refreshLedger();

      if (failed.length > 0) {
        throw new Error(failed.map((item) => `${item.donorId}: ${item.error}`).join(' / '));
      }
    });
  };

  const claimGrant = (grant: LedgerGrant) => {
    const fulfillment = claimCodes[grant.createHash];

    if (!fulfillment || grant.status !== 'escrowed') {
      return;
    }

    setMonitorError(null);
    void runSend(async () => {
      try {
        const { hashes = [] } = await postAction({
          action: 'claim',
          createHash: grant.createHash,
          fulfillment,
        });

        setLastHashes({
          hashes,
          label: fbs(
            [
              'EscrowFinish (claim confirmed: ',
              fbs.param('amount', grant.lockedRlusd),
              ' RLUSD → ',
              fbs.param('household', grant.householdName),
              ')',
            ],
            'Relief tx preview label: household claims one escrow',
          ),
        });
        refreshLedger();
      } catch (error) {
        setMonitorError(errorText(error));
      }
    });
  };

  const fetchClaimCode = (grant: LedgerGrant) => {
    setMonitorError(null);
    void runSend(async () => {
      try {
        const { fulfillment } = await postAction({ action: 'code', createHash: grant.createHash });

        if (fulfillment) {
          saveClaimCodes({ [grant.createHash]: fulfillment });
        }
      } catch (error) {
        setMonitorError(errorText(error));
      }
    });
  };
  // The visitor's own passkey signs EscrowCancel; the ledger sends the RLUSD back to the donor. The keeper key is not used.
  const returnWithWallet = (grant: LedgerGrant) => {
    if (!wallet) {
      return;
    }

    void runSend(async () => {
      try {
        const { hash } = await send(buildReclaimTx(grant, wallet.address));

        setLastReturn({ hash, label: grant.householdName });
      } catch (error) {
        // A refused EscrowCancel is reported in the result code: the ledger's own word for why nothing moved.
        const result = error instanceof SimulationError ? error.result : errorText(error);
        const failure = returnFailure(result);
        setLastReturn({ detail: result, failure, label: grant.householdName });
      }

      refreshLedger();
    });
  };

  const reclaimAllExpired = () => {
    // The banner shows this press from the start, so an earlier wallet return's result never reads as its answer.
    setLastReturn({ keeper: 'pending' });

    void runSend(async () => {
      try {
        const { failed = [], hashes = [] } = await postAction({ action: 'cancel' });

        setLastReturn(
          failed.length > 0
            ? {
                detail: failed.map((item) => `${item.donorId}: ${item.error}`).join(' / '),
                hashes,
                keeper: 'failed',
              }
            : { hashes, keeper: 'sent' },
        );
      } catch (error) {
        setLastReturn(
          isNotYetExpired(error)
            ? { keeper: 'none' }
            : { detail: errorText(error), keeper: 'failed' },
        );
      }

      refreshLedger();
    });
  };

  const submitRlusdTrustLine = () => {
    if (!wallet) {
      return;
    }

    void runSend(async () => {
      const tx = trustSetRlusdTx({ account: wallet.address, issuer: rlusdIssuer });
      setLastTxPreview({ label: 'RLUSD TrustSet (Testnet)', tx });
      const result = await send(tx);
      setLastTxHash(result.hash);
    });
  };

  return {
    claimCodes,
    claimGrant,
    cosignReloads,
    createEscrowsForSelected,
    createTopUp,
    fetchClaimCode,
    issueAftershock,
    issueCredential,
    issuedCredentials,
    lastHashes,
    lastReturn,
    lastTxHash,
    lastTxPreview,
    monitorError,
    reclaimAllExpired,
    returnWithWallet,
    setLastHashes,
    setLastTxPreview,
    submitRlusdTrustLine,
  };
}
