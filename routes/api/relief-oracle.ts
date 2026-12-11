import { defineHandler } from 'void';
import { readPublished } from '../../src/relief/oracleRun.ts';

// The damage oracle's attestation for the scenario's event (src/relief/oracle.ts), read-only: one D1 row. `attestation`
// is the exact text whose SHA-256 each grant memo made after it carries as `orc`: hash the string, not a re-serialized
// copy. Null while none was recorded; `aiBinding` then says whether this deploy can ask a model at all. The cron pins
// the IPFS copy (src/relief/oracleRun.ts pinAttestation).
export const GET = defineHandler(async (c) =>
  // Written once and then only gains its anchor and IPFS copy, so a short shared cache costs nothing. Set on the 200
  // only: a failed D1 read must not be cached, and `c.header` before a plain return is dropped by Void anyway.
  c.json(await readPublished(Boolean(c.env.AI)), 200, { 'cache-control': 'public, max-age=15' }),
);
