import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';
import { ingestNews } from '../../../crons/_news.ts';
import { news } from '../../../db/schema.ts';
import { partialFake } from '../../test/fakes.ts';
import { clearTables, db } from '../../test/sqliteDb.ts';
import { JMA_EXTRA_URL } from '../feeds.ts';
import type { PushMessage } from '../push.ts';

const { startPushes } = vi.hoisted(() => ({
  startPushes: vi.fn<(items: ReadonlyArray<PushMessage>) => Promise<void>>(),
}));

vi.mock('void/env', () => ({ env: { VAPID_SUBJECT: 'mailto:ops@example.invalid' } }));

vi.mock('void/db', () => import('../../test/voidDb.ts'));

vi.mock('../push.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../push.ts')>()),
  startPushes,
}));

const NOW = Date.UTC(2026, 11, 7, 12, 0, 0);

const atomEntry = ({
  body,
  seq,
  updated,
}: {
  body: string;
  seq: number;
  updated: string;
}) => `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <id>urn:uuid:2026120700000${seq}_VPWW53_430000.xml</id>
    <title>気象特別警報・警報・注意報</title>
    <updated>${updated}</updated>
    <content type="text">【熊本県気象警報・注意報】${body}</content>
  </entry>
</feed>`;

const serveExtra = (xml: string) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : 'href' in input ? input.href : input.url;

      if (url === JMA_EXTRA_URL) {
        return new Response(xml, { status: 200 });
      }

      return new Response(null, { status: 304 });
    }),
  );

const runIngest = () =>
  ingestNews(
    partialFake({}),
    partialFake({ VAPID_PRIVATE_KEY: 'private', VAPID_PUBLIC_KEY: 'public' }),
    partialFake({}),
  );

beforeEach(() => {
  clearTables('news', 'news_feed');
  startPushes.mockReset();
  startPushes.mockResolvedValue();
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test('the same critical alert ingested twice is pushed only once', async () => {
  serveExtra(
    atomEntry({
      body: '大雨特別警報を発表しました。直ちに命を守る行動をとってください。',
      seq: 1,
      updated: new Date(NOW - 5 * 60_000).toISOString(),
    }),
  );

  await runIngest();
  expect(startPushes).toHaveBeenCalledTimes(1);
  expect(startPushes.mock.calls[0]?.[0]).toMatchObject([{ id: 'jma-weather:430000', severity: 3 }]);

  // Same office updates the critical warning text 1 minute later: row updates, but notifiedAt stays set so it is not re-pushed.
  serveExtra(
    atomEntry({
      body: '大雨特別警報を継続しています。土砂災害に厳重に警戒してください。',
      seq: 2,
      updated: new Date(NOW - 4 * 60_000).toISOString(),
    }),
  );

  await runIngest();
  expect(startPushes).toHaveBeenCalledTimes(1);
});

test('a critical alert whose severity drops and later rises again is re-notified', async () => {
  serveExtra(
    atomEntry({
      body: '大雨特別警報を発表しました。',
      seq: 1,
      updated: new Date(NOW - 15 * 60_000).toISOString(),
    }),
  );
  await runIngest();
  expect(startPushes).toHaveBeenCalledTimes(1);

  // Drops below critical (warning = 2): upsert clears notifiedAt.
  serveExtra(
    atomEntry({
      body: '大雨に警戒してください。',
      seq: 2,
      updated: new Date(NOW - 10 * 60_000).toISOString(),
    }),
  );
  await runIngest();
  expect(startPushes).toHaveBeenCalledTimes(1);

  const afterDrop = await db.select().from(news);
  expect(afterDrop).toMatchObject([{ id: 'jma-weather:430000', notifiedAt: null, severity: 2 }]);

  // Rises back to critical (3): pushed again.
  serveExtra(
    atomEntry({
      body: '大雨特別警報を再び発表しました。',
      seq: 3,
      updated: new Date(NOW - 2 * 60_000).toISOString(),
    }),
  );
  await runIngest();
  expect(startPushes).toHaveBeenCalledTimes(2);
  expect(startPushes.mock.calls[1]?.[0]).toMatchObject([{ id: 'jma-weather:430000', severity: 3 }]);
});

test('a critical alert older than 30 minutes is stored but not pushed', async () => {
  serveExtra(
    atomEntry({
      body: '大雨特別警報を発表しました。',
      seq: 1,
      updated: new Date(NOW - 31 * 60_000).toISOString(),
    }),
  );

  await runIngest();

  expect(startPushes).not.toHaveBeenCalled();
  const rows = await db.select().from(news);
  expect(rows).toMatchObject([{ id: 'jma-weather:430000', notifiedAt: null, severity: 3 }]);
});
