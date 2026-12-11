export const HEALTH_HISTORY_KEY = 'health:history';

// 24 hours of the 10-minute cron.
export const HEALTH_HISTORY_LENGTH = 144;

type Snapshot = { status: 'up' | 'degraded' | 'down' };

/** Share of snapshots where money could move (`up` or `degraded`), as a whole percent; `null` before the first run. */
export const uptimePercent = (history: ReadonlyArray<Snapshot>) =>
  history.length === 0
    ? null
    : Math.floor((history.filter(({ status }) => status !== 'down').length / history.length) * 100);
