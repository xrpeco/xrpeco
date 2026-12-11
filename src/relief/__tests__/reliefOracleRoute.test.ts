import { type ExecutionContext, type Handler, Hono } from 'hono';
import { beforeEach, expect, test, vi } from 'vite-plus/test';
import { reliefOracle } from '../../../db/schema.ts';
import { GET } from '../../../routes/api/relief-oracle.ts';
import { partialFake } from '../../test/fakes.ts';
import { clearTables, db } from '../../test/sqliteDb.ts';
import { type PublishedOracle, sha256Hex } from '../oracle.ts';

vi.mock('void/db', () => import('../../test/voidDb.ts'));

// SAFETY: the route reads only the AI binding's presence.
const app = new Hono().get('/api/relief-oracle', partialFake<typeof GET, Handler>(GET));
const executionCtx = partialFake<{ waitUntil: () => void }, ExecutionContext>({
  waitUntil: () => undefined,
});

const request = (env: { AI?: { run: () => null } }) =>
  app.request('/api/relief-oracle', undefined, env, executionCtx);

const read = async (env: { AI?: { run: () => null } }) =>
  // SAFETY: the route answers with readPublished's shape, which the tests below spell out.
  partialFake<unknown, PublishedOracle>(await (await request(env)).json());

test('the answer is cached briefly by shared caches, since the attestation never changes once written', async () => {
  const response = await request({});

  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('public, max-age=15');
});

beforeEach(() => {
  clearTables('relief_oracle');
});

test('before the oracle ran, the endpoint says so and whether this deploy has a model to ask', async () => {
  expect(await read({})).toEqual({
    aiBinding: false,
    anchor: null,
    attestation: null,
    event: 'JMA-2026-TOKYO-BAY-M71-D2',
    ipfs: null,
    sha256: null,
  });
  expect(await read({ AI: { run: () => null } })).toMatchObject({ aiBinding: true });
});

test('the attestation is served as the exact text its hash covers, with its ledger anchor and IPFS copy', async () => {
  const attestation = '{"version":"xrpeco-damage-oracle/1","wards":[]}';

  await db.insert(reliefOracle).values({
    anchor: 'B'.repeat(64),
    attestation,
    createdAt: new Date(0),
    event: 'JMA-2026-TOKYO-BAY-M71-D2',
    ipfs: 'ipfs://bafy',
    sha256: sha256Hex(attestation),
  });

  expect(await read({})).toEqual({
    aiBinding: false,
    anchor: 'B'.repeat(64),
    attestation,
    event: 'JMA-2026-TOKYO-BAY-M71-D2',
    ipfs: 'ipfs://bafy',
    sha256: sha256Hex(attestation),
  });
});
