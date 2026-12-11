import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';
import { kv } from 'void/kv';
import { reliefOracle } from '../../../db/schema.ts';
import { DAMAGE_REPORTS } from '../../demo/damageReports.ts';
import { fakeLedger } from '../../test/fakes.ts';
import { clearTables, db } from '../../test/sqliteDb.ts';
import { kvStore } from '../../test/voidKv.ts';
import { checkAttestation, ORACLE_MODEL, oracleRequest, sha256Hex } from '../oracle.ts';
import {
  pinAttestation,
  readPublished,
  readStoredAttestation,
  recordAnchor,
  recordAttestationOnce,
  storedAttestationHash,
  type OracleAi,
} from '../oracleRun.ts';
import { ORACLE_SCENARIO } from '../verify.ts';
import { weatherFetch } from './weatherFixture.ts';

vi.mock('void/db', () => import('../../test/voidDb.ts'));

vi.mock('void/kv', () => import('../../test/voidKv.ts'));

// The cron passes Pinata's key itself; only the gateway is read from the environment.
vi.mock('void/env', () => ({ env: { PINATA_GATEWAY: 'https://gateway.pinata.cloud/ipfs' } }));

const { event } = ORACLE_SCENARIO;

// No resident holds a residence credential yet, so every ward has 0 resident reports.
const { client } = fakeLedger({ account_objects: () => ({ account_objects: [] }) });

const counts = {
  reports: DAMAGE_REPORTS.map(({ id }) => ({
    duplicateOf: '',
    halfDestroyed: 0,
    id,
    lost: id === 'r16' ? 12 : 0,
    uninhabitable: 0,
  })),
};

// Only the AI binding is fake: it answers as Workers AI's JSON mode does, with the parsed object.
const fakeAi = (answer: () => Promise<object>) => {
  const calls: Array<{ inputs: unknown; model: string; options: unknown }> = [];
  const ai: OracleAi = {
    run: async (model, inputs, options) => {
      calls.push({ inputs, model, options });

      return answer();
    },
  };

  return { ai, calls };
};

const run = (ai: OracleAi | undefined, now = new Date('2026-12-10T00:00:00Z')) =>
  recordAttestationOnce({
    ai,
    client,
    fetcher: weatherFetch,
    gatewayId: 'ai',
    master: 'configured',
    now,
  });

const storedRow = async () =>
  (await db.select().from(reliefOracle).where(eq(reliefOracle.event, event)))[0];

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi';

beforeEach(() => {
  kvStore.clear();
  clearTables('relief_oracle', 'relief_reservation');
});

afterEach(() => {
  vi.useRealTimers();
});

test('without an AI binding nothing is asked or recorded, so the page says the assessment is unavailable', async () => {
  expect(await run(undefined)).toBe('unavailable');
  expect(await readStoredAttestation()).toBeNull();
  expect(await storedAttestationHash()).toBeNull();
});

test('the model is asked once per event, through the gateway, and its attestation is kept', async () => {
  const { ai, calls } = fakeAi(async () => ({ response: counts }));

  expect(await run(ai)).toBe('recorded');
  expect(await run(ai)).toBe('exists');
  expect(calls).toEqual([
    {
      inputs: oracleRequest(DAMAGE_REPORTS),
      model: ORACLE_MODEL,
      options: { gateway: { id: 'ai' } },
    },
  ]);

  const text = (await readStoredAttestation())!;

  expect(await storedAttestationHash()).toBe(sha256Hex(text));
  expect(checkAttestation(text, ORACLE_SCENARIO).every((item) => item.ok)).toBe(true);
  // The five wards are in Tokyo: the provider's Tokyo run is quoted with its anchored hash, and weather is no longer
  // listed as unavailable. The scores read none of it.
  expect(JSON.parse(text).weather).toMatchObject({
    city: 'tokyo',
    runId: 'run_33aP5ka4dv',
    snapshotSha256: 'a56a35e0e5ac2dd2607e911b028c971dd67dc3cb824dde675d2859a71eb3789b',
  });
  expect(JSON.parse(text).unavailable).not.toContain('weather');
  expect(JSON.parse(text).input.residentReports).toEqual({
    'chiyoda-marunouchi': 0,
    'edogawa-hirai': 0,
    'koto-toyosu': 0,
    'sumida-kyojima': 0,
    'taito-asakusa': 0,
  });
});

test('two runs at once ask the model once and record one attestation', async () => {
  const { ai, calls } = fakeAi(async () => ({ response: counts }));

  const results = await Promise.all([run(ai), run(ai)]);

  expect(results.filter((result) => result === 'recorded')).toHaveLength(1);
  expect(calls).toHaveLength(1);
  expect(await db.select().from(reliefOracle)).toHaveLength(1);
});

test('a run that finishes second keeps the first attestation, even when it got past the reservation', async () => {
  const first = '{"version":"xrpeco-damage-oracle/1","wards":[]}';
  // Another location's run, whose reservation this one outlived, records while this one waits for the model.
  const { ai } = fakeAi(async () => {
    await db.insert(reliefOracle).values({
      attestation: first,
      createdAt: new Date(0),
      event,
      sha256: sha256Hex(first),
    });

    return { response: counts };
  });

  expect(await run(ai)).toBe('exists');
  expect(await readStoredAttestation()).toBe(first);
  expect(await storedAttestationHash()).toBe(sha256Hex(first));
});

test('a run after the attestation is recorded changes nothing, whenever it runs', async () => {
  const { ai, calls } = fakeAi(async () => ({ response: counts }));

  await run(ai);
  const recorded = await storedRow();

  expect(await run(ai, new Date('2026-12-11T00:00:00Z'))).toBe('exists');
  expect(await storedRow()).toEqual(recorded);
  expect(calls).toHaveLength(1);
});

test.each([
  [
    'the attestation',
    () =>
      vi.spyOn(db, 'select').mockImplementationOnce(() => {
        throw new Error('D1_ERROR');
      }),
  ],
  ['the retry wait', () => vi.spyOn(kv, 'get').mockRejectedValueOnce(new Error('KV down'))],
])(
  'an error reading %s ends the run as failed, never as "none yet", and asks nothing',
  async (_, breakRead) => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { ai, calls } = fakeAi(async () => ({ response: counts }));

    breakRead();

    expect(await run(ai)).toBe('failed');
    expect(calls).toEqual([]);
    expect(await readStoredAttestation()).toBeNull();
    expect(logged).toHaveBeenCalledWith('relief oracle: storage error', expect.any(Error));
  },
);

test('unread resident reports fail the run and wait an hour, so a hiccup never records 0 reports for good', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const { ai, calls } = fakeAi(async () => ({ response: counts }));
  const down = fakeLedger({
    account_objects: () => {
      throw new Error('noNetwork');
    },
  });

  expect(
    await recordAttestationOnce({
      ai,
      client: down.client,
      fetcher: weatherFetch,
      gatewayId: 'ai',
      master: 'configured',
    }),
  ).toBe('failed');
  expect(await run(ai)).toBe('waiting');
  expect(calls).toEqual([]);
  expect(await readStoredAttestation()).toBeNull();
  expect(logged).toHaveBeenCalledWith('relief oracle: resident reports unread', expect.any(Error));
});

test('a failed call records nothing and waits an hour before asking again', async () => {
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 10), toFake: ['Date'] });
  const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const failing = fakeAi(async () => {
    throw new Error('3040: capacity temporarily exceeded');
  });

  expect(await run(failing.ai)).toBe('failed');
  expect(await run(failing.ai)).toBe('waiting');
  expect(failing.calls).toHaveLength(1);
  expect(await readStoredAttestation()).toBeNull();
  expect(logged).toHaveBeenCalledWith('relief oracle: model call failed', expect.any(Error));

  vi.setSystemTime(Date.now() + 3_599_000);
  expect(await run(failing.ai)).toBe('waiting');
  vi.setSystemTime(Date.now() + 1000);
  expect(await run(fakeAi(async () => ({ response: counts })).ai)).toBe('recorded');
});

test('an answer that is not the counts is never recorded as an assessment', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const { ai } = fakeAi(async () => ({ response: 'Sumida looks badly hit.' }));

  expect(await run(ai)).toBe('failed');
  expect(await storedAttestationHash()).toBeNull();
  expect(logged).toHaveBeenCalledWith(
    'relief oracle: unusable answer',
    '{"response":"Sumida looks badly hit."}',
  );
});

test('the ledger anchor is the first grant escrow recorded with the attestation’s hash, and never changes', async () => {
  await run(fakeAi(async () => ({ response: counts })).ai);
  const sha256 = (await storedAttestationHash())!;

  await recordAnchor({ createHash: 'B'.repeat(64), sha256: '0'.repeat(64) });
  expect((await readPublished(false)).anchor).toBeNull();

  await Promise.all([
    recordAnchor({ createHash: 'C'.repeat(64), sha256 }),
    recordAnchor({ createHash: 'D'.repeat(64), sha256 }),
  ]);
  await recordAnchor({ createHash: 'E'.repeat(64), sha256 });

  expect((await readPublished(false)).anchor).toBe('C'.repeat(64));
});

test('the cron pins the recorded attestation to IPFS once, with its own Pinata key', async () => {
  const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ IpfsHash: CID }));
  vi.stubGlobal('fetch', fetchMock);

  await pinAttestation('jwt');
  expect(fetchMock).not.toHaveBeenCalled();

  await run(fakeAi(async () => ({ response: counts })).ai);
  await pinAttestation(undefined);
  expect(fetchMock).not.toHaveBeenCalled();

  await pinAttestation('jwt');
  await pinAttestation('jwt');

  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(fetchMock.mock.calls[0]![1]?.headers).toMatchObject({ authorization: 'Bearer jwt' });
  // IPFS holds the published string byte for byte, so hashing the copy gives the memo's `orc`.
  const file = (fetchMock.mock.calls[0]![1]!.body as FormData).get('file') as Blob;
  const published = await readPublished(false);
  expect(await file.text()).toBe(published.attestation);
  expect(published.ipfs).toBe(`ipfs://${CID}`);
});

test('a failed pin is logged and leaves the attestation without an IPFS copy', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>().mockResolvedValue(new Response('', { status: 401 })),
  );

  await run(fakeAi(async () => ({ response: counts })).ai);
  await pinAttestation('expired');

  expect((await readPublished(false)).ipfs).toBeNull();
  expect(logged).toHaveBeenCalledWith('relief oracle: not pinned to IPFS', event);
});
