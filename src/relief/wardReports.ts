import { and, db, desc, gte, isNotNull, lte } from 'void/db';
import type { RpcClient } from 'xrp-dev/client';
import { post } from '../../db/schema.ts';
import { CREDENTIALS, readIssuedCredentials } from '../xrpl/credential.ts';
import { residentReports } from './residentReports.ts';
import type { DisasterZone } from './types.ts';

// Geolocated board posts of the last 30 days inside about 5 km of each area, counted only from accounts whose accepted
// ECO_JUMIN names the area's ward (src/relief/residentReports.ts). Shown beside the statute grounds and fused into the
// damage oracle's score (src/relief/oracle.ts); nothing pays by it.
const BOX_DEG = 0.05;
const REPORT_WINDOW_SECONDS = 30 * 24 * 60 * 60;
const SCAN_POSTS = 400;

/** Resident reports per area id. `register`: the resident register that issues ECO_JUMIN; none counts without it. */
export const wardReports = async ({
  client,
  register,
  zones,
}: {
  client: RpcClient;
  register: string | null;
  zones: ReadonlyArray<DisasterZone>;
}): Promise<Record<string, number>> => {
  const credentials = register
    ? await readIssuedCredentials(client, register, CREDENTIALS.JUMIN)
    : [];
  const now = Math.floor(Date.now() / 1000);

  const counts = await Promise.all(
    zones.map(async (zone) => {
      const rows = await db
        .select({ address: post.address })
        .from(post)
        .where(
          and(
            isNotNull(post.lat),
            gte(post.at, now - REPORT_WINDOW_SECONDS),
            lte(post.at, now),
            gte(post.lat, zone.lat - BOX_DEG),
            lte(post.lat, zone.lat + BOX_DEG),
            gte(post.lng, zone.lng - BOX_DEG),
            lte(post.lng, zone.lng + BOX_DEG),
          ),
        )
        .orderBy(desc(post.at))
        .limit(SCAN_POSTS);

      return [zone.id, residentReports(rows, credentials, zone.code).length] as const;
    }),
  );

  return Object.fromEntries(counts);
};
