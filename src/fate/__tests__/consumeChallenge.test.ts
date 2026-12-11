import { beforeEach, expect, test, vi } from 'vite-plus/test';
import { usedChallenge } from '../../../db/schema.ts';
import { db } from '../../test/sqliteDb.ts';
import { consumeChallenge } from '../consumeChallenge.ts';

vi.mock('void/db', () => import('../../test/voidDb.ts'));

beforeEach(async () => {
  await db.delete(usedChallenge);
});

// The replay guard lives in the unique key, not in a map: the real table has to be the one that refuses the second use.
test('a challenge is consumed once even when two requests race for it', async () => {
  const expiresAt = Date.now() + 60_000;

  const [first, second] = await Promise.all([
    consumeChallenge('nonce-1', expiresAt),
    consumeChallenge('nonce-1', expiresAt),
  ]);

  expect([first, second].filter(Boolean)).toHaveLength(1);
  expect(await consumeChallenge('nonce-1', expiresAt)).toBe(false);
});

test('expired challenges are pruned as the next one is consumed', async () => {
  await consumeChallenge('old', Date.now() - 1000);

  expect(await consumeChallenge('new', Date.now() + 60_000)).toBe(true);

  const kept = await db.select({ nonce: usedChallenge.nonce }).from(usedChallenge);
  expect(kept).toEqual([{ nonce: 'new' }]);
});
