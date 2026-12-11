import type { BookCampaign, Crane, Stamp } from '../hanko/hanko.ts';
import { compareDecimal, type Decimal } from '../xrpl/decimal.ts';
import type { Flow } from '../xrpl/ledger.ts';
import { parseXrp } from '../xrpl/network.ts';
import { isOfficialRlusd, lineTakes, parseRlusd } from '../xrpl/rlusd.ts';
import type { Conversion } from '../xrpl/rlusdQuote.ts';
import type { Asset } from '../xrpl/tokens.ts';

// The ledger's trust line record, or null when the account has no line. Undefined means not loaded yet.
type Line = Parameters<typeof lineTakes>[0];

// Kept back from the spendable balance for the transaction fee.
const FEE_ALLOWANCE_DROPS = 100n;

// What the box receives: RLUSD when its trust line takes it, else XRP.
export type Target = 'RLUSD' | 'XRP';

type PricingInputs = {
  amount: string;
  boxLine: Line | undefined;
  currency: Target;
  // The official RLUSD issuer for this network; null when the network has none.
  issuer: string | null;
  payWith: Asset;
};

export type DonationInputs = PricingInputs & {
  // Spendable XRP in drops; capacity when the donor pays with XRP. Null while loading.
  available: bigint | null;
  // Balance of a token the donor pays with, other than official RLUSD. Null while loading.
  balance: Decimal | null;
  // The donor's own official RLUSD trust line: null when they have none, undefined while loading.
  donorLine: Line | undefined;
  // Conversion of the payment into the box's asset: null when no route exists, undefined while loading.
  quote: Conversion | null | undefined;
};

export type DonationPlan = {
  // Most of the source asset the donor can spend; null while loading.
  capacity: Decimal | null;
  boxFull: boolean;
  boxNotice: 'no-trust-line' | 'blocked' | null;
  boxTakesAny: boolean;
  // The ledger's price for the payment, when it converts; signed as SendMax and Paths.
  conversion: Conversion | null;
  // True unless the donor pays exactly what the box receives: XRP for XRP, or official RLUSD for RLUSD.
  converted: boolean;
  drops: bigint | null;
  maxSendable: bigint | null;
  micro: bigint | null;
  // The donor has no official RLUSD trust line, so they cannot pay in RLUSD.
  hasOwnLine: boolean;
  hasPath: boolean;
  rlusd: boolean;
  sendBlocked: boolean;
  tooMuch: boolean;
};

type GiftSubmission =
  | { conversion: Conversion | null; drops: bigint; kind: 'xrp' }
  | { conversion: Conversion | null; issuer: string; kind: 'rlusd'; micro: bigint };

const takesRlusd = (boxLine: Line | undefined): boolean =>
  boxLine !== undefined && lineTakes(boxLine, 1n);

const isXrp = (asset: Asset): asset is { currency: 'XRP' } => !('issuer' in asset);

// Plain means the box receives exactly what the donor pays: XRP for XRP, official RLUSD for RLUSD.
const route = (input: PricingInputs) => {
  const rlusd = input.currency === 'RLUSD' && takesRlusd(input.boxLine);
  const plain = isXrp(input.payWith)
    ? !rlusd
    : rlusd && isOfficialRlusd(input.payWith, input.issuer);

  return { converted: !plain, rlusd };
};

// The amount the ledger prices for a converted payment, null when the payment is plain.
export const quoteTarget = (input: PricingInputs): { amount: bigint; currency: Target } | null => {
  const { converted, rlusd } = route(input);

  if (!converted) {
    return null;
  }

  if (rlusd) {
    const micro = parseRlusd(input.amount);

    return micro === null ? null : { amount: micro, currency: 'RLUSD' };
  }

  const drops = parseXrp(input.amount);

  return drops === null ? null : { amount: drops, currency: 'XRP' };
};

const maxSendableDrops = (available: bigint | null): bigint | null => {
  if (available === null) {
    return null;
  }

  return available > FEE_ALLOWANCE_DROPS ? available - FEE_ALLOWANCE_DROPS : 0n;
};

// The donor's own RLUSD line caps what they can pay; a frozen line pays nothing.
const ownRlusdCapacity = (line: Line | undefined): Decimal | null => {
  if (line === undefined) {
    return null;
  }

  if (line === null) {
    return { digits: 0n, scale: 6 };
  }

  return { digits: line.frozen ? 0n : line.balance, scale: 6 };
};

export const donationPlan = (input: DonationInputs): DonationPlan => {
  const { amount, available, balance, boxLine, donorLine, payWith, quote } = input;
  const boxTakesAny = takesRlusd(boxLine);
  const { converted, rlusd } = route(input);
  const micro = rlusd ? parseRlusd(amount) : null;
  const drops = parseXrp(amount);
  const maxSendable = maxSendableDrops(available);
  const conversion = converted && quote ? quote : null;
  const ownRlusd = !isXrp(payWith) && isOfficialRlusd(payWith, input.issuer);

  // What the donor gives up: the signed cap when converting, else the amount the box receives.
  const cost: Decimal | null = converted
    ? (conversion?.max ?? null)
    : rlusd
      ? micro === null
        ? null
        : { digits: micro, scale: 6 }
      : drops === null
        ? null
        : { digits: drops, scale: 0 };
  const capacity: Decimal | null = isXrp(payWith)
    ? maxSendable === null
      ? null
      : { digits: maxSendable, scale: 0 }
    : ownRlusd
      ? ownRlusdCapacity(donorLine)
      : balance;
  const tooMuch = cost !== null && capacity !== null && compareDecimal(cost, capacity) > 0;

  // Nothing to sign yet: no usable amount, a balance still loading, no RLUSD line, or a conversion not priced.
  const sendBlocked =
    (rlusd ? micro === null : drops === null) ||
    (!isXrp(payWith) && capacity === null) ||
    (ownRlusd && donorLine === null) ||
    (converted && conversion === null);

  let boxNotice: DonationPlan['boxNotice'] = null;

  if (boxLine !== undefined && !boxTakesAny) {
    boxNotice = boxLine === null ? 'no-trust-line' : 'blocked';
  }

  return {
    boxFull: rlusd && micro !== null && boxLine !== undefined && !lineTakes(boxLine, micro),
    boxNotice,
    boxTakesAny,
    capacity,
    conversion,
    converted,
    drops,
    maxSendable,
    micro,
    hasOwnLine: !ownRlusd || donorLine !== null,
    hasPath: !converted || quote !== null,
    rlusd,
    sendBlocked,
    tooMuch,
  };
};

// Null when the form must not send: the same checks as the disabled submit button, for the call itself.
export const giftSubmission = (
  plan: DonationPlan,
  issuer: string | null,
): GiftSubmission | null => {
  if (plan.sendBlocked) {
    return null;
  }

  if (plan.rlusd) {
    return issuer !== null && plan.micro !== null
      ? { conversion: plan.conversion, issuer, kind: 'rlusd', micro: plan.micro }
      : null;
  }

  return plan.drops === null
    ? null
    : { conversion: plan.conversion, drops: plan.drops, kind: 'xrp' };
};

// The visitor's page in their hanko book for this box, with the gift just sent as its newest crane.
export const stampOf = (campaign: BookCampaign, mine: ReadonlyArray<Flow>, gift: Crane): Stamp => {
  const earlier = mine
    .flatMap(({ closedAt, drops, hash }) =>
      hash === gift.hash ? [] : [{ date: closedAt, drops, hash }],
    )
    .sort((a, b) => (a.date ?? 0) - (b.date ?? 0));

  const cranes: Stamp['cranes'] = earlier[0] ? [earlier[0], ...earlier.slice(1), gift] : [gift];

  return {
    campaign,
    count: cranes.length,
    cranes,
    drops: cranes.reduce((total, crane) => total + crane.drops, 0n),
    first: cranes[0],
  };
};
