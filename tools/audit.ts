// A ledger audit: re-derives every relief grant and every donation box total from the XRPL ledger alone (no
// database, no app key) and compares them with what the app's public APIs claim.
//
//   vpx tools/audit.ts [--url https://xrp.eco] [--node <full-history JSON-RPC>] [--out audit.json]
//                      writes the report, <out>.sha256 (sha256sum format) and <out>.sig.json: the digest signed by
//                      an XRPL key, AUDIT_SEED if set, else a one-off key whose address is in the signature file.
//                      Exits 1 when the report has findings (CLEAN and PARTIAL exit 0; PARTIAL names the boxes it
//                      could not recount).
//   vpx tools/audit.ts --check audit.json
//                      recomputes the digest of a published report and checks its signature; prints the signer.
//
// Testnet only, like the relief demo. Reads only; sends nothing.
/* eslint-disable no-console -- a command-line tool whose output is the report */
import { readFile, writeFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { basename } from 'node:path';
import { parseArgs } from 'node:util';
import { transformSync } from '@nkzw/fbtee-compiler';
import * as v from 'valibot';
import { createRpcClient } from 'xrp-dev/client';
import { Wallet } from 'xrp-dev/wallet';
import { mapLimit } from '../src/lib/mapLimit.ts';
import type { OracleVerification } from '../src/relief/oracle.ts';
import { readAccountTx } from '../src/xrpl/ledger.ts';
import type { BoxHistory } from './auditReport.ts';

// A loader hands back text, or bytes when it read the file from disk.
const moduleText = v.union([
  v.string(),
  v.pipe(
    v.instance(Uint8Array),
    v.transform((bytes) => new TextDecoder().decode(bytes)),
  ),
]);

// The relief rules (src/relief/verify.ts) build their memo text with fbs, which only runs compiled. vpx strips the
// types but does not compile fbt, so the compiler the app's Vite plugin uses compiles every app module loaded after
// this point; that is why the relief modules below are imported dynamically.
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

const [
  { apiGrant, auditReport, auditSignatureSchema, reportProof, signAuditReport, verifyAuditReport },
  { readReliefGrants },
  { fetchPublishedOracle, OracleFetchError },
  { verifyGrantOracle },
] = await Promise.all([
  import('./auditReport.ts'),
  import('../src/relief/ledger.ts'),
  import('../src/relief/oracle.ts'),
  import('../src/relief/verify.ts'),
]);

const NETWORK = 'xrpl:testnet';

// Full history: the preset testnet node keeps only recent ledgers (src/index/indexer.ts reads the same Clio).
const DEFAULT_NODE = 'https://clio.altnet.rippletest.net:51234/';
const DEFAULT_URL = 'https://xrp.eco';

// 50 pages of 200: a box with more history is reported as history_cut rather than guessed at.
const HISTORY_PAGES = 50;

const { values: args } = parseArgs({
  options: {
    check: { type: 'string' },
    node: { default: DEFAULT_NODE, type: 'string' },
    out: { default: 'audit.json', type: 'string' },
    url: { default: DEFAULT_URL, type: 'string' },
  },
});

const checked = args.check;

if (checked) {
  const text = await readFile(checked, 'utf8');

  const signed = v.parse(
    auditSignatureSchema,
    JSON.parse(await readFile(`${checked}.sig.json`, 'utf8')),
  );

  const result = verifyAuditReport(text, signed);

  console.log(`sha256 ${result.digest}`);

  if (result.ok) {
    console.log(`Signed by ${result.signer}`);
    process.exit(0);
  } else {
    console.error(
      result.reason === 'signature'
        ? 'The signature does not match the digest.'
        : `The report was changed: it was signed as ${signed.digest}.`,
    );
    process.exit(1);
  }
}

const { out, url } = args;
const client = createRpcClient({ timeoutMs: 20_000, url: args.node });

const json = async (path: string) => {
  const response = await fetch(new URL(path, url));

  if (!response.ok) {
    throw new Error(`${path} answered ${response.status}`);
  }

  return response.json();
};

const feed = v.object({
  campaigns: v.array(
    v.object({
      account: v.optional(v.string()),
      donors: v.nullable(v.number()),
      id: v.string(),
      indexedLedger: v.optional(v.nullable(v.number())),
      openedAt: v.optional(v.number()),
      paidOutXrp: v.nullable(v.string()),
      receivedXrp: v.nullable(v.string()),
    }),
  ),
});

const reliefClaims = v.object({ grants: v.array(apiGrant) });

const readHistory = async (account: string): Promise<BoxHistory> => {
  let complete = false;

  const entries = await readAccountTx(client, account, HISTORY_PAGES, (_, more) => {
    complete = !more;
  });

  return { complete, entries };
};

const nowUnix = Date.now() / 1000;

// Spending reports with the box key's signature, as the box page reads them (POST /fate, the campaigns list). Each box's
// newest 200 reports: the most /fate hands out per page.
const reportPage = v.object({
  results: v.tuple([
    v.object({
      data: v.object({
        items: v.array(
          v.object({
            node: v.object({
              account: v.string(),
              id: v.string(),
              updates: v.object({
                items: v.array(
                  v.object({
                    node: v.object({
                      body: v.string(),
                      id: v.string(),
                      photo: v.nullable(v.string()),
                      proof: v.optional(v.nullable(reportProof), null),
                      txHashes: v.array(v.string()),
                    }),
                  }),
                ),
              }),
            }),
          }),
        ),
        pagination: v.object({ hasNext: v.boolean(), nextCursor: v.optional(v.string()) }),
      }),
    }),
  ]),
});

const readReports = async () => {
  const reports = [];
  let after: string | undefined;

  do {
    // react-doctor-disable-next-line react-doctor/async-await-in-loop
    const response = await fetch(new URL('/fate', url), {
      body: JSON.stringify({
        operations: [
          {
            args: { after, first: 10, updates: { first: 200 } },
            id: 'reports',
            kind: 'list',
            name: 'campaigns',
            select: [
              'id',
              'account',
              ...['body', 'id', 'photo', 'proof', 'txHashes'].map((field) => `updates.${field}`),
            ],
          },
        ],
        version: 3,
      }),
      headers: { 'content-type': 'application/json' },
      method: 'POST',
    });

    if (!response.ok) {
      throw new Error(`/fate answered ${response.status}`);
    }

    // react-doctor-disable-next-line react-doctor/async-await-in-loop
    const { data } = v.parse(reportPage, await response.json()).results[0];

    for (const { node: box } of data.items) {
      for (const { node: update } of box.updates.items) {
        reports.push({ ...update, account: box.account, campaignId: box.id });
      }
    }

    after = data.pagination.hasNext ? data.pagination.nextCursor : undefined;
  } while (after);

  return reports;
};

const [boxes, claimed, { complete: reliefComplete, grants: ledgerGrants }, reports, published] =
  await Promise.all([
    json('/api/agent-feed').then((body) => v.parse(feed, body).campaigns),
    json('/api/relief-ledger').then((body) => v.parse(reliefClaims, body).grants),
    readReliefGrants(client, nowUnix),
    readReports(),
    // A deploy from before the oracle answers 404, and its grants name no attestation either (NOT_RECORDED). Any other
    // failure stops the audit: one failed request must not report every oracle grant as DIVERGED.
    fetchPublishedOracle(new URL('/api/relief-oracle', url)).catch((error: unknown) => {
      if (error instanceof OracleFetchError && error.status === 404) {
        return null;
      }

      throw new Error('The damage oracle’s attestation could not be read, so the audit stopped.', {
        cause: error,
      });
    }),
  ]);

const histories = await mapLimit(boxes, 4, async (box) => ({
  feed: box,
  history: box.account && box.indexedLedger ? await readHistory(box.account) : null,
}));

// The damage oracle: each grant's memo (read here from the ledger node) names an attestation by its SHA-256; the
// attestation the app publishes must hash to it and recompute with the published code (src/relief/oracle.ts). Only
// that integrity counts as a finding; where the AI's counts give a ward other statute grounds than the municipal tally,
// the report notes it, since the tally decides the payout.
const oracleGrants = ledgerGrants.map((grant) => {
  const oracle = verifyGrantOracle({
    attestation: published?.attestation ?? null,
    memo: grant.memo,
  });

  return {
    agreement: oracle.verdict === 'PASS' ? oracle.agreement : null,
    failed: oracle.checks.filter((check) => !check.ok),
    id: grant.id,
    verdict: oracle.verdict,
  };
});

const oracleIds = (verdict: OracleVerification['verdict']) =>
  oracleGrants.filter((grant) => grant.verdict === verdict).map(({ id }) => id);

const disagreeingWards = [
  ...new Set(
    oracleGrants.flatMap(({ agreement }) => (agreement?.agrees === false ? [agreement.zone] : [])),
  ),
];

const base = auditReport({
  boxes: histories,
  generatedAt: new Date(nowUnix * 1000).toISOString(),
  network: NETWORK,
  relief: { api: claimed, attestation: published?.attestation ?? null, ledger: ledgerGrants },
  reports,
  url,
});

// The relief read stops at the donors' newest pages (src/relief/ledger.ts DONOR_PAGES): when a donor has older
// history, the check covers only the grants both sides read, and the report says so.
const report = {
  ...base,
  oracle: {
    attestationRead: published !== null,
    attestationSha256: published?.sha256 ?? null,
    diverged: oracleIds('DIVERGED'),
    disagreeingWards,
    grants: oracleGrants,
    notRecorded: oracleIds('NOT_RECORDED').length,
    passed: oracleIds('PASS').length,
  },
  reliefComplete,
  verdict: oracleIds('DIVERGED').length > 0 ? 'FINDINGS' : base.verdict,
};

const text = `${JSON.stringify(report, null, 2)}\n`;
const seed = process.env.AUDIT_SEED;

const wallet = seed
  ? Wallet.fromSeed(seed)
  : Wallet.fromEntropy(crypto.getRandomValues(new Uint8Array(16)));

const signed = signAuditReport(text, wallet);
const { digest } = signed;

await writeFile(out, text);

await writeFile(`${out}.sha256`, `${digest}  ${basename(out)}\n`);

await writeFile(`${out}.sig.json`, `${JSON.stringify(signed, null, 2)}\n`);

const count = (status: string) => report.boxes.filter((box) => box.status === status).length;

console.log(
  [
    `${report.verdict}: ${report.mismatches.length} mismatches, ${report.diverged.length} grants off the public rules`,
    `boxes: ${count('checked')} checked, ${count('history_cut')} history cut, ${count('not_indexed')} not indexed, ${count('unverifiable')} unverifiable`,
    `relief grants on the ledger: ${report.relief.grants}${reliefComplete ? '' : ' (newest history only; older claimed or returned grants not checked)'}`,
    `damage oracle: ${report.oracle.passed} PASS, ${report.oracle.diverged.length} DIVERGED, ${report.oracle.notRecorded} NOT RECORDED (made before the oracle)${published ? '' : '; no attestation published'}`,
    ...(disagreeingWards.length > 0
      ? [
          `  note: the AI's counts give other statute grounds than the municipal tally in ${disagreeingWards.join(', ')}; the tally decides the payout, so this is not a finding`,
        ]
      : []),
    `sha256 ${digest}  ${out}`,
    `signed by ${wallet.address}${seed ? '' : ' (one-off key)'}`,
  ].join('\n'),
);

for (const mismatch of report.mismatches) {
  console.log(
    `  ${mismatch.scope} ${mismatch.id} ${mismatch.field}: app ${mismatch.api}, ledger ${mismatch.ledger}`,
  );
}

process.exit(report.verdict === 'FINDINGS' ? 1 : 0);
