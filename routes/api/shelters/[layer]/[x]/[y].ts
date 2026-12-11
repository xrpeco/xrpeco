import * as v from 'valibot';
import { defineHandler } from 'void';
import { SHELTER_ZOOM } from '../../../../../src/geo/geo.ts';
import { shelterTile } from '../../../../../src/geo/shelterTile.ts';

const integerIn = (min: number, max: number) =>
  v.pipe(
    v.string(),
    v.regex(/^\d{1,4}$/),
    v.toNumber(),
    v.integer(),
    v.minValue(min),
    v.maxValue(max),
  );

// Proxied although GSI sends CORS headers: the browser gets a trimmed list (~half the GeoJSON)
// cached at the edge for a day, and only tile x/y reach us instead of GSI seeing every visitor.
export const getParams = v.object({
  layer: integerIn(1, 8),
  x: integerIn(0, 2 ** SHELTER_ZOOM - 1),
  y: integerIn(0, 2 ** SHELTER_ZOOM - 1),
});

export const GET = defineHandler.withValidator({ params: getParams })((c, { params }) =>
  shelterTile(new URL(c.req.url).origin, params),
);
