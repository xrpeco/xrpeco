import { type Handler, Hono } from 'hono';
import { beforeEach, expect, test, vi } from 'vite-plus/test';
import { news } from '../../../db/schema.ts';
import { GET } from '../../../routes/api/news.ts';
import { partialFake } from '../../test/fakes.ts';
import { clearTables, db } from '../../test/sqliteDb.ts';

vi.mock('void/db', () => import('../../test/voidDb.ts'));

// SAFETY: the handler reads only the validated query.
const app = new Hono().get('/api/news', partialFake<typeof GET, Handler>(GET));

const item = (
  id: string,
  prefectures: string,
  publishedAt: number,
  severity: 0 | 1 | 2 | 3 = 2,
) => ({
  id,
  kind: 'weather' as const,
  prefectures,
  publishedAt,
  severity,
  summary: `summary ${id}`,
  title: `title ${id}`,
  url: `https://www.jma.go.jp/${id}`,
});

const ids = async (path: string) => {
  const res = await app.request(path);
  const body = (await res.json()) as { items: Array<{ id: string }> };

  return body.items.map(({ id }) => id);
};

beforeEach(async () => {
  clearTables('news');
  await db
    .insert(news)
    .values([
      item('kumamoto', '|熊本県|', 3000),
      item('country', '', 2000),
      item('tokyo', '|東京都|', 1000),
      item('lifted', '|熊本県|', 4000, 0),
    ]);
});

test('lists active items newest first with prefectures as an array and a short edge cache', async () => {
  const res = await app.request('/api/news');

  expect(res.headers.get('cache-control')).toBe('public, max-age=120, stale-while-revalidate=300');
  expect(await res.json()).toMatchObject({
    items: [
      { id: 'kumamoto', prefectures: ['熊本県'] },
      { id: 'country', prefectures: [] },
      { id: 'tokyo', prefectures: ['東京都'] },
    ],
  });
});

test('a prefecture gets its own items plus whole-country ones', async () => {
  expect(await ids(`/api/news?pref=${encodeURIComponent('熊本県')}`)).toEqual([
    'kumamoto',
    'country',
  ]);
});

test('since returns only newer items', async () => {
  expect(await ids('/api/news?since=1500')).toEqual(['kumamoto', 'country']);
});

test.each([
  'pref=Atlantis',
  'since=-1',
  'since=1.5',
  'since=abc',
  `pref=${encodeURIComponent('%')}`,
])('%s is refused', async (query) => {
  expect((await app.request(`/api/news?${query}`)).status).toBe(400);
});
