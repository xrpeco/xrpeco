// Rehearses the repeat-disaster top-up on testnet with the relief demo accounts (src/relief/engine.ts evaluateTopUp):
// a household that holds this disaster's eligibility credential gets the aftershock's, then the international pool's
// top-up escrow. `--duplicate` then submits a second copy of the aftershock credential by hand, which the ledger must
// refuse as a duplicate. Sends transactions: testnet only, with RELIEF_DEMO_SEED.
//
//   sh tools/run.sh tools/demo/repeat-disaster.ts <household id> [--duplicate]
//
// Prints each transaction's hash and result; read them back with `tx` on testnet.
/* eslint-disable no-console -- a command-line tool whose output is the report */
import { registerHooks } from 'node:module';
import { parseArgs } from 'node:util';
import { transformSync } from '@nkzw/fbtee-compiler';
import * as v from 'valibot';
import { autofill, submitAndWait } from 'xrp-dev/client';

// A loader hands back text, or bytes when it read the file from disk.
const moduleText = v.union([
  v.string(),
  v.pipe(
    v.instance(Uint8Array),
    v.transform((bytes) => new TextDecoder().decode(bytes)),
  ),
]);

// The relief modules build their messages with fbs, which only runs compiled. vpx and bun do not compile fbt, so the
// compiler the app's Vite plugin uses compiles every app module loaded after this point; that is why the app modules
// below are imported dynamically.
registerHooks({
  load(url, context, nextLoad) {
    const loaded = nextLoad(url, context);

    if (!url.startsWith('file:') || url.includes('/node_modules/') || loaded.source == null) {
      return loaded;
    }

    const source = v.parse(moduleText, loaded.source);

    if (!/fbt|fbs/.test(source)) {
      return loaded;
    }

    const path = new URL(url).pathname;

    const compiled = transformSync(path, source, {
      lang: path.endsWith('.tsx') ? 'tsx' : 'ts',
      sourceType: 'module',
    });

    if (compiled.errors.length > 0) {
      throw new Error(`${path}: ${compiled.errors.map(({ message }) => message).join('\n')}`);
    }

    return { ...loaded, source: compiled.code };
  },
});

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { duplicate: { default: false, type: 'boolean' } },
});

const [householdId] = positionals;

if (!householdId) {
  throw new Error('Usage: repeat-disaster.ts <household id> [--duplicate]');
}

const [
  { assertTestnet },
  { AFTERSHOCK_SCENARIO, RELIEF_ISSUER, RELIEF_SCENARIO },
  { buildEligibilityCredentialTx, evaluateEligibility, findHousehold, findZone },
  { createTopUpEscrow, issueEligibility },
  { reliefWallet },
  { historyClient },
  { readMyCredentials, risaiEventOf },
] = await Promise.all([
  import('../../db/demo/wallets.ts'),
  import('../../src/demo/scenario.ts'),
  import('../../src/relief/engine.ts'),
  import('../../src/relief/ledger.ts'),
  import('../../src/demo/keys.ts'),
  import('../../src/xrpl/serverClient.ts'),
  import('../../src/xrpl/credential.ts'),
]);

assertTestnet();

const master = process.env.RELIEF_DEMO_SEED;

if (!master) {
  throw new Error('RELIEF_DEMO_SEED is not set.');
}

const client = historyClient('xrpl:testnet');

const household = findHousehold(householdId);
const zone = household ? findZone(household.zoneId) : undefined;

if (!household || !zone) {
  throw new Error(`Unknown household "${householdId}".`);
}

const eligibility = evaluateEligibility(household, zone);

if (!eligibility.eligible) {
  throw new Error(`${household.id} does not qualify for the disaster, so it gets no top-up.`);
}

// The ECO_RISAI events the household holds on the ledger: issued by the relief issuer, accepted, not ended. The same
// rule as the top-up's own check (src/relief/ledger.ts heldEvents), so this run stops where the app would refuse.
const heldEvents = async () =>
  (await readMyCredentials(client, household.wallet)).flatMap((credential) => {
    const event = risaiEventOf(credential.CredentialType);

    return event !== null &&
      credential.Issuer === RELIEF_ISSUER &&
      credential.accepted &&
      !credential.expired
      ? [event]
      : [];
  });

const disasterEvent = RELIEF_SCENARIO.eventCode;
const aftershockEvent = AFTERSHOCK_SCENARIO.eventCode;

const held = await heldEvents();
console.log(`${household.id} holds before: ${held.join(', ') || 'none'}`);

if (!held.includes(disasterEvent)) {
  throw new Error(`${household.id} holds no credential for this disaster: issue it first.`);
}

if (held.includes(aftershockEvent)) {
  console.log('aftershock credential: already held, nothing issued');
} else {
  const issued = await issueEligibility(client, master, eligibility, {
    eventCode: aftershockEvent,
    origin: 'https://xrp.eco',
  });

  console.log('aftershock credential:', JSON.stringify(issued));
}

console.log(`${household.id} holds after the aftershock: ${(await heldEvents()).join(', ')}`);

const topUp = await createTopUpEscrow({
  client,
  eventCode: aftershockEvent,
  master,
  result: eligibility,
});

console.log('top-up:', JSON.stringify(topUp));

if (values.duplicate) {
  const issuer = reliefWallet(master, 'issuer');

  try {
    const tx = await autofill(
      client,
      buildEligibilityCredentialTx({
        eventCode: aftershockEvent,
        issuer: RELIEF_ISSUER,
        origin: 'https://xrp.eco',
        result: eligibility,
      }),
    );
    const signed = issuer.sign(tx);
    const duplicate = await submitAndWait(client, signed.tx_blob);

    console.log(
      `duplicate CredentialCreate ${duplicate.hash}: ${duplicate.transaction_result}`,
      duplicate.transaction_result === 'tecDUPLICATE' ? '(expected)' : '(UNEXPECTED)',
    );
  } finally {
    issuer.destroy();
  }
}
