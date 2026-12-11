import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';
import { clearTables } from '../../test/sqliteDb.ts';
import { reserveResident } from '../reservation.ts';

vi.mock('void/db', () => import('../../test/voidDb.ts'));

const resident = 'A'.repeat(64);
const now = 1_795_000_000_000;

beforeEach(() => {
  clearTables('relief_reservation');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(now);
});

afterEach(() => vi.useRealTimers());

test('a reservation ends when it is released, or two minutes later when the ledger has had time to show the escrows', async () => {
  expect(await reserveResident(resident)).not.toBeNull();

  vi.setSystemTime(now + 120_000);
  expect(await reserveResident(resident)).toBeNull();

  vi.setSystemTime(now + 120_001);
  const release = await reserveResident(resident);
  expect(release).not.toBeNull();

  await release?.();

  vi.setSystemTime(now + 120_002);
  expect(await reserveResident(resident)).not.toBeNull();
});

test('a holder that outlived the window releases only its own reservation, not the next holder’s', async () => {
  const late = await reserveResident(resident);

  vi.setSystemTime(now + 120_001);
  expect(await reserveResident(resident)).not.toBeNull();

  await late?.();

  expect(await reserveResident(resident)).toBeNull();
});
