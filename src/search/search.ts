import * as v from 'valibot';
import type { CampaignKind } from '../../db/schema.ts';
import { CURATED } from '../directory/curated.ts';
import { PREFECTURES, type Prefecture } from '../lib/prefectures.ts';

// Only what someone chose to make public: a donation box (its organizer registered it), an account whose own
// domain or a box's shop credential vouches for it, and the hand-checked directory. People who report safety,
// post or give are never results, even when the query is their address.
export const publicAccountResult = v.object({
  address: v.string(),
  domain: v.nullable(v.string()),
  kind: v.literal('account'),
  vouchedBy: v.array(v.object({ id: v.string(), title: v.string() })),
});

const searchResult = v.variant('kind', [
  v.object({ kind: v.literal('area'), prefecture: v.picklist(PREFECTURES) }),
  v.object({
    account: v.string(),
    boxKind: v.picklist(['RELIEF', 'SONAE'] as const satisfies ReadonlyArray<CampaignKind>),
    id: v.string(),
    kind: v.literal('box'),
    place: v.nullable(v.string()),
    prefecture: v.nullable(v.picklist(PREFECTURES)),
    title: v.string(),
  }),
  publicAccountResult,
  v.object({
    address: v.optional(v.string()),
    category: v.picklist(['donation', 'merchant', 'payment-service']),
    country: v.string(),
    kind: v.literal('listed'),
    name: v.string(),
    source: v.string(),
    tag: v.optional(v.number()),
  }),
]);

export type SearchResult = v.InferOutput<typeof searchResult>;

export const searchAnswer = v.object({ results: v.array(searchResult) });

export const QUERY_MAX = 60;

/** "熊本" finds 熊本県; "京都" finds 京都府 (and not 東京都, which only contains it). */
export const prefecturesMatching = (query: string): Array<Prefecture> =>
  PREFECTURES.filter((name) => name.startsWith(query));

// An entry that takes XRP directly is also found by its address.
export const curatedMatching = (query: string): Array<SearchResult> => {
  const needle = query.toLowerCase();

  return CURATED.filter(
    (entry) =>
      entry.xrp?.address === query ||
      [entry.name, entry.description].some((text) => text.toLowerCase().includes(needle)),
  ).map(({ category, country, name, source, xrp }) => {
    const result: Extract<SearchResult, { kind: 'listed' }> = {
      category,
      country,
      kind: 'listed',
      name,
      source,
    };

    if (xrp) {
      result.address = xrp.address;

      if (xrp.tag !== undefined) {
        result.tag = xrp.tag;
      }
    }

    return result;
  });
};
