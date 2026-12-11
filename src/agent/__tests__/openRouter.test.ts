import { afterEach, expect, test, vi } from 'vite-plus/test';
import { readModelStatus } from '../openRouter.ts';

vi.mock('void/env', () => ({ env: {} }));

const endpoints = (...prices: Array<string>) =>
  Response.json({
    data: { endpoints: prices.map((price) => ({ pricing: { completion: price, prompt: price } })) },
  });

afterEach(() => {
  vi.unstubAllGlobals();
});

// OpenRouter answers 404 for an id it dropped, and a model that started charging lists only priced endpoints.
test('a dropped model reads as missing and a priced one as paid', async () => {
  vi.stubGlobal('fetch', async (url: string) =>
    url.includes('/gone:free/')
      ? new Response('{"error":{"message":"Not Found"}}', { status: 404 })
      : url.includes('/priced:free/')
        ? endpoints('0.0000003')
        : url.includes('/empty:free/')
          ? endpoints()
          : endpoints('0'),
  );

  expect(await readModelStatus(['ok:free', 'gone:free', 'priced:free', 'empty:free'])).toEqual({
    missing: ['gone:free', 'empty:free'],
    paid: ['priced:free'],
  });
});

test('an OpenRouter outage says nothing about the models', async () => {
  vi.stubGlobal('fetch', async () => new Response('busy', { status: 503 }));

  expect(await readModelStatus(['ok:free'])).toBeNull();
});
