import * as v from 'valibot';

export const RELEASE_SCALE = 55;

// 100 is the most the feed returns. On a quiet week that is ten days of reports; in a swarm of aftershocks it can be
// hours, and the cron reads every 10 minutes, so a trigger is missed only if the cron is down for longer than that.
export const QUAKE_URL = 'https://api.p2pquake.net/v2/history?codes=551&limit=100';

const quakeEvent = v.object({
  code: v.number(),
  issue: v.optional(v.partial(v.object({ type: v.string() }))),
  earthquake: v.optional(
    v.object({
      hypocenter: v.optional(v.partial(v.object({ name: v.string() }))),
      maxScale: v.optional(v.number()),
      time: v.optional(v.string()),
    }),
  ),
  points: v.optional(v.array(v.partial(v.object({ pref: v.string(), scale: v.number() })))),
});

type QuakeEvent = v.InferOutput<typeof quakeEvent>;

// Malformed elements are dropped one by one so a single bad entry never hides a real quake.
export const quakeHistory = v.pipe(
  v.unknown(),
  v.transform((input) =>
    (Array.isArray(input) ? input : []).flatMap((item) => {
      const parsed = v.safeParse(quakeEvent, item);

      return parsed.success ? [parsed.output] : [];
    }),
  ),
);

const LABELS = new Map([
  [10, '1'],
  [20, '2'],
  [30, '3'],
  [40, '4'],
  [45, '5弱'],
  [50, '5強'],
  [55, '6弱'],
  [60, '6強'],
  [70, '7'],
]);

export const scaleLabel = (scale: number): string => LABELS.get(scale) ?? String(scale);

// The API writes JST as "2026/11/20 22:25:00".
const quakeTime = (time: string | undefined) =>
  time ? Date.parse(`${time.replaceAll('/', '-').replace(' ', 'T')}+09:00`) : Number.NaN;

// Only quakes after `since` count: a fund opened the day after a quake must wait for the next one.
export const matchQuake = (
  events: ReadonlyArray<QuakeEvent>,
  prefecture: string,
  since: Date,
): { note: string } | null => {
  for (const { code, earthquake, issue, points = [] } of events) {
    // 震度速報 comes first and by region, before the stations are read; the detailed report follows within minutes.
    // A release cannot be undone, so it waits for that one.
    if (issue?.type === 'ScalePrompt') {
      continue;
    }

    if (code !== 551 || !(quakeTime(earthquake?.time) > since.getTime())) {
      continue;
    }

    const max = Math.max(
      -1,
      ...points.flatMap((p) => (p.pref === prefecture && p.scale !== undefined ? [p.scale] : [])),
    );

    if (max >= RELEASE_SCALE) {
      return {
        note: `${earthquake?.time ?? ''} ${earthquake?.hypocenter?.name ?? ''} 震度${scaleLabel(max)}`,
      };
    }
  }

  return null;
};
