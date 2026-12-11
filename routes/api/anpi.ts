import * as v from 'valibot';
import { defineHandler } from 'void';
import { and, db, eq, lte } from 'void/db';
import { anpi } from '../../db/schema.ts';
import { checkDeletion, deletionBody } from '../../src/social/deletion.ts';
import { isDeleted, markDeleted } from '../../src/social/tombstone.ts';
import { checkAnpi, isClockAhead } from '../../src/xrpl/anpi.ts';
import { classicAddress } from '../../src/xrpl/schemas.ts';

export const postBody = v.object({
  k: v.pipe(v.string(), v.maxLength(80)),
  m: v.pipe(v.string(), v.maxLength(400)),
  s: v.pipe(v.string(), v.maxLength(200)),
});

export const getQuery = v.object({ address: classicAddress });

export const deleteBody = deletionBody;

export const POST = defineHandler.withValidator({ body: postBody })(async (c, { body }) => {
  const nowUnix = Math.floor(Date.now() / 1000);
  const report = checkAnpi(body, nowUnix);

  if (!report) {
    // 425: valid but dated ahead of this clock. The phone keeps it and retries, where a 400 would drop it for good.
    return isClockAhead(checkAnpi, body, nowUnix)
      ? c.json({ error: 'clock ahead' }, 425)
      : c.json({ error: 'invalid report' }, 400);
  }

  if (await isDeleted({ at: report.at, id: report.address, kind: 'anpi', owner: report.address })) {
    return c.json({ error: 'deleted' }, 400);
  }

  const row = {
    address: report.address,
    at: report.at,
    message: body.m,
    note: report.note,
    publicKey: body.k,
    signature: body.s,
    status: report.status,
  };

  // One statement, so two first reports for one address racing each other cannot hit the primary key.
  const written = await db
    .insert(anpi)
    .values(row)
    .onConflictDoUpdate({ set: row, setWhere: lte(anpi.at, report.at), target: anpi.address })
    .returning({ at: anpi.at });

  // Nothing written: a newer report of this address is stored (another device, or this phone's clock is behind). The
  // phone must hear that, or it would drop this report as sent while the older status stays up.
  if (written.length === 0) {
    return c.json({ error: 'older_than_stored' }, 400);
  }

  return c.json({ ok: true });
});

export const GET = defineHandler.withValidator({ query: getQuery })(async (c, { query }) => {
  const row = await db.query.anpi.findFirst({ where: eq(anpi.address, query.address) });

  return row ? c.json(row) : c.json({ error: 'not found' }, 404);
});

export const DELETE = defineHandler.withValidator({ body: deleteBody })(async (c, { body }) => {
  const request = checkDeletion(body, Math.floor(Date.now() / 1000));

  if (!request || request.kind !== 'anpi') {
    return c.json({ error: 'invalid deletion' }, 400);
  }

  if (request.id !== request.address) {
    return c.json({ error: 'not yours' }, 403);
  }

  const existing = await db.query.anpi.findFirst({
    columns: { at: true },
    where: eq(anpi.address, request.address),
  });

  // A replayed deletion must not take down a report signed after it.
  if (existing && existing.at > request.at) {
    return c.json({ error: 'newer report' }, 409);
  }

  await db.batch([
    markDeleted({ at: request.at, id: request.address, kind: 'anpi', owner: request.address }),
    db.delete(anpi).where(and(eq(anpi.address, request.address), lte(anpi.at, request.at))),
  ]);

  return c.json({ ok: true });
});
