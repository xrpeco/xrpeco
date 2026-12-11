import { fbs } from 'fbtee';
import * as v from 'valibot';
import { FetchError, fetch as fetchRoute } from 'void/client';
import { NETWORK_PRESETS } from 'xrp-dev/client';
import { errorBody } from '../../lib/formatError.ts';
import type { EscrowGrantStatus, LedgerGrant } from '../engine.ts';
import type { postBody } from '../requests.ts';

// What the /relief page shows and sends, apart from the page's own state: labels, countdowns, the claim codes kept in
// this browser and the staff action call with its error texts.

export const STATUS_CLASS: Record<EscrowGrantStatus, string> = {
  claimed: 'badge badge-soft badge-success badge-sm whitespace-nowrap',
  escrowed: 'badge badge-soft badge-primary badge-sm whitespace-nowrap',
  expired_ready: 'badge badge-soft badge-warning badge-sm whitespace-nowrap',
  reclaimed: 'badge badge-ghost badge-sm whitespace-nowrap',
};

/**
 * For a relief `<table>`: below `sm` each row stacks into a card, the header row hides, and a cell shows its column
 * name from its `data-label` above the value. A 390 px phone otherwise scrolls most columns out of sight.
 */
export const STACKED_TABLE = [
  'max-sm:[&_thead]:hidden',
  'max-sm:[&_tr]:block',
  'max-sm:[&_tr]:py-1',
  'max-sm:[&_td]:block',
  'max-sm:[&_td]:min-w-0',
  'max-sm:[&_td]:py-1',
  'max-sm:[&_td]:text-left',
  'max-sm:[&_td]:before:block',
  'max-sm:[&_td]:before:font-sans',
  'max-sm:[&_td]:before:text-[11px]',
  'max-sm:[&_td]:before:font-normal',
  'max-sm:[&_td]:before:text-base-content/70',
  'max-sm:[&_td]:before:content-[attr(data-label)]',
].join(' ');

export const statusLabel = (status: EscrowGrantStatus) =>
  ({
    claimed: fbs('Paid out (EscrowFinish)', 'Relief escrow monitor: status, household claimed'),
    escrowed: fbs('Held until deadline (Escrow)', 'Relief escrow monitor: status, still locked'),
    expired_ready: fbs(
      'Expired, can be returned',
      'Relief escrow monitor: status, expired and not yet cancelled',
    ),
    reclaimed: fbs(
      'Returned to the donor (EscrowCancel)',
      'Relief escrow monitor: status, returned to the donor',
    ),
  })[status];

export const DAY_SECONDS = 86_400;

// A full term runs for days and the scenario's for seconds, so each is shown in its own unit.
export const formatTerm = (seconds: number) =>
  seconds >= DAY_SECONDS
    ? fbs(
        [fbs.param('days', Math.round(seconds / DAY_SECONDS)), 'd'],
        'Relief escrow term in days; param is the day count',
      )
    : fbs(
        [fbs.param('seconds', seconds), 's'],
        'Relief escrow term in seconds; param is the second count',
      );

export const formatCountdown = (remainingSec: number) => {
  if (remainingSec <= 0) {
    return fbs('00:00 (expired)', 'Relief escrow monitor: countdown once the escrow expired');
  }

  if (remainingSec >= DAY_SECONDS) {
    const hours = Math.floor((remainingSec % DAY_SECONDS) / 3600);

    return `${Math.floor(remainingSec / DAY_SECONDS)}d ${String(hours).padStart(2, '0')}h`;
  }

  const mins = Math.floor(remainingSec / 60);
  const secs = remainingSec % 60;

  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
};

export const explorerTx = (hash: string) =>
  `${NETWORK_PRESETS['xrpl:testnet'].explorer}/transactions/${hash}`;

export const LEDGER_POLL_MS = 5000;

// The claim code (fulfillment) is kept in this browser for one-tap claims. The server derives it from its secret and the
// escrow, so staff can fetch it again on another device ("Fetch the claim code").
export const CLAIM_CODES_KEY = 'xrp.eco/relief/claim-codes';

export const readClaimCodes = (): Record<string, string> => {
  try {
    const parsed = v.safeParse(
      v.record(v.string(), v.string()),
      JSON.parse(localStorage.getItem(CLAIM_CODES_KEY) ?? '{}'),
    );

    return parsed.success ? parsed.output : {};
  } catch {
    return {};
  }
};

export type LedgerView = {
  /** False when a donor has older history than the server read: older claimed and returned grants are missing. */
  complete: boolean;
  configured: boolean;
  grants: Array<LedgerGrant>;
  /** The last validated ledger's close time (Unix s); null when it could not be read. */
  ledgerCloseUnix: number | null;
  /** Resident report counts per zone id; shown only, nothing pays by them. Null when they could not be read. */
  reports: Record<string, number> | null;
};

const actionError = (code: string | undefined, status: number, action?: ReliefAction['action']) => {
  if (status === 401) {
    return action === 'code'
      ? fbs(
          'Sign in as relief staff to fetch a claim code.',
          'Relief error: fetching a claim code needs a signed-in staff account',
        )
      : fbs(
          'Sign in to set up escrows: only signed-in staff can lock donor money.',
          'Relief error: escrow setup needs a signed-in account',
        );
  }
  if (status === 403 && (code === undefined || code === 'staff_only')) {
    return fbs(
      'Only relief staff can do this. Ask an operator to mark this account as staff.',
      'Relief error: the signed-in account is not relief staff',
    );
  }

  switch (code) {
    case 'credential_required':
      return fbs(
        'Issue the eligibility credential first (step 1). The app checks it on the ledger before any donor signs.',
        'Relief error: escrow refused until the household accepted its credential',
      );
    case 'both_credentials_required':
      return fbs(
        'Issue both eligibility credentials first: this disaster’s and the aftershock’s. The app checks them on the ledger before the pool signs.',
        'Relief error: repeat-disaster top-up refused until the household holds both credentials',
      );
    case 'already_open':
      return fbs(
        'This household already has open escrows. Claim them, or let them expire and return.',
        'Relief error: one open grant per household',
      );
    case 'no_code':
      return fbs(
        'This escrow’s claim code was random and lives only in the browser that made it.',
        'Relief error: the claim code of an older escrow cannot be worked out again',
      );
    case 'already_paid':
      return fbs(
        'This household already received a grant in this disaster. To send another, tick “Pay again”: it stays on the ledger as a second grant to the same resident.',
        'Relief error: one payout per resident and disaster unless staff ask for a repeat',
      );
    case 'history_unread':
      return fbs(
        'The donors’ history is too long to check for an open grant, so nothing was locked. Try again later.',
        'Relief error: donor history too long to check the one-open-grant rule',
      );
    case 'not_claimable':
      return fbs(
        'This escrow cannot be claimed now: it was already claimed, its deadline has passed, or the deadline is less than 10 seconds away, too close for the ledger to accept a claim in time.',
        'Relief error: escrow cannot be claimed any more',
      );
    case 'not_expired':
      return fbs(
        'The ledger has no expired escrow to return yet, or it was already returned. Try again in a few seconds.',
        'Relief error: return refused because the ledger shows no escrow past its CancelAfter',
      );
    case 'cancel_busy':
      return fbs(
        'Someone is returning the expired escrows right now. Watch the list update.',
        'Relief error: another return of expired escrows is running at this moment',
      );
    case 'proxy_busy':
    case 'escrow_busy':
      return fbs(
        'Another relief action is running right now. Wait a moment and try again.',
        'Relief error: another relief action holds the same lock',
      );
    case 'proxy_limit':
      return fbs(
        'The municipality has accredited as many proxies as it allows. Use the demo proxy, or wait until an accreditation ends.',
        'Relief error: the issuer reached its limit of accredited proxies',
      );
    case 'proxy_not_funded':
      return fbs(
        'That proxy account is not on the ledger yet. Fund it with test XRP first (Get test XRP on the wallet page).',
        'Relief error: the proxy account to accredit does not exist on the ledger',
      );
    case 'no_proxy_needed':
      return fbs(
        'This household claims for itself, so it needs no proxy.',
        'Relief error: proxy accreditation refused for a household that does not need one',
      );
    case 'not_a_proxy':
      return fbs(
        'That account holds no proxy credential from the municipality, so there is nothing to revoke.',
        'Relief error: revoking a proxy that holds no ECO_DAIRI credential',
      );
    case 'not_eligible':
      return fbs(
        'The published rules give this household nothing in this disaster, so nothing was issued.',
        'Relief error: the household is not eligible under the published rules',
      );
    case 'unknown_household':
      return fbs(
        'This household is not in the demo list. Reload the page and pick one again.',
        'Relief error: unknown sample household id',
      );
    case 'not_configured':
      return fbs(
        'This server has no relief demo accounts (RELIEF_DEMO_SEED), so nothing can be sent.',
        'Relief error: demo accounts missing on the server',
      );
    default:
      return fbs(
        'The relief action could not be completed. Reload the page and try again.',
        'Relief error: unexpected refusal from the server',
      );
  }
};

type ReliefAction = v.InferInput<typeof postBody>;

// The route's success shapes are typed by Void; a non-2xx answer throws a FetchError whose body names the refusal.
export const postAction = async (body: ReliefAction) => {
  try {
    return await fetchRoute('/api/relief-ledger', { body, method: 'POST' });
  } catch (error) {
    if (error instanceof FetchError) {
      const parsed = v.safeParse(errorBody, error.data);

      throw new Error(
        actionError(
          parsed.success ? parsed.output.error : undefined,
          error.status ?? 0,
          body.action,
        ),
        { cause: error },
      );
    }

    throw error;
  }
};
