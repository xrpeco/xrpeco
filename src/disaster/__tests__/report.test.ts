import { beforeEach, expect, test, vi } from 'vite-plus/test';
import { fakeCaches } from '../../test/fakes.ts';
import { disasterReport } from '../report.ts';
import warningSample from './fixtures/jma-warning-130000.json';
import quakeSample from './fixtures/p2p-551.json';

vi.mock('void/db', () => ({
  and: () => null,
  db: { query: { campaign: { findMany: () => Promise.resolve([]) } } },
  eq: () => null,
}));

const upstream = vi.fn<(url: string) => Response>();

beforeEach(() => {
  vi.stubGlobal('caches', fakeCaches().caches);
  vi.stubGlobal('fetch', async (url: string) => upstream(url));
  upstream.mockReset();
});

const p2pDown = (url: string) =>
  url.includes('p2pquake')
    ? new Response('Service Unavailable', { status: 503 })
    : url.includes('/warning/')
      ? Response.json(warningSample)
      : Response.json({ offices: {} });

test('a source that is down is null, so the page says it could not be reached, not "no quakes"', async () => {
  upstream.mockImplementation(p2pDown);

  const report = await disasterReport('東京都');

  expect(report.p2p).toBeNull();
  expect(report.jma?.data.reportedAt).toBe('2026-11-21T16:05:00+09:00');
  expect(report.jma?.data.warnings).toHaveLength(4);
});

test('an answer that is not the expected list is a failure too, not an empty list', async () => {
  upstream.mockImplementation((url) =>
    url.includes('/warning/')
      ? new Response('<html>maintenance</html>', { headers: { 'content-type': 'text/html' } })
      : url.includes('p2pquake')
        ? Response.json({ error: 'rate limited' })
        : Response.json({ offices: {} }),
  );

  const report = await disasterReport('東京都');

  expect(report.jma).toBeNull();
  expect(report.p2p).toBeNull();
});

test('a failure is not cached: the next request reads the source again and shows it', async () => {
  upstream.mockImplementation(p2pDown);
  await disasterReport('東京都');

  upstream.mockImplementation((url) =>
    url.includes('p2pquake') ? Response.json(quakeSample) : p2pDown(url),
  );

  const report = await disasterReport('東京都');

  expect(report.p2p?.data.quakes).toHaveLength(1);
});

test('a section is read from the source again once its cache max-age has passed', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });

  try {
    upstream.mockImplementation((url) =>
      url.includes('p2pquake') ? Response.json(quakeSample) : p2pDown(url),
    );
    await disasterReport('東京都');

    vi.setSystemTime(Date.now() + 24 * 60 * 60 * 1000);
    upstream.mockImplementation(p2pDown);

    const report = await disasterReport('東京都');

    expect(report.p2p).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});
