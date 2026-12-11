import { expect, test, vi } from 'vite-plus/test';
import { clearTables } from '../../test/sqliteDb.ts';
import { isDeleted, markDeleted } from '../tombstone.ts';

vi.mock('void/db', () => import('../../test/voidDb.ts'));

vi.mock('void/env', () => ({ env: { ECO_CHALLENGE_SECRET: 'a-test-secret-for-tombstone-keys' } }));

const owner = 'rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh';
const id = 'A'.repeat(64);

test('a deleted item cannot come back from a copy signed before or at its deletion, only from a later one', async () => {
  clearTables('deletion');

  expect(await isDeleted({ at: 100, id, kind: 'post', owner })).toBe(false);

  await markDeleted({ at: 100, id, kind: 'post', owner });

  expect(await isDeleted({ at: 99, id, kind: 'post', owner })).toBe(true);
  expect(await isDeleted({ at: 100, id, kind: 'post', owner })).toBe(true);
  expect(await isDeleted({ at: 101, id, kind: 'post', owner })).toBe(false);
});

test('a late-arriving older deletion never moves the tombstone back', async () => {
  clearTables('deletion');

  await markDeleted({ at: 200, id, kind: 'post', owner });
  await markDeleted({ at: 150, id, kind: 'post', owner });

  expect(await isDeleted({ at: 200, id, kind: 'post', owner })).toBe(true);
});

test('a tombstone is for that owner, item and kind only', async () => {
  clearTables('deletion');

  await markDeleted({ at: 100, id, kind: 'post', owner });

  expect(await isDeleted({ at: 50, id: 'B'.repeat(64), kind: 'post', owner })).toBe(false);
  expect(
    await isDeleted({ at: 50, id, kind: 'post', owner: 'rPT1Sjq2YGrBMTttX4GZHjKu9dyfzbpAYe' }),
  ).toBe(false);
  expect(await isDeleted({ at: 50, id, kind: 'anpi', owner })).toBe(false);
});
