import * as v from 'valibot';
import { and, db, eq, isNull } from 'void/db';
import { kv } from 'void/kv';
import type { RpcClient } from 'xrp-dev/client';
import { reliefOracle } from '../../db/schema.ts';
import { registerAddress } from '../demo/keys.ts';
import { pinTextToIpfs } from '../lib/ipfs.ts';
import {
  buildAttestation,
  ORACLE_MODEL,
  oracleRequest,
  type PublishedOracle,
  sha256Hex,
} from './oracle.ts';
import { ORACLE_SLOT, reserveResident } from './reservation.ts';
import { ORACLE_SCENARIO } from './verify.ts';
import { wardReports } from './wardReports.ts';
import { readWeather } from './weather.ts';

// The attestation lives in D1 (relief_oracle), one row per event, inserted once and never rewritten: every grant memo
// made after it carries its SHA-256, and the ledger keeps those memos. Not KV: a run in another location can read KV's
// old "none yet" for up to a minute, and would then record a second text under a new hash.
const failedKey = (event: string) => `relief-oracle:${event}:failed`;

// After a failed run the next waits this long, so a model that keeps failing costs a call an hour, not one a minute.
const RETRY_SECONDS = 60 * 60;

const zonesCentre = (zones: ReadonlyArray<{ lat: number; lng: number }>) => ({
  lat: zones.reduce((sum, zone) => sum + zone.lat, 0) / zones.length,
  lng: zones.reduce((sum, zone) => sum + zone.lng, 0) / zones.length,
});

/** The Workers AI binding as the oracle uses it; tests pass a fake. */
export type OracleAi = {
  run(
    model: string,
    inputs: ReturnType<typeof oracleRequest>,
    options: { gateway: { id: string } },
  ): Promise<object>;
};

const { event } = ORACLE_SCENARIO;

const readRow = async () =>
  (await db.select().from(reliefOracle).where(eq(reliefOracle.event, event)))[0] ?? null;

/** The event's attestation text; null when none was recorded (no AI binding, not run yet, or every run failed). */
export const readStoredAttestation = async () => (await readRow())?.attestation ?? null;

/** What a new grant's memo carries as `orc`; null while no attestation exists. Only the hash: the cron asks every minute. */
export const storedAttestationHash = async () =>
  (
    await db
      .select({ sha256: reliefOracle.sha256 })
      .from(reliefOracle)
      .where(eq(reliefOracle.event, event))
  )[0]?.sha256 ?? null;

/**
 * Keeps the first grant escrow recorded with `sha256`, the attestation's hash, as its ledger anchor. Not always the
 * first on the ledger: a failed write, or two grants finishing out of order, leaves it to a later one carrying the hash.
 */
export const recordAnchor = ({ createHash, sha256 }: { createHash: string; sha256: string }) =>
  db
    .update(reliefOracle)
    .set({ anchor: createHash })
    .where(
      and(
        eq(reliefOracle.event, event),
        eq(reliefOracle.sha256, sha256),
        isNull(reliefOracle.anchor),
      ),
    );

/** What GET /api/relief-oracle publishes. */
export const readPublished = async (aiBinding: boolean) => {
  const row = await readRow();

  return {
    aiBinding,
    anchor: row?.anchor ?? null,
    attestation: row?.attestation ?? null,
    event,
    ipfs: row?.ipfs ?? null,
    sha256: row?.sha256 ?? null,
  } satisfies PublishedOracle;
};

/**
 * Pins the recorded attestation to IPFS once (Pinata), with the key the cron reads from its own bindings, and keeps the
 * URI. Nothing without a key, an attestation, or once a copy is kept; a failed pin is logged, and the cron tries again
 * at minute 30 of each hour.
 */
export const pinAttestation = async (jwt: string | undefined) => {
  const row = await readRow();

  if (!jwt || row === null || row.ipfs !== null) {
    return;
  }

  // The exact recorded string, not a re-serialized copy: its SHA-256 is the `orc` each grant memo carries.
  const pinned = await pinTextToIpfs({
    jwt,
    name: `xrpeco damage oracle ${event}`,
    text: row.attestation,
  });

  if (!pinned) {
    // eslint-disable-next-line no-console -- an expired PINATA_JWT or a spent quota shows here, nowhere else
    console.error('relief oracle: not pinned to IPFS', event);

    return;
  }

  await db
    .update(reliefOracle)
    .set({ ipfs: pinned.uri })
    .where(and(eq(reliefOracle.event, event), isNull(reliefOracle.ipfs)));
};

const aiAnswer = v.object({
  response: v.union([v.string(), v.record(v.string(), v.unknown())]),
});

type OracleRun = 'busy' | 'exists' | 'failed' | 'recorded' | 'unavailable' | 'waiting';

const failed = async (now: Date) => {
  await kv.put(failedKey(event), now.toISOString(), { ttl: RETRY_SECONDS });

  return 'failed' as const;
};

const askOnce = async ({
  ai,
  client,
  fetcher,
  gatewayId,
  master,
  now,
}: {
  ai: OracleAi;
  fetcher: typeof fetch;
  client: RpcClient;
  gatewayId: string;
  master: string;
  now: Date;
}): Promise<OracleRun> => {
  if ((await storedAttestationHash()) !== null) {
    return 'exists';
  }

  if ((await kv.get(failedKey(event))) !== null) {
    return 'waiting';
  }

  const release = await reserveResident(ORACLE_SLOT);

  if (!release) {
    return 'busy';
  }

  try {
    if ((await storedAttestationHash()) !== null) {
      return 'exists';
    }

    // Read before the model is asked: the attestation is never rewritten, so a count it could not read would score 0
    // resident reports in every ward for good.
    const residentReports = await wardReports({
      client,
      register: registerAddress(master),
      zones: ORACLE_SCENARIO.zones,
    }).catch((error: unknown) => {
      // eslint-disable-next-line no-console -- the only trace of why the hour's run recorded nothing
      console.error('relief oracle: resident reports unread', error);

      return null;
    });

    if (residentReports === null) {
      return await failed(now);
    }

    // Never fails the run: unread weather is listed as unavailable, as before it was connected.
    const weather = await readWeather(zonesCentre(ORACLE_SCENARIO.zones), fetcher);

    const answer = await ai
      .run(ORACLE_MODEL, oracleRequest(ORACLE_SCENARIO.reports), { gateway: { id: gatewayId } })
      .catch((error: unknown) => {
        // eslint-disable-next-line no-console -- the only trace of why the model gave no answer
        console.error('relief oracle: model call failed', error);

        return null;
      });

    const parsed = v.safeParse(aiAnswer, answer);
    const raw = parsed.success
      ? typeof parsed.output.response === 'string'
        ? parsed.output.response
        : JSON.stringify(parsed.output.response)
      : null;

    const text =
      raw === null
        ? null
        : buildAttestation({
            createdAt: now.toISOString(),
            gateway: gatewayId,
            raw,
            residentReports,
            scenario: ORACLE_SCENARIO,
            weather,
          });

    if (text === null) {
      if (answer !== null) {
        // eslint-disable-next-line no-console -- what the model answered instead of the counts, for the logs
        console.error('relief oracle: unusable answer', JSON.stringify(answer).slice(0, 300));
      }

      return await failed(now);
    }

    // First writer wins: a run that outlived its reservation and lost keeps the text the first one recorded.
    const inserted = await db
      .insert(reliefOracle)
      .values({ attestation: text, createdAt: now, event, sha256: sha256Hex(text) })
      .onConflictDoNothing()
      .returning({ event: reliefOracle.event });

    return inserted.length > 0 ? 'recorded' : 'exists';
  } finally {
    await release();
  }
};

/**
 * Asks the model once per event and keeps the attestation. Without an AI binding nothing is asked and nothing is
 * recorded: the page then says the assessment is unavailable, and the statute on the municipal tally works as before.
 * A failed or unusable answer, or unread resident reports, record nothing; the next try waits RETRY_SECONDS. A storage
 * error ends the run as failed, never as "none yet", and the next minute tries again.
 */
export const recordAttestationOnce = async ({
  ai,
  fetcher = fetch,
  now = new Date(),
  ...rest
}: {
  ai: OracleAi | undefined;
  client: RpcClient;
  /** For the weather provider; tests pass a fake. */
  fetcher?: typeof fetch;
  gatewayId: string;
  master: string;
  now?: Date;
}): Promise<OracleRun> => {
  if (!ai) {
    return 'unavailable';
  }

  try {
    return await askOnce({ ai, fetcher, now, ...rest });
  } catch (error) {
    // eslint-disable-next-line no-console -- D1 or KV failed mid-run; nothing was recorded
    console.error('relief oracle: storage error', error);

    return 'failed';
  }
};
