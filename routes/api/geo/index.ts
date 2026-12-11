import * as v from 'valibot';
import { defineHandler } from 'void';
import { geoHint } from '../../../src/disaster/disaster.ts';

const cfGeo = v.object({
  country: v.optional(v.string()),
  latitude: v.optional(v.string()),
  longitude: v.optional(v.string()),
  regionCode: v.optional(v.string()),
});

// Cloudflare's IP-based guess, served on demand instead of in shared page data, so pages the service worker
// keeps offline never hold a visitor's location. Local dev has no `cf`, so all nulls.
export const GET = defineHandler((c) => {
  const parsed = v.safeParse(cfGeo, c.req.raw.cf ?? {});
  const cf = parsed.success ? parsed.output : {};

  return c.json(
    geoHint({
      countryCode: cf.country,
      latitude: cf.latitude,
      longitude: cf.longitude,
      regionCode: cf.regionCode,
    }),
    200,
    { 'cache-control': 'private, no-store' },
  );
});
