/* eslint-disable no-console -- a command-line tool whose output is the report */
// Films each transaction flow end to end on the testnet: the sender's page, the receiver's page, and every
// transaction's page on the testnet explorer once the ledger has validated it with the expected result.
//
//   bun tools/demo/tx-videos.ts --url <BASE_URL> [--out tools/demo/out/tx] [--flows a,b] [--pace 1] [--headed]
//
// Flows live in tools/demo/tx-flows/*.flows.ts. Writes <out>/<flow>.mp4 and <out>/<flow>.json (the transactions it
// checked). Point --url at an instance of one's own (verify-eco.sh up), never at production.
//
// relief-offline-claim needs a free place among the relief issuer's 3 ECO_DAIRI proxies and stops before filming when
// there is none. TX_REVOKE_HELPER_PROXIES=1 lets it delete the soonest-ending helper's credential instead (never the
// scenario's proxy); that issuer is the shared testnet one production /relief reads, so ask its owner first.
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { type Flow, Studio } from './tx-flows/studio.ts';

const { values: args } = parseArgs({
  options: {
    flows: { type: 'string' },
    headed: { default: false, type: 'boolean' },
    out: { default: 'tools/demo/out/tx', type: 'string' },
    pace: { default: '1', type: 'string' },
    url: { type: 'string' },
  },
});

if (!args.url || !['localhost', '127.0.0.1'].includes(new URL(args.url).hostname)) {
  console.error('usage: bun tools/demo/tx-videos.ts --url http://localhost:<port> [--flows a,b]');
  process.exit(2);
}

const dir = new URL('tx-flows/', import.meta.url);
const all: Array<Flow> = [];

for (const file of readdirSync(dir)
  .filter((name) => name.endsWith('.flows.ts'))
  .sort()) {
  // SAFETY: every *.flows.ts module exports `flows: Array<Flow>`.
  const module = (await import(new URL(file, dir).href)) as { flows: Array<Flow> };
  all.push(...module.flows);
}

const wanted = args.flows?.split(',');
const unknown = wanted?.filter((name) => !all.some((flow) => flow.name === name)) ?? [];

if (unknown.length > 0) {
  console.error(
    `unknown flows: ${unknown.join(', ')}; known: ${all.map(({ name }) => name).join(', ')}`,
  );
  process.exit(2);
}

mkdirSync(args.out, { recursive: true });
const browser = await chromium.launch({ headless: !args.headed });
let failed = 0;

for (const flow of all.filter(({ name }) => !wanted || wanted.includes(name))) {
  const started = Date.now();
  const studio = new Studio(
    browser,
    args.url.replace(/\/$/, ''),
    `${args.out}/.work/${flow.name}`,
    Number(args.pace),
  );
  console.log(`${flow.name}: ${flow.title}`);

  try {
    await flow.run(studio);
    await studio.finish(`${args.out}/${flow.name}.mp4`);
    writeFileSync(
      `${args.out}/${flow.name}.json`,
      `${JSON.stringify({ name: flow.name, proofs: studio.proofs, title: flow.title }, null, 2)}\n`,
    );
    console.log(
      `PASS ${flow.name} (${Math.round((Date.now() - started) / 1000)} s, ${studio.proofs.length} tx)`,
    );
  } catch (error) {
    failed++;
    console.log(`FAIL ${flow.name}: ${error instanceof Error ? error.message : String(error)}`);
    await studio.finish(`${args.out}/${flow.name}.failed.mp4`).catch(() => undefined);
  }
}

await browser.close();
process.exit(failed > 0 ? 1 : 0);
