import * as v from 'valibot';
import type { RpcClient } from 'xrp-dev/client';
import { compareDecimal, type Decimal, formatDecimal, parseDecimal, sendLimit } from './decimal.ts';
import type { Asset } from './tokens.ts';

// The ledger's own path quote is the only price source; the send limit adds 1% on top.
export const slippageMax = (quoteDrops: bigint): bigint => (quoteDrops * 101n + 99n) / 100n;

// An XRP source is a drops string; a token source is an object naming its currency and issuer.
const PathAlternative = v.object({
  paths_computed: v.optional(v.array(v.array(v.unknown()))),
  source_amount: v.union([
    v.string(),
    v.object({ currency: v.string(), issuer: v.optional(v.string()), value: v.string() }),
  ]),
});

const PathFindAnswer = v.object({ alternatives: v.optional(v.array(PathAlternative)) });

type Alternative = v.InferOutput<typeof PathAlternative>;
type Paths = ReadonlyArray<ReadonlyArray<unknown>>;

export type Conversion = {
  // What the donor pays, in the source asset.
  cost: Decimal;
  // The most the donor signs for; the ledger refuses the payment above it.
  max: Decimal;
  // Payment `Paths` of the cheapest alternative; omitted when the default path is the one the ledger found.
  paths: Paths | undefined;
  sendMax: string | { currency: string; issuer: string; value: string };
};

const sourceText = (source: Asset, amount: Alternative['source_amount']): string | null => {
  if (!('issuer' in source)) {
    return typeof amount === 'string' ? amount : null;
  }

  return typeof amount === 'object' &&
    amount.currency === source.currency &&
    (amount.issuer ?? source.issuer) === source.issuer
    ? amount.value
    : null;
};

const cheapest = (source: Asset, alternatives: ReadonlyArray<Alternative>) => {
  let best: { cost: Decimal; paths: Paths | undefined } | null = null;

  for (const { paths_computed, source_amount } of alternatives) {
    const text = sourceText(source, source_amount);
    const cost = text === null ? null : parseDecimal(text);

    if (cost !== null && (best === null || compareDecimal(cost, best.cost) < 0)) {
      best = { cost, paths: paths_computed };
    }
  }

  return best;
};

const conversionOf = (
  source: Asset,
  { cost, paths }: { cost: Decimal; paths: Paths | undefined },
): Conversion => {
  const route = paths?.length ? paths : undefined;

  if (!('issuer' in source)) {
    const drops = slippageMax(cost.digits);

    return { cost, max: { digits: drops, scale: 0 }, paths: route, sendMax: drops.toString() };
  }

  const max = sendLimit(cost);

  return {
    cost,
    max,
    paths: route,
    sendMax: { currency: source.currency, issuer: source.issuer, value: formatDecimal(max) },
  };
};

export const quotePayment = async (
  client: Pick<RpcClient, 'request'>,
  {
    destination,
    destinationAmount,
    source,
    sourceAsset,
  }: {
    destination: string;
    destinationAmount: string | { currency: string; issuer: string; value: string };
    source: string;
    sourceAsset: Asset;
  },
): Promise<Conversion | null> => {
  const result = v.parse(
    PathFindAnswer,
    await client.request('ripple_path_find', {
      destination_account: destination,
      destination_amount: destinationAmount,
      source_account: source,
      source_currencies: [sourceAsset],
    }),
  );

  const best = cheapest(sourceAsset, result.alternatives ?? []);

  return best === null ? null : conversionOf(sourceAsset, best);
};
