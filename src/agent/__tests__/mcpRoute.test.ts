import { type Handler, Hono } from 'hono';
import * as v from 'valibot';
import { beforeEach, expect, onTestFinished, test, vi } from 'vite-plus/test';
import type { JsonValue } from 'xrp-dev/x402';
import {
  anpi,
  campaign,
  campaignLedger,
  campaignPayee,
  campaignUpdate,
  ledgerFlow,
  rlusdFlow,
} from '../../../db/schema.ts';
import { POST } from '../../../routes/mcp.ts';
import { signedReportMessage } from '../../campaign/proofName.ts';
import { releaseLink } from '../../campaign/release.ts';
import { hash, partialFake, testWallet } from '../../test/fakes.ts';
import { clearTables, db, seedUser } from '../../test/sqliteDb.ts';
import { ECO_APP } from '../../xrpl/app.ts';
import { hexUtf8, utf8 } from '../../xrpl/hex.ts';
import { XRPECO_SOURCE_TAG } from '../../xrpl/meaning.ts';
import { MCP_HISTORY_PAGES, mcpTools, toolOutput } from '../tools.ts';

vi.mock('void/db', () => import('../../test/voidDb.ts'));

// No seeds: this deployment then accepts only the mock municipality (RELIEF_ISSUER) on testnet. One test sets the
// verifier's seed, so the thank-you crane has an issuer to be read from.
const seeds = vi.hoisted(() => ({ verifier: undefined as string | undefined }));

vi.mock('void/env', () => ({
  env: new Proxy(
    {},
    {
      get: (_, key) =>
        key === 'XRPL_NETWORK'
          ? 'xrpl:testnet'
          : key === 'XRPL_VERIFIER_SEED'
            ? seeds.verifier
            : String(key).endsWith('_SEED')
              ? undefined
              : 'e',
    },
  ),
}));

// simulate_tx reaches the preset node, which supports the simulate RPC. The node with the whole history knows a
// transaction that the preset one has already forgotten. Its account_tx always says there is more, so my_gifts reads
// its full page allowance; the test counts those reads.
// `kaiho`: the boxes the verifier's release credential names, each with its URI (hex). No other box holds one.
// `kaihoDown`: the ledger cannot be read for them.
const history = vi.hoisted(() => ({
  kaihoDown: false,
  kaiho: {} as Record<string, string>,
  pages: 0,
  reliefReads: 0,
}));

vi.mock('../../xrpl/serverClient.ts', async () => {
  const { fakeLedger: ledger } = await import('../../test/fakes.ts');
  const { CREDENTIALS } = await import('../../xrpl/credential.ts');

  return {
    historyClient: () =>
      ledger({
        // The verifier's release credentials, read in one go; else the relief donors' escrows, read once per donor
        // each time relief_status reads the ledger.
        account_objects: ({ account, type }) => {
          if (type === 'credential') {
            if (history.kaihoDown) {
              throw new Error('noNetwork');
            }

            return {
              account_objects: Object.entries(history.kaiho).map(([subject, uri]) => ({
                CredentialType: CREDENTIALS.KAIHO,
                Flags: 0,
                Issuer: account,
                Subject: subject,
                URI: uri,
              })),
            };
          }

          history.reliefReads += 1;

          return { account_objects: [] };
        },
        account_tx: () => {
          history.pages += 1;

          return { marker: 'more', transactions: [] };
        },
        // Every account holds an accepted crane, and its DID names the mashiki box page on this test host.
        ledger_entry: ({ credential }) => {
          if (credential?.credential_type === CREDENTIALS.KAIHO) {
            if (history.kaihoDown) {
              throw new Error('noNetwork');
            }

            const uri = credential.subject ? history.kaiho[credential.subject] : undefined;

            if (uri === undefined) {
              throw new Error('entryNotFound');
            }

            return {
              index: 'KAIHO',
              node: {
                CredentialType: CREDENTIALS.KAIHO,
                Flags: 0,
                Issuer: credential.issuer,
                Subject: credential.subject,
                URI: uri,
              },
            };
          }

          return credential
            ? {
                index: 'CRANE',
                node: {
                  CredentialType: credential.credential_type,
                  Flags: 0x1_00_00, // lsfAccepted
                  Issuer: credential.issuer,
                  Subject: credential.subject,
                },
              }
            : {
                node: {
                  DIDDocument: Buffer.from(
                    '{"service":[{"type":"DonationBox","serviceEndpoint":"https://localhost/c/mashiki-shelter"}]}',
                  ).toString('hex'),
                },
              };
        },
        // Two credentials (ECO_DAIRI): one from the mock municipality, one from an issuer nobody lists.
        tx: ({ transaction }) =>
          // An EscrowFinish a keeper sent for a donor's escrow to the mashiki box: only its meta names the box.
          transaction === 'EF'.repeat(32)
            ? {
                Account: 'rcTSW8Cr24U2puW5wQvQmRyF338P74Moy',
                OfferSequence: 7,
                Owner: 'rGHebFDqAvXx869LjeJuzAdjkyt2MDn6C',
                TransactionType: 'EscrowFinish',
                meta: {
                  AffectedNodes: [
                    {
                      DeletedNode: {
                        FinalFields: {
                          Account: 'rGHebFDqAvXx869LjeJuzAdjkyt2MDn6C',
                          Amount: '3000000',
                          Destination: box,
                        },
                        LedgerEntryType: 'Escrow',
                      },
                    },
                  ],
                  TransactionResult: 'tesSUCCESS',
                },
                validated: true,
              }
            : transaction === 'C1'.repeat(32) || transaction === 'C2'.repeat(32)
              ? {
                  Account:
                    transaction === 'C1'.repeat(32)
                      ? 'rHdpvXnCaV2Wx55uLfBWJfscLQVnvoE7fu'
                      : 'rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh',
                  CredentialType: Buffer.from('ECO_DAIRI').toString('hex').toUpperCase(),
                  TransactionType: 'CredentialCreate',
                  meta: { TransactionResult: 'tesSUCCESS' },
                  validated: true,
                }
              : {
                  Account: 'rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh',
                  hash: 'AB'.repeat(32),
                  TransactionType: 'EscrowCreate',
                  validated: true,
                },
      }).client,
    serverClient: () =>
      ledger({
        simulate: () => ({
          engine_result: 'tesSUCCESS',
          engine_result_message: 'The simulated transaction would have been applied.',
          tx_json: { Fee: '12' },
        }),
      }).client,
  };
});

// Every GSI shelter tile holds one shelter, at Mashiki town hall.
vi.mock('../../geo/shelterTile.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../geo/shelterTile.ts')>()),
  shelterTile: async () =>
    Response.json([
      { a: '熊本県益城町宮園702', h: [1], lat: 32.792, lng: 130.817, n: '益城町役場' },
    ]),
}));

// P2P lists the quakes of all Japan, newest first: one felt only in 北海道, then one felt in 熊本県. Its newest
// tsunami bulletin lifts the one before it. JMA could not be read.
vi.mock('../../disaster/report.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../disaster/report.ts')>()),
  disasterReport: async (prefecture: string) => ({
    campaigns: [{ id: 'kumamoto-sonae', title: '熊本 備え募金' }],
    jma: null,
    office: '430000',
    p2p: {
      data: {
        eews: [],
        quakes: [
          {
            depth: 30,
            hypocenter: '十勝沖',
            lat: 42,
            lng: 144,
            magnitude: 6,
            maxScale: 50,
            prefectures: ['北海道'],
            time: '2026/12/08 10:00:00',
            tsunami: 'None',
          },
          {
            depth: 10,
            hypocenter: '熊本県熊本地方',
            lat: 32.7,
            lng: 130.8,
            magnitude: 5.5,
            maxScale: 55,
            prefectures: ['熊本県', '大分県'],
            time: '2026/12/07 09:00:00',
            tsunami: 'None',
          },
        ],
        tsunamis: [
          { areas: [], cancelled: true, time: '2026/12/08 12:00:00' },
          {
            areas: [
              {
                firstHeight: null,
                grade: 'Watch',
                immediate: false,
                maxHeight: '1ｍ',
                name: '北海道太平洋沿岸東部',
              },
            ],
            cancelled: false,
            time: '2026/12/08 10:05:00',
          },
        ],
      },
      fetchedAt: 0,
    },
    prefecture,
  }),
}));

// SAFETY: the route reads only the request body and URL and answers with c.json / c.body.
const app = new Hono().post('/mcp', partialFake<typeof POST, Handler>(POST));

const box = testWallet(40).address;
const payee = testWallet(41).address;

beforeEach(async () => {
  clearTables(
    'anpi',
    'campaign',
    'campaign_ledger',
    'campaign_payee',
    'campaign_update',
    'ledger_flow',
    'rlusd_flow',
  );
  await seedUser('organizer');
  await db.insert(campaign).values([
    {
      account: box,
      createdAt: new Date('2026-11-20T00:00:00Z'),
      id: 'mashiki-shelter',
      kind: 'RELIEF',
      ownerId: 'organizer',
      place: '益城町',
      prefecture: '熊本県',
      title: '益城町 避難所の毛布と水',
    },
    {
      account: testWallet(42).address,
      condition: 'C',
      createdAt: new Date('2026-11-01T00:00:00Z'),
      fulfillment: 'F',
      id: 'sendai-sonae',
      kind: 'SONAE',
      ownerId: 'organizer',
      prefecture: '宮城県',
      title: '仙台 備え募金',
    },
  ]);
  await db.insert(campaignPayee).values({
    address: payee,
    campaignId: 'mashiki-shelter',
    label: '益城町社会福祉協議会',
  });
});

// The JSON-RPC envelope: `result` stays unknown until a test walks into it with the schema of the answer it expects.
const envelope = v.object({
  error: v.optional(v.object({ code: v.optional(v.number()), message: v.string() })),
  id: v.optional(v.unknown()),
  jsonrpc: v.optional(v.literal('2.0')),
  // A JSON-RPC error reply carries no `result`; a test reads it only from a reply that has one.
  result: v.optional(v.unknown()),
});

type Envelope = v.InferOutput<typeof envelope>;

const toolResult = v.object({
  content: v.optional(v.array(v.object({ text: v.string(), type: v.string() }))),
  isError: v.optional(v.boolean()),
  structuredContent: v.optional(v.unknown()),
});

type ToolResult = v.InferOutput<typeof toolResult>;

const postRpc = async (body: JsonValue) => {
  const response = await app.request('http://localhost/mcp', {
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
    method: 'POST',
  });

  expect(response.status).toBe(200);

  return response.json();
};

const rpc = async (body: JsonValue): Promise<Envelope> => v.parse(envelope, await postRpc(body));

const rpcMany = async (bodies: ReadonlyArray<JsonValue>): Promise<Array<Envelope>> =>
  v.parse(v.array(envelope), await postRpc(Array.from(bodies)));

const call = (name: string, args: JsonValue) =>
  rpc({ id: 1, jsonrpc: '2.0', method: 'tools/call', params: { arguments: args, name } });

// The tool's own output schema, with its inferred type: a test reads exactly what `/mcp` promises for that tool.
const outputOf = toolOutput;

/** What one `tools/call` answered: `isError`, the text and the structured content, each narrowed on read. */
const resultOf = (reply: Envelope): ToolResult => v.parse(toolResult, reply.result);

const textOf = (reply: Envelope) => resultOf(reply).content?.[0]?.text ?? '';

/** The structured content as `unknown`, for assertions that compare a whole object. */
const sc = (reply: Envelope) => resultOf(reply).structuredContent;

/**
 * The structured content parsed with the tool's own output schema (the schema `/mcp` advertises), so a test reads the
 * fields the production contract promises. A list-rooted tool wraps its value as `{ result }` (MCP 2025-06-18).
 */
const structuredOf = <S extends v.GenericSchema>(schema: S, reply: Envelope): v.InferOutput<S> => {
  const { structuredContent } = resultOf(reply);
  const direct = v.safeParse(schema, structuredContent);

  if (direct.success) {
    return direct.output;
  }

  const wrapped = v.safeParse(v.object({ result: v.unknown() }), structuredContent);

  // A list-rooted tool wraps its value as `{ result }`; a failed parse below reports why.
  return v.parse(schema, wrapped.success ? wrapped.output.result : structuredContent);
};

const boxesOf = (reply: Envelope) => structuredOf(toolOutput('find_campaigns'), reply);

const toolEntry = v.looseObject({
  annotations: v.optional(
    v.looseObject({
      destructiveHint: v.optional(v.boolean()),
      openWorldHint: v.optional(v.boolean()),
      readOnlyHint: v.optional(v.boolean()),
      title: v.optional(v.string()),
    }),
  ),
  description: v.optional(v.string()),
  inputSchema: v.optional(v.looseObject({ type: v.optional(v.string()) })),
  name: v.string(),
  outputSchema: v.optional(
    v.looseObject({
      properties: v.optional(v.record(v.string(), v.looseObject({ type: v.optional(v.string()) }))),
      type: v.optional(v.string()),
    }),
  ),
  title: v.optional(v.string()),
});

type ToolEntry = v.InferOutput<typeof toolEntry>;

const toolsOf = (reply: Envelope): Array<ToolEntry> =>
  v.parse(v.object({ result: v.object({ tools: v.array(toolEntry) }) }), reply).result.tools;

const instructionsOf = (reply: Envelope): string =>
  v.parse(v.object({ result: v.object({ instructions: v.string() }) }), reply).result.instructions;

test('mcp: tools/list marks every tool read-only and gives xrp.eco tools a title and an output schema', async () => {
  const tools = toolsOf(await rpc({ id: 1, jsonrpc: '2.0', method: 'tools/list' }));
  const names = tools.map((tool) => tool.name);

  expect(names).toEqual(
    expect.arrayContaining([
      'simulate_tx',
      'batch_query',
      'describe_api',
      'run_code',
      'tx',
      'decode',
    ]),
  );
  expect(names.filter((name) => /sign|submit|wallet|faucet/.test(name))).toEqual([]);

  for (const tool of tools) {
    const annotations = tool.annotations ?? {};

    expect(annotations).toMatchObject({ destructiveHint: false, readOnlyHint: true });
    expect(annotations.title).toEqual(expect.any(String));
  }

  const own = tools.filter((tool) => mcpTools.some((entry) => entry.name === tool.name));

  expect(own).toHaveLength(mcpTools.length);

  for (const tool of own) {
    expect(tool.title).toEqual(expect.any(String));
    expect(tool.outputSchema?.type).toBe('object');
    expect(tool.inputSchema?.type).toBe('object');
  }

  const find = own.find((tool) => tool.name === 'find_campaigns');

  // A list cannot sit at the root of a 2025-06-18 outputSchema, so it is wrapped.
  expect(find?.outputSchema?.properties?.result?.type).toBe('array');
  expect(find?.annotations?.openWorldHint).toBe(false);
});

test('mcp: the generic tx tool finds a transaction only the full-history node still has', async () => {
  const reply = await call('tx', { transaction: 'AB'.repeat(32) });

  expect(resultOf(reply).isError).toBeFalsy();
  expect(textOf(reply)).toContain('EscrowCreate');
});

test('mcp: explain_tx of a credential gives its issuer’s trust in three layers, and only listed issuers are accepted', async () => {
  const listed = await call('explain_tx', { tx: 'C1'.repeat(32) });
  const fetchSpy = vi.spyOn(globalThis, 'fetch');
  const unlisted = await call('explain_tx', { tx: 'C2'.repeat(32) });
  // An unlisted issuer's DID URI is never followed: the public tool fetches nothing an arbitrary account points at.
  expect(fetchSpy).not.toHaveBeenCalled();
  fetchSpy.mockRestore();
  const other = await call('explain_tx', { tx: 'AB'.repeat(32) });

  // The ledger's DIDs here hold only a box document and no URI: no issuer document is found.
  expect(sc(listed)).toMatchObject({
    issuerTrust: { accepted: true, anchored: false, did: false, domain: null },
  });
  expect(sc(unlisted)).toMatchObject({
    issuerTrust: { accepted: false, anchored: false, did: false, domain: null },
  });
  expect(sc(other)).toMatchObject({ issuerTrust: null });
});

test('mcp: a town passed as the prefecture finds the box by its place instead of failing', async () => {
  const reply = await call('find_campaigns', { prefecture: '益城' });

  expect(resultOf(reply).isError).toBe(false);
  expect(structuredOf(outputOf('find_campaigns'), reply).map((box) => box.id)).toEqual([
    'mashiki-shelter',
  ]);
});

test('mcp: get_campaign finds a box by its title, even with characters lost to broken UTF-8', async () => {
  const reply = await call('get_campaign', { id: '益城町 \uFFFD\uFFFD所の毛布と水' });

  expect(resultOf(reply).isError).toBe(false);
  expect(sc(reply)).toMatchObject({ id: 'mashiki-shelter' });
  expect(resultOf(await call('get_campaign', { id: '存在しない募金箱' })).isError).toBe(true);
});

test('mcp: read_safety_report answers what an address published, and says so when it published nothing', async () => {
  const reporter = testWallet(43).address;

  await db.insert(anpi).values({
    address: reporter,
    at: 1_795_000_000,
    message: 'm',
    note: '避難所にいます',
    publicKey: 'k',
    signature: 's',
    status: 'EVACUATED',
  });

  const found = await call('read_safety_report', { address: reporter });

  expect(sc(found)).toMatchObject({
    found: true,
    note: '避難所にいます',
    status: 'EVACUATED',
    url: `http://localhost/anpi/${reporter}`,
  });

  const none = await call('read_safety_report', { address: testWallet(44).address });

  expect(sc(none)).toMatchObject({ found: false, status: null });
  expect(resultOf(await call('read_safety_report', { address: '山田 花子' })).isError).toBe(true);
});

test('mcp: a tool answers with structuredContent that matches its schema and its JSON text', async () => {
  const reply = await call('find_campaigns', { prefecture: '熊本' });
  const boxes = structuredOf(outputOf('find_campaigns'), reply);

  expect(resultOf(reply).isError).toBe(false);
  expect(boxes).toEqual(JSON.parse(textOf(reply)));

  expect(boxes).toEqual([
    expect.objectContaining({ id: 'mashiki-shelter', kind: 'RELIEF', prefecture: '熊本県' }),
  ]);
});

test('mcp: batch_query feeds one read into the next with $ref', async () => {
  const reply = await call('batch_query', {
    calls: [
      { args: { prefecture: '熊本県' }, name: 'find_campaigns' },
      { args: { id: { $ref: '/0/0/id' } }, name: 'get_campaign' },
      { args: { topic: 'fees' }, name: 'app_guide' },
    ],
  });

  const [, detail, guide] = structuredOf(outputOf('batch_query'), reply).results;

  if (!detail || !('result' in detail)) {
    throw new Error('the second batch call must answer with a result');
  }

  v.parse(outputOf('get_campaign'), detail.result);

  expect(detail.result).toMatchObject({
    did: 'names_this_box',
    id: 'mashiki-shelter',
    payees: [{ address: payee, label: '益城町社会福祉協議会' }],
    title: '益城町 避難所の毛布と水',
    url: 'http://localhost/c/mashiki-shelter',
  });
  expect(guide).toMatchObject({ name: 'app_guide', result: { topic: 'fees' } });
});

test('mcp: a batch cannot reach prepare_donation, a generic XRPL tool or another batch, nor the network', async () => {
  const fetchSpy = vi.spyOn(globalThis, 'fetch');

  const reply = await call('batch_query', {
    calls: [
      { args: { campaignId: 'mashiki-shelter', xrp: '5' }, name: 'prepare_donation' },
      { args: { tx_blob: '12' }, name: 'decode' },
      { args: { calls: [{ name: 'find_campaigns' }] }, name: 'batch_query' },
      { args: { id: { $ref: '/4/0/id' } }, name: 'get_campaign' },
      { name: 'find_campaigns' },
      { args: { id: { $ref: '/4/0/constructor' } }, name: 'get_campaign' },
    ],
  });

  expect(sc(reply)).toMatchObject({
    results: [
      {
        error: expect.stringContaining('prepare_donation cannot run in a batch'),
        name: 'prepare_donation',
      },
      { error: expect.stringContaining('decode cannot run in a batch'), name: 'decode' },
      { error: expect.stringContaining('batch_query cannot run in a batch'), name: 'batch_query' },
      { error: expect.stringContaining('earlier call'), name: 'get_campaign' },
      {
        name: 'find_campaigns',
        result: expect.arrayContaining([expect.objectContaining({ id: 'mashiki-shelter' })]),
      },
      { error: expect.stringContaining('points at nothing'), name: 'get_campaign' },
    ],
  });
  expect(fetchSpy).not.toHaveBeenCalled();
});

test('mcp: simulate_tx dry-runs inside a JSON-RPC batch and never reports itself applied or validated', async () => {
  const replies = await rpcMany([
    {
      id: 'sim',
      jsonrpc: '2.0',
      method: 'tools/call',
      params: {
        arguments: {
          tx: {
            Account: testWallet(43).address,
            Amount: '5000000',
            Destination: box,
            TransactionType: 'Payment',
          },
        },
        name: 'simulate_tx',
      },
    },
    { id: 'ping', jsonrpc: '2.0', method: 'ping' },
  ]);

  expect(replies).toEqual([
    {
      id: 'sim',
      jsonrpc: '2.0',
      result: expect.objectContaining({
        isError: false,
        structuredContent: {
          engineResult: 'tesSUCCESS',
          engineResultMessage: 'The simulated transaction would have been applied.',
          feeDrops: '12',
          humanSummary: expect.any(String),
          mode: 'xrpl-simulate-rpc',
          network: 'xrpl:testnet',
          wouldSucceed: true,
        },
      }),
    },
    { id: 'ping', jsonrpc: '2.0', result: {} },
  ]);
});

test('mcp: describe_api types the batchable tools, arguments and results, without prepare_donation', async () => {
  const { types } = structuredOf(
    outputOf('describe_api'),
    await call('describe_api', { tools: ['find_campaigns', 'prepare_donation'] }),
  );

  expect(types).toContain('declare namespace tools {');
  expect(types).toContain('function find_campaigns(args?:');
  expect(types).toContain('url: string');
  expect(types).not.toContain('function prepare_donation');
  // A name it cannot give is said out loud, with the names it can, instead of an empty namespace.
  expect(types).toContain('// Not available: ["prepare_donation"]');
  expect(types).toContain('get_campaign');
});

test('mcp: my_gifts types its RLUSD and relief rows, so a script need not guess their fields', async () => {
  const { types } = structuredOf(
    outputOf('describe_api'),
    await call('describe_api', { tools: ['my_gifts'] }),
  );

  expect(types).toContain('rlusd: string');
  expect(types).toContain('escrowedRlusd: number');
  expect(types).not.toContain('Array<unknown>');
});

test('mcp: run_code runs QuickJS against read-only tools, with no network, and returns schema-valid structuredContent', async () => {
  const fetchSpy = vi.spyOn(globalThis, 'fetch');

  const reply = await call('run_code', {
    code: `
      const boxes = await tools.find_campaigns({ prefecture: '熊本県' });
      const detail = await tools.get_campaign({ id: boxes[0].id });
      const guide = await tools.app_guide({ topic: 'fees' });
      console.log('checked:' + detail.id);
      return { id: detail.id, payee: detail.payees[0].label, topic: guide.topic };
    `,
  });

  const run = structuredOf(outputOf('run_code'), reply);

  expect(resultOf(reply).isError).toBe(false);
  expect(run).toMatchObject({
    logs: ['checked:mashiki-shelter'],
    value: { id: 'mashiki-shelter', payee: '益城町社会福祉協議会', topic: 'fees' },
  });
  expect(run.calls.map((call) => call.name)).toEqual([
    'find_campaigns',
    'get_campaign',
    'app_guide',
  ]);
  expect(fetchSpy).not.toHaveBeenCalled();
});

test('mcp: run_code cannot call run_code from inside itself', async () => {
  const reply = await call('run_code', {
    code: "return await tools.run_code({ code: 'return 1;' });",
  });

  expect(resultOf(reply).isError).toBe(true);
  expect(textOf(reply)).toContain('run_code does not exist');
});

test('mcp: a tool failure stays a tool result, with no structuredContent', async () => {
  const reply = await call('get_campaign', { id: 'no-such-box' });

  expect(resultOf(reply)).toEqual({
    content: [{ text: expect.any(String), type: 'text' }],
    isError: true,
  });
});

test('mcp: an unknown tool or method is a JSON-RPC error, a bad argument is a tool result, a notification gets no body', async () => {
  const replies = await rpcMany([
    { id: 1, jsonrpc: '2.0', method: 'tools/call', params: { arguments: {}, name: 'sign_tx' } },
    { id: 2, jsonrpc: '2.0', method: 'resources/list' },
    {
      id: 3,
      jsonrpc: '2.0',
      method: 'tools/call',
      params: { arguments: { lat: 99, lng: 0 }, name: 'shelters_near' },
    },
  ]);

  expect(replies).toEqual([
    { error: { code: -32_602, message: 'Unknown tool' }, id: 1, jsonrpc: '2.0' },
    {
      error: { code: -32_601, message: expect.stringContaining('resources/list') },
      id: 2,
      jsonrpc: '2.0',
    },
    { id: 3, jsonrpc: '2.0', result: expect.objectContaining({ isError: true }) },
  ]);

  const notification = await app.request('http://localhost/mcp', {
    body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    headers: { 'content-type': 'application/json' },
    method: 'POST',
  });

  expect(notification.status).toBe(202);
  expect(await notification.text()).toBe('');
});

const post = (body: JsonValue, origin: string) =>
  app.request('http://localhost/mcp', {
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json', origin },
    method: 'POST',
  });

test('mcp: a browser page on another origin and an oversized batch are refused before any tool runs', async () => {
  const here = 'http://localhost';

  const ping = { id: 1, jsonrpc: '2.0', method: 'ping' };
  const foreign = await post(ping, 'https://evil.example');

  expect(foreign.status).toBe(403);
  expect((await post(ping, here)).status).toBe(200);
  expect((await post([ping, ping, ping, ping, ping], here)).status).toBe(200);

  const tooMany = await post([ping, ping, ping, ping, ping, ping], here);

  expect(tooMany.status).toBe(400);
  expect(await tooMany.json()).toMatchObject({ error: { code: -32_600 } });

  const codeCall = {
    id: 2,
    jsonrpc: '2.0',
    method: 'tools/call',
    params: { arguments: { code: 'return 1;' }, name: 'run_code' },
  };
  const twoCodeCalls = await post([codeCall, { ...codeCall, id: 3 }], here);

  expect(twoCodeCalls.status).toBe(400);
  expect(await twoCodeCalls.json()).toMatchObject({
    error: { code: -32_600, message: 'At most 1 run_code call per request' },
  });
});

// One HTTP request is one rate-limit token, but 5 batch_query messages of 6 my_gifts each would read about 360
// pages of account history. The request has one shared allowance; calls past it are refused, not run.
test('mcp: one request reads at most its allowance of account history across batched my_gifts', async () => {
  history.pages = 0;
  const gifts = Array.from({ length: 6 }, (_, index) => ({
    args: { account: testWallet(60 + index).address },
    name: 'my_gifts',
  }));
  const batch = Array.from({ length: 5 }, (_, id) => ({
    id,
    jsonrpc: '2.0',
    method: 'tools/call',
    params: { arguments: { calls: gifts }, name: 'batch_query' },
  }));

  await rpc(batch);

  expect(history.pages).toBeLessThanOrEqual(MCP_HISTORY_PAGES);
  expect(history.pages).toBeGreaterThan(0);
});

const notoBox = (n: number) => ({
  account: testWallet(70 + n).address,
  createdAt: new Date(Date.UTC(2026, 9, 1 + n)),
  id: `noto-${n}`,
  kind: 'RELIEF' as const,
  ownerId: 'organizer',
  prefecture: '石川県' as const,
  title: `能登 ${n}`,
});

test('mcp: find_campaigns pages ten boxes at a time and leaves closed boxes out unless asked', async () => {
  // Two statements: D1 binds at most 100 parameters per statement.
  await db.insert(campaign).values([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(notoBox));
  await db.insert(campaign).values([
    { ...notoBox(11), closedAt: new Date('2026-10-20T00:00:00Z'), id: 'noto-closed' },
    { ...notoBox(12), deadline: new Date('2026-10-31T00:00:00Z'), id: 'noto-ended' },
  ]);

  const first = await call('find_campaigns', { prefecture: '石川県' });
  const next = await call('find_campaigns', { offset: 10, prefecture: '石川県' });
  const all = await call('find_campaigns', { includeClosed: true, prefecture: '石川県' });

  expect(boxesOf(first).map((box) => box.id)).toEqual([
    'noto-10',
    'noto-9',
    'noto-8',
    'noto-7',
    'noto-6',
    'noto-5',
    'noto-4',
    'noto-3',
    'noto-2',
    'noto-1',
  ]);
  expect(boxesOf(next)).toEqual([expect.objectContaining({ closed: false, id: 'noto-0' })]);
  expect(boxesOf(all).slice(0, 3)).toEqual([
    expect.objectContaining({ closed: true, deadline: expect.any(String), id: 'noto-ended' }),
    expect.objectContaining({ closed: true, deadline: null, id: 'noto-closed' }),
    expect.objectContaining({ closed: false, id: 'noto-10' }),
  ]);
});

const kitchen = testWallet(90);
const signedBody = '炊き出しの食材を購入しました';

const reportProof = {
  app: ECO_APP,
  challenge: 'c',
  origin: 'http://localhost',
  publicKey: kitchen.publicKey,
  signature: kitchen.signMessage(
    utf8(
      signedReportMessage({
        campaignId: 'wajima-kitchen',
        challenge: 'c',
        origin: 'http://localhost',
        report: { body: signedBody, photo: null, txHashes: [hash(1)] },
      }),
    ),
  ),
};

test('mcp: get_campaign gives the trust signals of the box page, with RLUSD apart from XRP', async () => {
  const { entropyToSeed } = await import('xrp-dev/wallet');
  seeds.verifier = entropyToSeed(new Uint8Array(16).fill(91), 'ed25519');
  onTestFinished(() => {
    seeds.verifier = undefined;
  });

  const flow = { campaignId: 'wajima-kitchen', counterparty: payee, ledger: 10 };

  await db.insert(campaign).values({
    account: kitchen.address,
    createdAt: new Date('2026-10-01T00:00:00Z'),
    id: 'wajima-kitchen',
    kind: 'RELIEF',
    ownerId: 'organizer',
    prefecture: '新潟県',
    title: '輪島 炊き出し',
  });
  await db.insert(campaignLedger).values({
    checkedAt: 0,
    id: 'wajima-kitchen',
    paidOutDrops: 3_000_000,
    receivedDrops: 5_000_000,
    rlusdGifts: 1,
    rlusdMicro: 2_500_000,
  });
  await db.insert(ledgerFlow).values([
    { ...flow, direction: 'out', drops: 1_000_000, hash: hash(1), id: `w:${hash(1)}` },
    { ...flow, direction: 'out', drops: 1_000_000, hash: hash(2), id: `w:${hash(2)}` },
    { ...flow, direction: 'out', drops: 1_000_000, hash: hash(2), id: `w:${hash(2)}:1` },
    { ...flow, direction: 'in', drops: 5_000_000, hash: hash(3), id: `w:${hash(3)}` },
  ]);
  await db.insert(rlusdFlow).values({
    ...flow,
    direction: 'out',
    hash: hash(4),
    id: `w:${hash(4)}:rlusd`,
    micro: 1_000_000,
  });
  await db.insert(campaignUpdate).values([
    {
      body: signedBody,
      campaignId: 'wajima-kitchen',
      cid: 'bafyreport',
      createdAt: new Date('2026-10-05T00:00:00Z'),
      proof: reportProof,
      txHashes: [hash(1)],
    },
    {
      body: '毛布を配りました',
      campaignId: 'wajima-kitchen',
      createdAt: new Date('2026-10-03T00:00:00Z'),
      txHashes: [],
    },
  ]);

  const detail = await call('get_campaign', { id: 'wajima-kitchen' });
  const listed = await call('find_campaigns', { prefecture: '新潟県' });

  expect(sc(detail)).toMatchObject({
    closed: false,
    crane: 'held',
    paidOutRlusd: '1',
    paidOutXrp: '3',
    receivedRlusd: '2.5',
    receivedXrp: '5',
    reportCount: 2,
    spendingReports: [
      {
        ipfs: 'https://ipfs.io/ipfs/bafyreport',
        receiptCount: 1,
        receipts: [`http://localhost/tx/${hash(1)}`],
        signature: 'checked',
      },
      { ipfs: null, receiptCount: 0, receipts: [], signature: 'missing' },
    ],
    unreportedPayouts: { rlusd: 1, xrp: 1 },
  });
  expect(structuredOf(outputOf('find_campaigns'), listed)).toEqual([
    expect.objectContaining({ id: 'wajima-kitchen', paidOutRlusd: '1', receivedRlusd: '2.5' }),
  ]);
});

test('mcp: prepare_donation hands an outside client a link that opens the basket with the box and amount', async () => {
  const reply = await call('prepare_donation', { campaignId: 'mashiki-shelter', xrp: '5' });

  // A wallet outside the app signs this tx as is, so it carries the SourceTag every xrpeco transaction does.
  expect(structuredOf(outputOf('prepare_donation'), reply)).toMatchObject({
    signUrl: 'http://localhost/give?amount=5&to=mashiki-shelter',
    tx: { Amount: '5000000', Destination: box, SourceTag: XRPECO_SOURCE_TAG },
  });
});

test('mcp: disaster_info reports only the quakes felt in the prefecture, and no tsunami once the newest bulletin lifts it', async () => {
  const report = structuredOf(
    outputOf('disaster_info'),
    await call('disaster_info', { prefecture: '熊本' }),
  );

  expect(report).toEqual({
    campaigns: [
      { id: 'kumamoto-sonae', title: '熊本 備え募金', url: 'http://localhost/c/kumamoto-sonae' },
    ],
    headlines: 'JMA unavailable',
    prefecture: '熊本県',
    quakes: [
      {
        depthKm: 10,
        hypocenter: '熊本県熊本地方',
        magnitude: 5.5,
        maxIntensity: '6弱',
        time: '2026/12/07 09:00:00',
        tsunami: 'None',
      },
    ],
    tsunamis: [],
    warnings: 'JMA unavailable',
  });
});

test('mcp: one request reads the relief escrows from the ledger once, however many relief_status calls it holds', async () => {
  history.reliefReads = 0;
  const single = await call('relief_status', {});
  const perRead = history.reliefReads;

  expect(resultOf(single).isError).toBe(false);
  expect(perRead).toBeGreaterThan(0);

  history.reliefReads = 0;
  const reply = await call('batch_query', {
    calls: [{ name: 'relief_status' }, { name: 'relief_status' }, { name: 'relief_status' }],
  });
  const one = sc(single);

  expect(structuredOf(outputOf('batch_query'), reply).results).toEqual([
    { name: 'relief_status', result: one },
    { name: 'relief_status', result: one },
    { name: 'relief_status', result: one },
  ]);
  expect(history.reliefReads).toBe(perRead);
});

test('mcp: shelters_near credits the GSI as the source of its shelter data', async () => {
  const reply = await call('shelters_near', { lat: 32.79, lng: 130.82 });

  expect(structuredOf(outputOf('shelters_near'), reply)).toMatchObject({
    shelters: [{ address: '熊本県益城町宮園702', name: '益城町役場' }],
    source: expect.stringContaining('Geospatial Information Authority of Japan'),
  });
});

test('mcp: initialize names every listed tool with one example call', async () => {
  const hello = await rpc({
    id: 1,
    jsonrpc: '2.0',
    method: 'initialize',
    params: {
      capabilities: {},
      clientInfo: { name: 't', version: '1' },
      protocolVersion: '2025-06-18',
    },
  });
  const instructions = instructionsOf(hello);
  const tools = toolsOf(await rpc({ id: 2, jsonrpc: '2.0', method: 'tools/list' }));
  const guided = [...instructions.matchAll(/^- (\w+) \{.*\}: /gm)].map((line) => line[1]);

  expect(new Set(guided)).toEqual(new Set(tools.map((tool) => tool.name)));
  expect(guided).toHaveLength(tools.length);
  expect(instructions).toContain('- find_campaigns {"prefecture":"熊本県"}: Find donation boxes');
});

test('mcp: a pledge box is released when the ledger holds its release credential, whatever the database says', async () => {
  const { entropyToSeed } = await import('xrp-dev/wallet');
  seeds.verifier = entropyToSeed(new Uint8Array(16).fill(91), 'ed25519');
  const onLedger = testWallet(60).address;
  const onlyInDb = testWallet(61).address;
  history.kaiho = { [onLedger]: hexUtf8(releaseLink('kobe-sonae', '震度6強')) };
  onTestFinished(() => {
    seeds.verifier = undefined;
    history.kaiho = {};
    history.kaihoDown = false;
  });

  const pledgeBox = {
    condition: 'C',
    fulfillment: 'F',
    kind: 'SONAE',
    ownerId: 'organizer',
  } as const;

  await db.insert(campaign).values([
    {
      ...pledgeBox,
      account: onLedger,
      createdAt: new Date('2026-11-02T00:00:00Z'),
      id: 'kobe-sonae',
      prefecture: '兵庫県',
      title: '神戸 備え',
    },
    {
      ...pledgeBox,
      account: onlyInDb,
      createdAt: new Date('2026-11-01T00:00:00Z'),
      id: 'himeji-sonae',
      prefecture: '兵庫県',
      releasedAt: new Date('2026-12-01T00:00:00Z'),
      title: '姫路 備え',
      triggerNote: 'デモ',
    },
  ]);

  const listed = await call('find_campaigns', { prefecture: '兵庫県' });

  expect(structuredOf(outputOf('find_campaigns'), listed)).toEqual([
    expect.objectContaining({ id: 'kobe-sonae', released: true }),
    expect.objectContaining({ id: 'himeji-sonae', released: false }),
  ]);
  expect(sc(await call('get_campaign', { id: 'kobe-sonae' }))).toMatchObject({
    released: true,
    releaseNote: '震度6強',
  });
  expect(sc(await call('get_campaign', { id: 'himeji-sonae' }))).toMatchObject({
    released: false,
    releaseNote: null,
  });

  // The ledger is down: a released box is not called unreleased.
  history.kaihoDown = true;
  expect(
    structuredOf(
      outputOf('find_campaigns'),
      await call('find_campaigns', { prefecture: '兵庫県' }),
    ),
  ).toEqual([
    expect.objectContaining({ id: 'kobe-sonae', released: 'unknown' }),
    expect.objectContaining({ id: 'himeji-sonae', released: 'unknown' }),
  ]);
  expect(sc(await call('get_campaign', { id: 'kobe-sonae' }))).toMatchObject({
    released: 'unknown',
    releaseNote: null,
  });
});

test('mcp: explain_tx of an EscrowFinish sent by a keeper names the box that received it', async () => {
  const reply = await call('explain_tx', { tx: 'EF'.repeat(32) });

  expect(sc(reply)).toMatchObject({
    amount: '3 XRP',
    owner: 'rGHebFDqAvXx869LjeJuzAdjkyt2MDn6C',
    to: box,
    xrpEcoBoxes: [{ role: 'receiver', url: 'http://localhost/c/mashiki-shelter' }],
  });
});
