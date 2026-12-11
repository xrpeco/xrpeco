import { expect, test } from 'vite-plus/test';
import { evaluateReadiness } from '../readiness.ts';

const okOf = (result: ReturnType<typeof evaluateReadiness>) =>
  Object.fromEntries(result.items.map((item) => [item.id, item.ok]));

const ready = {
  balanceRemembered: true,
  cachedPages: 8,
  installed: false,
  prefectureChosen: true,
  sheltersSaved: true,
  tickets: 3,
  totalPages: 8,
  wallet: true,
};

test('an empty device is not ready and the page check is pending', () => {
  const result = evaluateReadiness({
    balanceRemembered: false,
    cachedPages: null,
    installed: false,
    prefectureChosen: false,
    sheltersSaved: null,
    tickets: 0,
    totalPages: 8,
    wallet: false,
  });

  expect(result.ready).toBe(false);
  expect(okOf(result)).toEqual({
    balance: false,
    installed: false,
    pages: null,
    shelters: false,
    tickets: false,
    wallet: false,
  });
});

test('installing the app is optional', () => {
  expect(evaluateReadiness(ready).ready).toBe(true);
});

test('zero Tickets, a missing page, or stale data without a wallet each block readiness', () => {
  expect(evaluateReadiness({ ...ready, tickets: 0 }).ready).toBe(false);
  expect(evaluateReadiness({ ...ready, cachedPages: 7 }).ready).toBe(false);
  expect(okOf(evaluateReadiness({ ...ready, wallet: false }))).toMatchObject({
    balance: false,
    tickets: false,
  });
});

test('saved shelters are required once a prefecture is chosen, and only a tip before', () => {
  expect(evaluateReadiness({ ...ready, sheltersSaved: false }).ready).toBe(false);
  expect(evaluateReadiness({ ...ready, prefectureChosen: false, sheltersSaved: false }).ready).toBe(
    true,
  );
});
