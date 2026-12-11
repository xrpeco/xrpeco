import { beforeEach, expect, test, vi } from 'vite-plus/test';
import { verification } from '../../../db/schema.ts';
import { clearTables, db } from '../../test/sqliteDb.ts';
import { purgeExpiredVerifications } from '../verificationPurge.ts';

vi.mock('void/db', () => import('../../test/voidDb.ts'));

const now = new Date('2026-12-07T00:00:00Z');
const row = (id: string, expiresAt: Date) => ({
  createdAt: now,
  expiresAt,
  id,
  identifier: id,
  updatedAt: now,
  value: '{}',
});

beforeEach(() => clearTables('verification'));

// Every anonymous GET /api/auth/passkey/generate-authenticate-options stores a challenge row that is only deleted
// when it is read again, so an abandoned ceremony would stay in D1 for good.
test('expired verification rows are deleted and live ones stay', async () => {
  await db
    .insert(verification)
    .values([
      row('abandoned', new Date(now.getTime() - 1)),
      row('pending', new Date(now.getTime() + 60_000)),
    ]);

  await purgeExpiredVerifications(now);

  expect((await db.select({ id: verification.id }).from(verification)).map((r) => r.id)).toEqual([
    'pending',
  ]);
});

test('expired sessions, unfinished co-sign requests and crashed locks are swept with the same pass', async () => {
  const { reliefCosign, reliefReservation, session } = await import('../../../db/schema.ts');
  const { purgeExpiredRows } = await import('../verificationPurge.ts');
  const { seedUser } = await import('../../test/sqliteDb.ts');

  await seedUser('u1');

  await db.insert(session).values([
    {
      createdAt: new Date(now.getTime() - 10 * 60_000),
      expiresAt: new Date(now.getTime() - 60_000),
      id: 's-old',
      ipAddress: '203.0.113.9',
      token: 'token-old',
      updatedAt: now,
      userId: 'u1',
    },
    {
      createdAt: now,
      expiresAt: new Date(now.getTime() + 60_000),
      id: 's-live',
      token: 'token-live',
      updatedAt: now,
      userId: 'u1',
    },
  ]);
  await db.insert(reliefCosign).values([
    {
      account: 'rIssuer',
      createdAt: now,
      createdBy: 'u1',
      expiresAt: new Date(now.getTime() - 60_000),
      householdId: 'hh-sato',
      id: 'c-old',
      signers: '[]',
      txHash: 'A'.repeat(64),
      txJson: '{}',
    },
    {
      account: 'rIssuer',
      createdAt: now,
      createdBy: 'u1',
      expiresAt: new Date(now.getTime() - 60_000),
      householdId: 'hh-sato',
      id: 'c-done',
      signers: '[]',
      submittedHash: 'B'.repeat(64),
      txHash: 'C'.repeat(64),
      txJson: '{}',
    },
  ]);
  await db.insert(reliefReservation).values([
    { createdAt: new Date(now.getTime() - 48 * 60 * 60_000), key: 'stale' },
    { createdAt: new Date(now.getTime() - 60_000), key: 'fresh' },
  ]);

  await purgeExpiredRows(now);

  expect((await db.select({ id: session.id }).from(session)).map((r) => r.id)).toEqual(['s-live']);
  expect((await db.select({ id: reliefCosign.id }).from(reliefCosign)).map((r) => r.id)).toEqual([
    'c-done',
  ]);
  expect(
    (await db.select({ key: reliefReservation.key }).from(reliefReservation)).map((r) => r.key),
  ).toEqual(['fresh']);
});

// The IP hash only serves today's per-network cap, so keeping it after that day would only track the requester.
test('a faucet grant forgets its client hash once its UTC day is over and keeps the address', async () => {
  const { faucetGrant } = await import('../../../db/schema.ts');
  const { forgetFaucetClients } = await import('../verificationPurge.ts');
  const later = new Date('2026-12-07T12:00:00Z');

  clearTables('faucet_grant');
  await db.insert(faucetGrant).values([
    { address: 'rYesterday', client: 'h1', grantedAt: new Date(now.getTime() - 1) },
    { address: 'rToday', client: 'h2', grantedAt: now },
  ]);

  await forgetFaucetClients(later);

  expect(
    await db
      .select({ address: faucetGrant.address, client: faucetGrant.client })
      .from(faucetGrant)
      .orderBy(faucetGrant.address),
  ).toEqual([
    { address: 'rToday', client: 'h2' },
    { address: 'rYesterday', client: null },
  ]);
});
