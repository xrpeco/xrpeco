import * as v from 'valibot';
import { defineHandler } from 'void';
import { kv } from 'void/kv';
import {
  checkProxyAnpi,
  nameKey,
  proxyName,
  type StoredProxyReport,
} from '../../src/proxy/anpi.ts';
import { checkDeletion, deletionBody } from '../../src/social/deletion.ts';
import { isDeleted, markDeleted } from '../../src/social/tombstone.ts';
import { isClockAhead } from '../../src/xrpl/anpi.ts';

// One map per person (`kv.map().list()` takes no sub-prefix), keyed by the proxy's address inside it.
const reportsFor = (name: string) => kv.map<StoredProxyReport>(`proxy-anpi:${nameKey(name)}`);
const LOOKUP_LIMIT = 20;

// A report about a person is stale after a disaster's first weeks, and the keys would otherwise pile up for ever.
const REPORT_TTL_SECONDS = 90 * 86_400;

// KV lists by key (the proxy's address), not by time, and anyone can sign with a fresh key. Each entry carries its `at`
// as list metadata, so the newest reports are picked from every page without reading a value per key.
// ponytail: at most this many keys per name are scanned; beyond that the oldest-sorting addresses are not seen.
const SCAN_LIMIT = 5000;
const PAGE = 1000;

type Listed = { at?: number };

export const postBody = v.object({
  k: v.pipe(v.string(), v.maxLength(80)),
  m: v.pipe(v.string(), v.maxLength(600)),
  s: v.pipe(v.string(), v.maxLength(200)),
});

export const getQuery = v.object({
  name: proxyName,
});

export const deleteBody = deletionBody;

export const POST = defineHandler.withValidator({ body: postBody })(async (c, { body }) => {
  const nowUnix = Math.floor(Date.now() / 1000);
  const report = checkProxyAnpi(body, nowUnix);

  if (!report) {
    // 425: valid but dated ahead of this clock. The phone keeps it and retries, where a 400 would drop it for good.
    return isClockAhead(checkProxyAnpi, body, nowUnix)
      ? c.json({ error: 'clock ahead' }, 425)
      : c.json({ error: 'invalid report' }, 400);
  }

  if (
    await isDeleted({
      at: report.at,
      id: nameKey(report.name),
      kind: 'proxy-anpi',
      owner: report.address,
    })
  ) {
    return c.json({ error: 'deleted' }, 400);
  }

  // A proxy's newer report replaces its older one; other proxies' reports on the same person stay.
  const reports = reportsFor(report.name);
  const existing = await reports.get(report.address);

  // An older report than the stored one is refused, not dropped behind an `ok`: the phone would forget it was not kept.
  if (existing && existing.at > report.at) {
    return c.json({ error: 'older_than_stored' }, 400);
  }

  await reports.put(
    report.address,
    { ...report, ...body },
    { metadata: { at: report.at }, ttl: REPORT_TTL_SECONDS },
  );

  return c.json({ ok: true });
});

export const GET = defineHandler.withValidator({ query: getQuery })(async (c, { query }) => {
  const reports = reportsFor(query.name);
  const keys: Array<{ at: number; name: string }> = [];
  let cursor: string | undefined;

  do {
    const page = await reports.list<Listed>({ cursor, limit: PAGE });

    keys.push(...page.keys.map(({ metadata, name }) => ({ at: metadata?.at ?? 0, name })));
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor && keys.length < SCAN_LIMIT);

  const newest = keys.toSorted((a, b) => b.at - a.at).slice(0, LOOKUP_LIMIT);
  const found = await Promise.all(newest.map(({ name }) => reports.get(name)));

  return c.json(
    found
      .filter((report): report is StoredProxyReport => report !== null)
      .sort((a, b) => b.at - a.at),
  );
});

// A proxy deletes only its own report on that name: the map entry is keyed by the signer, so there is no one else's
// report to reach.
export const DELETE = defineHandler.withValidator({ body: deleteBody })(async (c, { body }) => {
  const request = checkDeletion(body, Math.floor(Date.now() / 1000));

  if (!request || request.kind !== 'proxy-anpi') {
    return c.json({ error: 'invalid deletion' }, 400);
  }

  const reports = reportsFor(request.id);
  const existing = await reports.get(request.address);

  if (existing && existing.at > request.at) {
    return c.json({ error: 'newer report' }, 409);
  }

  await markDeleted({
    at: request.at,
    id: nameKey(request.id),
    kind: 'proxy-anpi',
    owner: request.address,
  });

  if (existing) {
    await reports.delete(request.address);
  }

  return c.json({ ok: true });
});
