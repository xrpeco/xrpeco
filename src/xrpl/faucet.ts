import { NETWORK_PRESETS, type RpcClient } from 'xrp-dev/client';
import { sha256 } from 'xrp-dev/crypto';
import { bytesToHex } from 'xrp-dev/crypto';
import { rateLimitKey } from '../lib/rateLimitKey.ts';
import { readAccount, spendable } from './account.ts';
import { utf8 } from './hex.ts';
import { isSequenceContention, type SignAll, signAndSubmitAll } from './send.ts';

export const fundFromPublicFaucet = async (
  address: string,
  xrpAmount: string,
  usageContext: string,
) => {
  const { faucet } = NETWORK_PRESETS['xrpl:testnet'];

  if (!faucet) {
    throw new Error('The testnet preset has no public faucet URL.');
  }

  const response = await fetch(faucet, {
    body: JSON.stringify({ destination: address, usageContext, userAgent: 'xrp.eco', xrpAmount }),
    headers: { 'content-type': 'application/json' },
    method: 'POST',
    signal: AbortSignal.timeout(8000),
  });

  if (!response.ok) {
    throw new Error(`The public testnet faucet refused the request with HTTP ${response.status}.`);
  }
};

// Enough for the 1 XRP reserve, a batch of offline Tickets and a few donations.
const DRIP_DROPS = 25_000_000n;

/**
 * A wallet at or above this needs no test XRP: it covers the 1 XRP reserve, 5 offline Tickets (1 XRP) and several
 * donations. Below it, one drip still leaves the wallet under 35 XRP.
 */
const FUNDED_DROPS = 10_000_000n;

const isFunded = (balance: bigint) => balance >= FUNDED_DROPS;

/** Below this the distribution account refills from the public faucet instead of paying. */
export const REFILL_BELOW = DRIP_DROPS * 2n;

// Salted with a server secret so the stored value cannot be matched back to an IP address. An IPv6 client counts by
// its /64, as the rate limiter does (middleware/03.limits.ts), so one prefix cannot take the whole daily allowance.
export const clientKey = (secret: string, ip: string | undefined) =>
  ip ? bytesToHex(sha256(utf8(`${secret}\n${rateLimitKey(ip)}`))).slice(0, 32) : null;

export const DAILY_DRIPS = 200;

// An evacuation centre or an event venue shares one address among many people, so the cap stays loose.
export const IP_DRIPS = 20;

export const resolveIpDrips = (raw: string | undefined): number => {
  if (!raw) {
    return IP_DRIPS;
  }
  const parsed = Number.parseInt(raw.trim(), 10);
  if (!Number.isFinite(parsed) || parsed < 1) {
    return IP_DRIPS;
  }
  return Math.min(parsed, DAILY_DRIPS);
};

type DripInput = {
  alreadyGranted: boolean;
  /** `null` when the account does not exist on the ledger yet. */
  destinationBalance: bigint | null;
  /** `null` when the client address is unknown (local development). */
  dripsFromIpToday: number | null;
  dripsToday: number;
  ipDrips?: number;
};

type DripDecision =
  | { ok: true }
  | { ok: false; reason: 'already_granted' | 'already_funded' | 'daily_cap' | 'ip_cap' };

export const dripDecision = ({
  alreadyGranted,
  destinationBalance,
  dripsFromIpToday,
  dripsToday,
  ipDrips = IP_DRIPS,
}: DripInput): DripDecision => {
  if (alreadyGranted) {
    return { ok: false, reason: 'already_granted' };
  }

  if (destinationBalance !== null && isFunded(destinationBalance)) {
    return { ok: false, reason: 'already_funded' };
  }

  if (dripsFromIpToday !== null && dripsFromIpToday >= ipDrips) {
    return { ok: false, reason: 'ip_cap' };
  }

  return dripsToday >= DAILY_DRIPS ? { ok: false, reason: 'daily_cap' } : { ok: true };
};

type Distributor = { address: string; sign: SignAll };

export type Grant = { hash: string; status: 'sent' } | { status: 'refilling' };

let refillInFlight: Promise<void> | null = null;

const runRefillOnce = (refill: () => Promise<void>) => {
  if (!refillInFlight) {
    refillInFlight = refill().finally(() => {
      refillInFlight = null;
    });
  }

  return refillInFlight;
};

/**
 * Pays a drip from xrpeco's own testnet account, so the public faucet is hit once per refill instead of once per
 * new wallet. When short, it refills from the public faucet, waits briefly for the refill to settle on the ledger,
 * and pays right away if funded; only if the refill is still pending does it answer `refilling`.
 */
export const grantTestXrp = async (
  client: RpcClient,
  {
    destination,
    distributor,
    refill,
    refillPollMs = 1500,
    refillWaitAttempts = 10,
  }: {
    destination: string;
    distributor: Distributor;
    refill: () => Promise<void>;
    refillPollMs?: number;
    refillWaitAttempts?: number;
  },
): Promise<Grant> => {
  if (spendable(await readAccount(client, distributor.address)) < REFILL_BELOW) {
    await runRefillOnce(refill);

    let ready = spendable(await readAccount(client, distributor.address)) >= REFILL_BELOW;

    for (let attempt = 0; !ready && attempt < refillWaitAttempts; attempt++) {
      if (refillPollMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, refillPollMs));
      }

      ready = spendable(await readAccount(client, distributor.address)) >= REFILL_BELOW;
    }

    if (!ready) {
      return { status: 'refilling' };
    }
  }

  const tx = {
    Account: distributor.address,
    Amount: String(DRIP_DROPS),
    Destination: destination,
    TransactionType: 'Payment',
  };

  // Concurrent drips from the same account can race on Sequence; retry once with a fresh autofill.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const [result] = await signAndSubmitAll(client, [tx], {
        confirmMainnet: false,
        sign: distributor.sign,
      });

      return { hash: result.hash, status: 'sent' };
    } catch (error) {
      if (attempt === 0 && error instanceof Error && isSequenceContention(error)) {
        continue;
      }

      throw error;
    }
  }

  throw new Error('Faucet submission failed.');
};
