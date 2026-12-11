import * as v from 'valibot';
import { defineHandler, defineMiddleware } from 'void';
import { db, desc, eq, inArray, or, sql } from 'void/db';
import { env } from 'void/env';
import { campaign } from '../../db/schema.ts';
import { readShopCredentials } from '../../src/directory/directory.ts';
import { D1_MAX_PARAMS, inChunks } from '../../src/lib/d1.ts';
import type { Prefecture } from '../../src/lib/prefectures.ts';
import {
  curatedMatching,
  prefecturesMatching,
  publicAccountResult,
  QUERY_MAX,
  type SearchResult,
} from '../../src/search/search.ts';
import { checkDomain } from '../../src/xrpl/domainCheck.ts';
import { classicAddress } from '../../src/xrpl/schemas.ts';
import { serverClient } from '../../src/xrpl/serverClient.ts';

const BOX_LIMIT = 20;
const ACCOUNT_CACHE_SECONDS = 600;

export const getQuery = v.object({
  q: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(QUERY_MAX)),
});

const containedIn = (column: typeof campaign.title | typeof campaign.place, needle: string) =>
  sql`instr(lower(coalesce(${column}, '')), ${needle}) > 0`;

const findBoxes = (
  query: string,
  prefectures: ReadonlyArray<Prefecture>,
  address: string | null,
) => {
  const needle = query.toLowerCase();

  return db
    .select({
      account: campaign.account,
      boxKind: campaign.kind,
      id: campaign.id,
      place: campaign.place,
      prefecture: campaign.prefecture,
      title: campaign.title,
    })
    .from(campaign)
    .where(
      address
        ? eq(campaign.account, address)
        : or(
            containedIn(campaign.title, needle),
            containedIn(campaign.place, needle),
            prefectures.length > 0 ? inArray(campaign.prefecture, prefectures) : undefined,
          ),
    )
    .orderBy(desc(campaign.createdAt), desc(campaign.id))
    .limit(BOX_LIMIT);
};

// The boxes that issued `address` a shop credential it accepted. Throws when the ledger cannot be read.
const vouchingBoxes = async (address: string) => {
  const issuers = [
    ...new Set(
      (await readShopCredentials(serverClient(env.XRPL_NETWORK), address)).flatMap((shop) =>
        shop.Subject === address ? [shop.Issuer] : [],
      ),
    ),
  ];

  // D1 binds at most 100 parameters per statement.
  return (
    await Promise.all(
      inChunks(issuers, D1_MAX_PARAMS).map((accounts) =>
        db
          .select({ id: campaign.id, title: campaign.title })
          .from(campaign)
          .where(inArray(campaign.account, accounts)),
      ),
    )
  ).flat();
};

const cachedAccount = v.array(publicAccountResult);

// An address that is not a box shows only what the ledger says it chose to publish: a domain that names it back
// (xrp-ledger.toml) or a box's shop credential. Anything else, a donor or a person, stays out of the results.
const publicAccount = async ({
  address,
  origin,
}: {
  address: string;
  origin: string;
}): Promise<Array<SearchResult>> => {
  const cache = await caches.open('search-account');
  const key = new Request(`${origin}/api/search/account/${address}`);
  const cached = await cache.match(key);

  if (cached) {
    return v.parse(cachedAccount, await cached.json());
  }

  const [domain, vouchedBy] = await Promise.all([
    checkDomain({ account: address, origin }),
    vouchingBoxes(address).catch(() => null),
  ]);

  const verifiedDomain = domain.status === 'verified' ? domain.domain : null;

  const results: Array<SearchResult> =
    verifiedDomain || (vouchedBy && vouchedBy.length > 0)
      ? [{ address, domain: verifiedDomain, kind: 'account', vouchedBy: vouchedBy ?? [] }]
      : [];

  // A failed credential read is not cached, so the next search tries the ledger again.
  if (vouchedBy) {
    await cache.put(
      key,
      Response.json(results, {
        headers: { 'cache-control': `public, max-age=${ACCOUNT_CACHE_SECONDS}` },
      }),
    );
  }

  return results;
};

// Void builds a new Response from a returned object, so a header set inside the handler is dropped. Set after it.
// Only a 200 is shared: a refused query must not be cached at the edge.
const cacheOneMinute = defineMiddleware(async (c, next) => {
  await next();

  if (c.res.ok) {
    c.header('cache-control', 'public, max-age=60');
  }
});

export const GET = defineHandler(
  cacheOneMinute,
  defineHandler.withValidator({ query: getQuery })(async (c, { query: { q } }) => {
    const address = v.is(classicAddress, q) ? q : null;
    const areas = address ? [] : prefecturesMatching(q);
    const boxes = await findBoxes(q, areas, address);

    const results: Array<SearchResult> = [
      ...areas.map((prefecture) => ({ kind: 'area' as const, prefecture })),
      ...boxes.map((box) => ({ ...box, kind: 'box' as const })),
      ...(address && boxes.length === 0
        ? await publicAccount({ address, origin: new URL(c.req.url).origin })
        : []),
      ...curatedMatching(q),
    ];

    return { results };
  }),
);
