import { toJsonSchema } from '@valibot/to-json-schema';
import * as v from 'valibot';
import { defineHandler } from 'void';
import { createSelectSchema } from 'void/drizzle-valibot';
import type { JsonValue } from 'xrp-dev/x402';
import { anpi, news, post } from '../../db/schema.ts';
import packageJson from '../../package.json';
import { RESIDENCE_METHODS } from '../../src/identity/residence.ts';
import { PREFECTURES } from '../../src/lib/prefectures.ts';
import { renderPerOrigin } from '../../src/lib/renderCache.ts';
import { SOURCE_URL } from '../../src/lib/source.ts';
import { storedProxyReport } from '../../src/proxy/anpi.ts';
import { postBody as reliefLedgerBody } from '../../src/relief/requests.ts';
import { searchAnswer } from '../../src/search/search.ts';
import { postTrust } from '../../src/social/moderation.ts';
import { POST_VERDICTS } from '../../src/social/post.ts';
import { domainCheck } from '../../src/xrpl/domain.ts';
import { TOOL_GUIDE } from '../mcp.ts';
import { postBody as agentBody } from './agent.ts';
import {
  deleteBody as anpiDeleteBody,
  getQuery as anpiQuery,
  postBody as anpiBody,
} from './anpi.ts';
import {
  deleteBody as identityDeleteBody,
  postBody as identityBody,
  putBody as identityPutBody,
} from './authority.ts';
import { getQuery as iceQuery } from './call/ice.ts';
import { postBody as photoBody } from './campaign-photo.ts';
import { getQuery as disasterQuery } from './disaster.ts';
import { getQuery as domainQuery } from './domain.ts';
import { postBody as faucetBody } from './faucet.ts';
import { getQuery as fxQuery } from './fx.ts';
import { getQuery as reverseQuery } from './geo/reverse.ts';
import { getQuery as hankoQuery, postBody as hankoBody } from './hanko-nft.ts';
import { postBody as ipfsBody } from './ipfs.ts';
import { postBody as ledgerTouchBody } from './ledger-touch.ts';
import { getQuery as matchQuery, postBody as matchBody } from './match.ts';
import { getQuery as newsQuery } from './news.ts';
import { getQuery as postAuthorQuery, postBody as postAuthorBody } from './post-authors.ts';
import { postReportBody, reviewBody } from './post-reports.ts';
import {
  deleteBody as postsDeleteBody,
  getQuery as postsQuery,
  postBody as postsBody,
} from './posts.ts';
import {
  deleteBody as proxyDeleteBody,
  getQuery as proxyQuery,
  postBody as proxyBody,
} from './proxy-anpi.ts';
import { deleteBody as unsubscribeBody, postBody as subscribeBody } from './push/subscribe.ts';
import { postBody as reliefCosignBody } from './relief-cosign.ts';
import { postBody as reliefDemoBody } from './relief-demo.ts';
import { getQuery as searchQuery } from './search.ts';
import { getQuery as senbazuruQuery, postBody as senbazuruBody } from './senbazuru.ts';
import { getParams as shelterParams } from './shelters/[layer]/[x]/[y].ts';
import { txBody as simulateBody } from './simulate.ts';
import { getQuery as staffRolesQuery, putBody as staffRolesBody } from './staff-roles.ts';

// hono-openapi reads `describeRoute()` metadata off a Hono app it is handed; Void builds that app from `routes/` and
// never exposes it, so the spec is assembled here from the same valibot schemas the routes validate with.
// `errorMode: 'ignore'` drops what JSON Schema cannot say (transforms, custom checks); the route still enforces them.
// Left out on purpose, as they are not a JSON API: `/fate` and `/fate-live` (fate's own protocol, typed by its
// generated client), `/goshuin` (a 301 kept for NFTs minted before the rename) and `/call/[room].ws` (a WebSocket room).

type Schema = v.GenericSchema;

type JsonSchema = ReturnType<typeof toJsonSchema>;

const schemaOf = (schema: Schema, typeMode: 'input' | 'output') =>
  toJsonSchema(schema, { errorMode: 'ignore', target: 'draft-2020-12', typeMode });

type Hints = Record<string, { description?: string; example: string }>;

/**
 * Query and path validators are one object (or a union of objects); OpenAPI wants one parameter per key. `hints` gives
 * each one a sample and restates what a transform (`toNumber`, a range) kept out of the JSON Schema.
 */
const parameters = (where: 'path' | 'query', schema: Schema, hints: Hints = {}) => {
  const json = schemaOf(schema, 'input');
  // SAFETY: toJsonSchema only emits object schemas inside `anyOf` for a union of `v.object`s, never booleans.
  const objects = [json, ...((json.anyOf ?? []) as Array<JsonSchema>)];
  const required = new Set(json.required);

  return objects.flatMap((object) =>
    Object.entries(object.properties ?? {}).map(([name, property]) => ({
      in: where,
      name,
      required: where === 'path' || (object === json && required.has(name)),
      schema: property,
      ...hints[name],
    })),
  );
};

const body = (schema: Schema, example: JsonValue) => ({
  content: { 'application/json': { example, schema: schemaOf(schema, 'input') } },
  required: true,
});

/** One body schema with a named example per variant of it. */
const bodyOf = (schema: Schema, examples: Record<string, JsonValue>) => ({
  content: {
    'application/json': {
      examples: Object.fromEntries(
        Object.entries(examples).map(([name, value]) => [name, { value }]),
      ),
      schema: schemaOf(schema, 'input'),
    },
  },
  required: true,
});

const ok = (description: string, schema: Schema, example: JsonValue) => ({
  content: { 'application/json': { example, schema: schemaOf(schema, 'output') } },
  description,
});

const error = v.object({ error: v.string() });
const fail = (description: string, code: string) => ok(description, error, { error: code });
const done = ok('Accepted.', v.object({ ok: v.literal(true) }), { ok: true });
const empty = { description: 'Done; no body.' };

/** `requireVerifiedEmail`: a 403 whose `error` is the code, like every other refusal. */
const unverified = (description: string) =>
  ok(description, v.object({ error: v.literal('EMAIL_NOT_VERIFIED') }), {
    error: 'EMAIL_NOT_VERIFIED',
  });

/** Void's `requireAuth`; middleware/04.fallback.ts turns the bare 401 of an /api path into this body. */
const unauthorized = fail('Login required.', 'unauthorized');

/** `requireStaff`: 403 JSON error for non-staff accounts. */
const staffOnly = fail('Not a staff account (`staff_only`).', 'staff_only');

/** Added by middleware/03.limits.ts to every rate-limited write. */
const limited = {
  413: fail('Body larger than this route accepts (`too_large`).', 'too_large'),
  429: {
    ...fail('Too many writes from this IP in the last minute (`rate_limited`).', 'rate_limited'),
    headers: { 'retry-after': { schema: { type: 'string' } } },
  },
};

/** The same per-IP limit on a GET that hands out something costly; a GET has no body to cap. */
const limitedRead = { 429: limited[429] };

/** Void's validator: which part of the request failed (`params`, `query` or `body`) and why. */
const invalid = ok(
  'The input failed the validator.',
  v.object({
    error: v.literal('Validation failed'),
    issues: v.array(
      v.object({
        issues: v.array(v.object({ message: v.string(), path: v.optional(v.string()) })),
        slot: v.picklist(['params', 'query', 'body']),
      }),
    ),
  }),
  {
    error: 'Validation failed',
    issues: [
      { issues: [{ message: 'Not an XRP Ledger address.', path: 'address' }], slot: 'query' },
    ],
  },
);

/** middleware/04.fallback.ts gives the bare 404 of an /api path this body. */
const notFound = (description: string, path: string) =>
  ok(
    description,
    v.object({ error: v.literal('not_found'), path: v.string(), requestId: v.string() }),
    { error: 'not_found', path, requestId: 'a643ee230a176857' },
  );

/** Open to anyone; with a login it does more (the operation says what). */
const sessionOptional = [{}, { session: [] }];

const nullable = <T extends Schema>(schema: T) => v.nullable(schema);

const section = <T extends Schema>(data: T) => nullable(v.object({ data, fetchedAt: v.number() }));

const prefecture = v.picklist(PREFECTURES);

const quakes = v.object({
  eews: v.array(
    v.object({
      cancelled: v.boolean(),
      hypocenter: nullable(v.string()),
      magnitude: nullable(v.number()),
      prefectures: v.array(v.string()),
      time: v.string(),
    }),
  ),
  quakes: v.array(
    v.objectWithRest(
      {
        depth: nullable(v.number()),
        hypocenter: nullable(v.string()),
        lat: nullable(v.number()),
        lng: nullable(v.number()),
        magnitude: nullable(v.number()),
        maxScale: v.number(),
        prefectures: v.array(v.string()),
        time: v.string(),
      },
      v.unknown(),
    ),
  ),
  tsunamis: v.array(
    v.object({ areas: v.array(v.unknown()), cancelled: v.boolean(), time: v.string() }),
  ),
});

const warnings = v.object({
  headlines: v.array(v.string()),
  reportedAt: nullable(v.string()),
  warnings: v.array(
    v.object({
      areas: v.array(v.string()),
      fresh: v.boolean(),
      level: v.number(),
      name: v.string(),
    }),
  ),
});

const signed =
  'Signed by the wallet key `k`; anyone can verify `s` over `m` (`at` in signed messages is Unix seconds; see docs/security.md).';

const deletion =
  'Nothing expires; this is the only way out. `m` is `xrp.eco/delete/v1\\n<address>\\n<kind>\\n<id>\\n<at>`, signed by the key that signed the item, `at` (Unix seconds) within 10 minutes of now. Already gone: 200.';

// Synthetic and testnet-only. ADDRESS, HELPER and SPONSOR are the deterministic `testWallet(…)` of src/test/fakes.ts,
// whose keys are public: ADDRESS is a funded testnet account anyone can sign for, never an xrpeco account. The signed
// bodies carry real signatures over a fixed `at`: they fit their schemas, but a deletion only passes within 10 minutes
// of the signing time.
const ADDRESS = 'r3sNTMefq5gsRumMYsNznnX6yzzxVH6dTC';
const HELPER = 'rpjfAeE3DeeHPFnN2PgGFW5YxnZFAjrEyN';
// The live testnet account of the `amakusa-meals` box the examples name, so a reader who looks it up finds that box.
const BOX = 'rNSC3qPXpFLbdpJcjSznge66oemPTkH1wH';
const SPONSOR = 'rfPaNmieF15VqV752Q8qAc6ugtkKhWsA2R';
// The live testnet trusted issuers, as GET /api/issuers on xrp.eco answers.
const REGISTER = 'rKPwcCUANwJYGm9gQJLwQkatMTo82wTayk';
const RELIEF = 'rHdpvXnCaV2Wx55uLfBWJfscLQVnvoE7fu';
const VERIFIER = 'rfZ3kL6Brtwqbhay2W2snfpQo2qwZjzaMA';
const CAMPAIGN = 'amakusa-meals';
const CAMPAIGN_TITLE = '天草・芦北の地震 避難所に温かい夕食を';
const PLACE = '上天草市 大矢野総合体育館';
const PREFECTURE_NAME = '熊本県';
const PERSON = '山田 花子';
const AT = 1_795_000_000;
const GIFT = '1872E809CDC437F1E62ECEBF4A26E234137E957A8FE69C869B98B8C752543B0E';
const ESCROW = '8D8A97C4412537E9D992EBF19DD39FF1DF1F0C5751C8D62489F308FDD98DB8A8';
const TX = '9CC3E6438BF6B9C4FFB681EEE4445C496A9228C5C241BB5479CA2467FF9F9BB8';
const FULFILLMENT = `A0228020${TX}`;
const POST_ID = 'B3DFE2FBF5FF1BD1E96546778B3580679B19D716A4AD4A80321D36BD441FAF7D';
const UUID = 'e0eb6ec3-fd6d-4989-84b4-8b8094c269f6';
const PUSH_ENDPOINT = `https://fcm.googleapis.com/fcm/send/${UUID}`;
const ADDRESS_KEY = 'ED06895BEC3FDE4090F06D840770D888D49E3089B3757C4285E3851BC33964E0F9';
const HELPER_KEY = 'ED26D54D80051A116166CF76FEA87330D546680B875827B87AF1B1D58B9EB464E1';

const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR42mNkAAIAAAoAAv/lxKUAAAAASUVORK5CYII=';

const signedAnpi = {
  k: ADDRESS_KEY,
  m: `xrp.eco/anpi/v1\n${ADDRESS}\nSAFE\n${AT}\n無事です。公民館にいます`,
  s: '546D6A44917030C985844427D2E9EB7A19182B1BB9F63554A9CCC2342379C3569DDD2F4B058BE7515403E1751F8297B98FE2886BD92A423B81A4ED62A0D8C501',
};

const signedProxy = {
  k: HELPER_KEY,
  m: `xrp.eco/anpi-proxy/v1\n${HELPER}\nEVACUATED\n${AT}\n避難所にいます\n${PERSON}\nFAMILY`,
  s: 'D7E41828CE1D51DDDF9232C04DF0DF94BF9FF8AD9DCE1764DA672529DBD44069E17B241146B28C1713CA66A16F5A20B2A536B1A936B4F64240AE3BB6E829A408',
};

const signedPost = {
  k: ADDRESS_KEY,
  m: `xrp.eco/post/v2\n${ADDRESS}\nINFO\n${AT}\n33.19,130.63\n${PREFECTURE_NAME}\n\n給水所は公民館です`,
  s: '9D9993748E47B098A0ED2CB917ABBCC8D9FC4DE23A4B39E07E6E7A5A989826C31011BDAF8A55D36C596185207DE54ECDA0C2609C0662A8652D539797FD49100C',
};

const deleteAnpi = {
  k: ADDRESS_KEY,
  m: `xrp.eco/delete/v1\n${ADDRESS}\nanpi\n${ADDRESS}\n${AT}`,
  s: 'DBFF8B7FAC3C4AEC28174F941A32DB970A8F070A40883B40DE261E947D6D21504538DAF29EB10AB4D49196FA8AE18ACCE7C54BB1C9BA68C429F35D5087879A02',
};

const deletePost = {
  k: ADDRESS_KEY,
  m: `xrp.eco/delete/v1\n${ADDRESS}\npost\n${POST_ID}\n${AT}`,
  s: 'E53A0ED25D76CA733C7A6DAFB64989674CAF789EE20D279EEC56B0755B443D382CDA77BFBDD5B7B81690BABB9ECA8410BB2C28CF85638333230E7F48338C7F0B',
};

const signedReport = {
  k: HELPER_KEY,
  m: `xrp.eco/report/v1\n${HELPER}\n${POST_ID}\n${AT}`,
  s: 'F0C4BCDA02BA1C4C6DA37BA7CCD52D58E48DE4C97F47077127200C41DA127E94BFA55F71FA474DDC3E0812A83A5863F1A6099C2E9A142B634D5E6C675D5D4309',
};

const deleteProxy = {
  k: HELPER_KEY,
  m: `xrp.eco/delete/v1\n${HELPER}\nproxy-anpi\n${PERSON}\n${AT}`,
  s: '48E01F8E2E185936B029614342B8FE421DA392155E72C7233BFE01B2E17FE93DB52F316749D522CC855D2B9EDD061FA7C7AB3D844BE04706240C64B9844A570D',
};

const storedAnpi = {
  address: ADDRESS,
  at: AT,
  message: signedAnpi.m,
  note: '無事です。公民館にいます',
  publicKey: signedAnpi.k,
  signature: signedAnpi.s,
  status: 'SAFE',
};

const campaignRow = {
  account: BOX,
  id: CAMPAIGN,
  kind: 'RELIEF',
  place: PLACE,
  prefecture: PREFECTURE_NAME,
  receivedXrp: '125',
  title: CAMPAIGN_TITLE,
  url: `https://xrp.eco/c/${CAMPAIGN}`,
};

const agentStream = [
  `event: step\ndata: ${JSON.stringify({ args: { prefecture: PREFECTURE_NAME }, id: 0, name: 'find_campaigns' })}\n\n`,
  `event: tool\ndata: ${JSON.stringify({ id: 0, result: [campaignRow] })}\n\n`,
  `data: ${JSON.stringify({ response: `${PREFECTURE_NAME}で今受け付けている募金箱は、「${CAMPAIGN_TITLE}」です。` })}\n\n`,
].join('');

const hankoHints = {
  address: { example: ADDRESS },
  box: {
    description: 'Donation box (campaign) id whose stamp (御朱印) metadata to read.',
    example: CAMPAIGN,
  },
  format: { example: 'json' },
  s: {
    description:
      'Optional state tag carried in the NFToken URI to mark on-ledger changes; never trusted for metadata.',
    example: '2.22f400.0----1',
  },
} satisfies Hints;

/** XLS-24 art.v0, which the Hanko book and the relief receipt both answer in. */
const artMetadata = {
  attributes: v.array(
    v.object({ trait_type: v.string(), value: v.union([v.string(), v.number()]) }),
  ),
  collection: v.object({ family: v.string(), name: v.string() }),
  description: v.string(),
  external_url: v.string(),
  image: v.string(),
  name: v.string(),
  nftType: v.string(),
  schema: v.string(),
};

const ART_V0_SCHEMA = 'ipfs://QmNpi8rcXEkohca8iXu7zysKKSJYqCvBJn3xJwga8jXqWU';

const hankoExample = {
  attributes: [
    { trait_type: 'Donation Box', value: CAMPAIGN_TITLE },
    { trait_type: 'Box ID', value: CAMPAIGN },
    { trait_type: 'Box Kind', value: 'RELIEF' },
    { trait_type: 'Arrived Gifts', value: 2 },
    { trait_type: 'Arrived XRP', value: '125' },
    { trait_type: 'Arrived RLUSD', value: '0' },
    { trait_type: 'Report Verified', value: 'Yes' },
    { trait_type: 'Standard', value: 'XLS-46 DynamicNFT' },
    { trait_type: 'Giver', value: ADDRESS },
    { trait_type: 'Check', value: 'Genuine only if the NFToken Issuer equals Giver' },
  ],
  collection: { family: 'xrpeco', name: 'xrpeco 御朱印' },
  description: `xrpeco「${CAMPAIGN_TITLE}」の御朱印 (XLS-46 DynamicNFT)。到着済 2件（125 XRP）。使い道の報告は台帳で確認済。`,
  external_url: `https://xrp.eco/hanko?address=${ADDRESS}`,
  image: `https://xrp.eco/api/hanko-nft?address=${ADDRESS}&box=${CAMPAIGN}&format=svg&s=2.22f400.0----1`,
  name: `xrpeco 御朱印 · ${CAMPAIGN_TITLE}`,
  nftType: 'art.v0',
  schema: ART_V0_SCHEMA,
};

const signedAtUnixSeconds = (schema: Schema) =>
  v.pipe(schema, v.description('Unix seconds, as in the signed message.'));

const postSelect = createSelectSchema(post, { at: signedAtUnixSeconds });
const anpiSelect = createSelectSchema(anpi, { at: signedAtUnixSeconds });

const postList = v.array(
  v.object({
    ...v.omit(postSelect, ['createdAt']).entries,
    authorPublic: v.boolean(),
    reports: v.number(),
    trust: postTrust,
    verdict: v.nullable(v.picklist(POST_VERDICTS)),
  }),
);

const reportQueue = v.object({
  posts: v.array(
    v.object({
      ...v.pick(postSelect, ['address', 'at', 'body', 'id', 'kind', 'prefecture']).entries,
      reports: v.number(),
    }),
  ),
});

const postRow = {
  address: ADDRESS,
  authorPublic: false,
  at: AT,
  body: '給水所は公民館です',
  id: POST_ID,
  kind: 'INFO',
  lat: 33.19,
  lng: 130.63,
  message: signedPost.m,
  photo: null,
  prefecture: PREFECTURE_NAME,
  publicKey: signedPost.k,
  reports: 0,
  signature: signedPost.s,
  trust: {
    flags: [],
    guidance:
      'The XRPL signature protects this post from tampering. For important decisions such as evacuating, also check the official alerts (/news).',
    level: 'unverified',
    officialSourceUrl: '/news',
    score: 78,
  },
  verdict: null,
};

/** What `void/live` takes on a control POST (`void/live/client` writes it) and answers. */
const liveControl = v.object({
  connectionId: v.pipe(v.string(), v.minLength(16), v.maxLength(256)),
  operations: v.array(
    v.variant('kind', [
      v.object({
        id: v.pipe(v.string(), v.minLength(1), v.maxLength(256)),
        kind: v.literal('subscribe'),
        lastEventId: v.optional(v.string()),
        topic: v.pipe(v.string(), v.minLength(1), v.maxLength(512)),
      }),
      v.object({
        id: v.pipe(v.string(), v.minLength(1), v.maxLength(256)),
        kind: v.literal('unsubscribe'),
      }),
    ]),
  ),
});

const liveResult = v.object({
  accepted: v.boolean(),
  connectionId: v.string(),
  results: v.array(
    v.looseObject({
      id: v.string(),
      kind: v.picklist(['subscribe', 'unsubscribe']),
      ok: v.boolean(),
    }),
  ),
});

const reliefPending = v.object({ expiresAt: v.number(), id: v.string(), txHash: v.string() });

/** One shape for every `POST /api/relief-ledger` action; each fills only its own keys. */
const reliefAction = v.looseObject({
  alreadyIssued: v.optional(v.boolean()),
  escrows: v.optional(
    v.array(v.object({ createHash: v.string(), donorId: v.string(), fulfillment: v.string() })),
  ),
  failed: v.optional(v.array(v.object({ donorId: v.string(), error: v.string() }))),
  fulfillment: v.optional(v.string()),
  hashes: v.optional(v.array(v.string())),
  pending: v.optional(reliefPending),
});

/** One shape for every `POST /api/relief-demo` action; each fills only its own keys. */
const reliefDemoAction = v.looseObject({
  donors: v.optional(v.array(v.unknown())),
  dryRun: v.optional(v.boolean()),
  hashes: v.optional(v.array(v.string())),
  opened: v.optional(v.array(v.unknown())),
  payments: v.optional(v.array(v.unknown())),
  seed: v.optional(v.unknown()),
});

const cosignList = v.object({
  requests: v.array(
    v.object({
      createdBy: v.string(),
      expiresAt: v.number(),
      householdId: v.string(),
      id: v.string(),
      signers: v.array(v.string()),
      tx: v.record(v.string(), v.unknown()),
      txHash: v.string(),
    }),
  ),
});

const cosignDone = v.object({
  hashes: v.array(v.string()),
  pending: v.optional(reliefPending),
  submitted: v.boolean(),
});

const jsonRpc = v.union([v.looseObject({}), v.array(v.looseObject({}))]);

const hankoResponses = {
  200: {
    content: {
      'application/json': {
        example: hankoExample,
        schema: schemaOf(
          v.object({
            ...artMetadata,
            ipfs: v.optional(
              v.object({
                cached: v.boolean(),
                cid: v.string(),
                gatewayUrl: v.string(),
                uri: v.string(),
              }),
            ),
          }),
          'output',
        ),
      },
      'image/svg+xml': {},
    },
    description: 'Per-stamp NFT metadata, or the stamp SVG image with `format=svg`.',
  },
  400: invalid,
  404: fail('Donation box not found.', 'not_found'),
  503: fail('Ledger and index are both unavailable.', 'unavailable'),
  ...limitedRead,
};

const healthReport = v.object({
  checkedAtMs: v.pipe(v.number(), v.description('Unix milliseconds when the check started.')),
  elapsedMs: v.pipe(v.number(), v.description('Duration of the health check in milliseconds.')),
  faucet: nullable(v.string()),
  ledger: nullable(v.number()),
  models: nullable(v.object({ missing: v.array(v.string()), paid: v.array(v.string()) })),
  network: v.picklist(['xrpl:testnet', 'xrpl:mainnet']),
  ok: v.boolean(),
  problems: v.array(v.string()),
  status: v.picklist(['up', 'degraded', 'down']),
  warnings: v.array(v.string()),
});

const healthUp = {
  checkedAtMs: AT * 1000,
  elapsedMs: 412,
  faucet: SPONSOR,
  ledger: 9_876_543,
  models: null,
  network: 'xrpl:testnet',
  ok: true,
  problems: [],
  status: 'up',
  warnings: [],
};

// An x402 offer (xrp-dev/x402), as /api/call/ice answers it.
const paymentRequired = v.object({
  accepts: v.array(
    v.object({
      amount: v.string(),
      asset: v.string(),
      extra: v.object({ invoiceId: v.string() }),
      maxTimeoutSeconds: v.number(),
      network: v.string(),
      payTo: v.string(),
      scheme: v.string(),
    }),
  ),
  error: v.string(),
  extensions: v.optional(v.record(v.string(), v.unknown())),
  resource: v.object({ description: v.string(), mimeType: v.string(), url: v.string() }),
  x402Version: v.number(),
});

const paths = {
  '/.well-known/xrp-ledger.toml': {
    get: {
      description:
        'Lists the accounts xrpeco operates (its verifier, which issues ECO_SENBAZURU and ECO_KAIHO, and on testnet its faucet), for XRPL explorers. Donation boxes are not listed: each belongs to its organizer. CORS open.',
      responses: {
        200: { content: { 'application/toml': {} }, description: 'xrp-ledger.toml' },
        304: { description: 'Unchanged since `If-None-Match`.' },
      },
      summary: 'xrp-ledger.toml',
      tags: ['ledger'],
    },
  },
  '/api/agent': {
    post: {
      description:
        'Asks the xrpeco assistant (Workers AI with read-only tools). Streams Server-Sent Events: `step` {id, name, args} when a tool starts, `tool` {id, result} when it ends, `notice` {code} when a budget runs out (`time_budget`, `tool_budget`) or an address is hidden (`address_hidden`), then the model answer as unnamed `data:` chunks (OpenAI-style deltas or `{response}`), or `fallback` {reason} instead of an answer: `reason` is `"model_unavailable"` when the model fails, or a human-readable refusal when the safety guardrail stops the prompt (then preceded by a `safety_guardrail` step whose `args.code` is `secret_exfiltration`, `prompt_override` or `arbitrary_send`). The answer may end with `<suggestions>["…"]</suggestions>`: next questions the caller can offer. `context` (optional) describes the caller’s screen (box id, prefecture, active alert, locale for the answer language); it steers the answer but is never reported as fact. `prepare_donation` only drafts a payment; nothing is signed or sent. Earlier turns are sent back by the caller; the server keeps no history.',
      requestBody: body(agentBody, {
        context: { locale: 'ja-JP', prefecture: PREFECTURE_NAME },
        location: { lat: 32.59, lng: 130.43 },
        messages: [{ content: `${PREFECTURE_NAME}で今すぐ寄付できる募金箱を教えて`, role: 'user' }],
      }),
      responses: {
        200: {
          content: { 'text/event-stream': { example: agentStream, schema: { type: 'string' } } },
          description: 'Event stream; closes when the answer ends.',
        },
        400: invalid,
        ...limited,
      },
      summary: 'Ask the assistant (SSE stream)',
      tags: ['agents'],
    },
  },
  '/api/agent-feed': {
    get: {
      description:
        'Free and open (CC0-1.0). Edge-cached for 30 s. The rows have the shape the `find_campaigns` tool returns, but this feed lists every box up to its limit, where the chat tool returns only the newest 10.',
      responses: {
        200: ok(
          'Campaigns with their on-ledger totals.',
          v.object({
            campaigns: v.array(v.record(v.string(), v.unknown())),
            generatedAt: v.number(),
            license: v.literal('CC0-1.0'),
            pricing: v.literal('free-goodwill'),
          }),
          {
            campaigns: [campaignRow],
            generatedAt: AT * 1000,
            license: 'CC0-1.0',
            pricing: 'free-goodwill',
          },
        ),
        502: fail('The campaign read failed.', 'Tool find_campaigns is not available here.'),
        ...limitedRead,
      },
      summary: 'Transparency feed',
      tags: ['agents'],
    },
  },
  '/api/anpi': {
    delete: {
      description: `${deletion} \`id\` is the signer's own address. Copies of a report signed before the deletion are refused later.`,
      requestBody: body(anpiDeleteBody, deleteAnpi),
      responses: {
        200: done,
        400: fail('Signature, message or freshness invalid.', 'invalid deletion'),
        403: fail('Not the signer’s report.', 'not yours'),
        409: fail('A newer report exists.', 'newer report'),
        ...limited,
      },
      summary: 'Delete your safety report',
      tags: ['anpi'],
    },
    get: {
      parameters: parameters('query', anpiQuery, { address: { example: ADDRESS } }),
      responses: {
        200: ok('Latest report for the address.', anpiSelect, storedAnpi),
        304: { description: 'Unchanged since `If-None-Match`.' },
        400: invalid,
        404: fail('No report.', 'not found'),
      },
      summary: 'Read one safety report',
      tags: ['anpi'],
    },
    post: {
      description: `${signed} Newer reports replace older ones.`,
      requestBody: body(anpiBody, signedAnpi),
      responses: {
        200: done,
        400: fail(
          'Signature or message invalid, deleted by its signer, or older than the stored report (`older_than_stored`).',
          'invalid report',
        ),
        425: fail(
          'Valid, but `at` is dated ahead of the server clock beyond the 10-minute skew; keep the report and retry.',
          'clock ahead',
        ),
        ...limited,
      },
      summary: 'Store a signed safety report',
      tags: ['anpi'],
    },
  },
  '/api/call/ice': {
    get: {
      description:
        'ICE servers for a `/call` room: free public STUN, plus Cloudflare Realtime TURN credentials when `relay=1` and TURN is configured. `paid=1` with `mode=video` on testnet asks for a 0.05 test XRP payment via either x402 (`PAYMENT-SIGNATURE` / `PAYMENT-REQUIRED`) or MPP (`WWW-Authenticate: Payment method="xrpl", intent="charge"` / `Authorization: Payment` / `Payment-Receipt`), backed by D1 CAS replay protection and charged only when credentials are delivered. Never cached.',
      parameters: parameters('query', iceQuery, {
        mode: { example: 'audio' },
        paid: { example: '0' },
        relay: { example: '1' },
      }),
      responses: {
        200: ok(
          'ICE servers and which relay tier served them.',
          v.object({
            iceServers: v.array(
              v.object({
                credential: v.optional(v.string()),
                urls: v.union([v.string(), v.array(v.string())]),
                username: v.optional(v.string()),
              }),
            ),
            mode: v.picklist(['audio', 'video']),
            policy: v.string(),
            relayConfigured: v.boolean(),
            relayEnabled: v.boolean(),
            relayLimited: v.boolean(),
            tier: v.picklist(['free-p2p', 'cf-realtime-free-tier', 'x402-video-relay']),
            ttlSeconds: v.number(),
            x402Available: v.boolean(),
          }),
          {
            iceServers: [
              { urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] },
            ],
            mode: 'audio',
            policy: 'Calls are free. A video relay request with paid=1 adds an optional x402 tip.',
            relayConfigured: false,
            relayEnabled: false,
            relayLimited: false,
            tier: 'free-p2p',
            ttlSeconds: 21_600,
            x402Available: false,
          },
        ),
        400: invalid,
        402: {
          ...ok(
            'Payment required (`paid=1` video relay). Fulfill either the x402 offer (`PAYMENT-SIGNATURE`) or the MPP XRPL challenge in `WWW-Authenticate: Payment` (`Authorization: Payment`).',
            paymentRequired,
            {
              accepts: [
                {
                  amount: '50000',
                  asset: 'XRP',
                  extra: { invoiceId: '9901C5B7E5BB45A2B1FB27D08609D249' },
                  maxTimeoutSeconds: 600,
                  network: 'xrpl:1',
                  payTo: SPONSOR,
                  scheme: 'exact',
                },
              ],
              error: 'PAYMENT-SIGNATURE header is required',
              resource: {
                description: 'xrpeco P2P video call relay server support (0.05 XRP)',
                mimeType: 'application/json',
                url: 'https://xrp.eco/api/call/ice?paid=1',
              },
              x402Version: 2,
            },
          ),
          headers: {
            'payment-required': {
              description: 'The same offer as the body, as base64 JSON.',
              schema: { type: 'string' },
            },
          },
        },
        ...limitedRead,
      },
      summary: 'ICE servers for a P2P call',
      tags: ['wallet'],
    },
  },
  '/api/campaign-photo': {
    post: {
      description:
        'Organizer login (session cookie) required. Base64 JPEG/PNG/WebP; stored by its SHA-256.',
      requestBody: body(photoBody, { photo: PNG }),
      responses: {
        200: ok('Stored.', v.object({ hash: v.string() }), { hash: GIFT }),
        400: fail('Not an image.', 'invalid photo'),
        401: unauthorized,
        ...limited,
      },
      security: [{ session: [] }],
      summary: 'Upload a campaign photo',
      tags: ['campaigns'],
    },
  },
  '/api/challenge': {
    get: {
      description: 'Short-lived challenge the wallet signs to prove it owns an address.',
      responses: {
        200: ok('Challenge.', v.object({ challenge: v.string() }), {
          challenge: `${AT * 1000}.5C1F0A9E3B7D42A8964E10F2D7B3A6C8.${GIFT.toLowerCase()}`,
        }),
      },
      summary: 'Wallet login challenge',
      tags: ['wallet'],
    },
  },
  '/api/authority': {
    delete: {
      description:
        "Testnet only. Forget my residence: with a wallet proof whose message names `forget residence`, the register deletes this wallet's ECO_JUMIN and the binding it kept.",
      requestBody: body(identityDeleteBody, {
        address: ADDRESS,
        challenge: '1795000000000.5C1F0A9E3B7D42A8964E10F2D7B3A6C8.abc',
        publicKey: `ED${'0'.repeat(64)}`,
        signature: '00',
      }),
      responses: {
        200: ok(
          'Deleted (hashes is empty when there was no credential).',
          v.object({ hashes: v.array(v.string()) }),
          { hashes: [] },
        ),
        400: invalid,
        401: fail('The signature does not prove this wallet.', 'not_your_wallet'),
        503: fail('Not on testnet or no relief seed.', 'not_configured'),
        ...limited,
      },
      summary: 'Forget residence',
      tags: ['wallet'],
    },
    get: {
      description:
        'The mock resident register that issues residence credentials (ECO_JUMIN, URI `xrp.eco/jumin/v2/<municipality>/<mynumber|license|counter>/<YYYYMMDD|->`), and the public test documents of the mock identity authority. `issuer` is null when the deployment has no relief seed or is not on testnet.',
      responses: {
        200: ok(
          'Register and test documents.',
          v.object({
            documents: v.array(
              v.object({
                document: v.string(),
                kind: v.picklist(['license', 'mynumber']),
                municipality: v.string(),
                name: v.string(),
                pin: v.string(),
              }),
            ),
            issuer: nullable(v.string()),
          }),
          {
            documents: [
              {
                document: 'MYNUMBER-13107-0001',
                kind: 'mynumber',
                municipality: '13107',
                name: '墨田区',
                pin: 'eco2026',
              },
            ],
            issuer: REGISTER,
          },
        ),
      },
      summary: 'Residence register',
      tags: ['wallet'],
    },
    post: {
      description:
        "Testnet only. Proves the wallet (a signed /api/challenge whose message names `verify residence`), checks an identity document with the mock authority (My Number signing certificate: residence since the certificate was issued; driver's licence: identity only, no date), and issues ECO_JUMIN to that wallet; the wallet then accepts it. The same person on another wallet deletes the old wallet's credential. Nothing about the person goes on the ledger.",
      requestBody: body(identityBody, {
        address: ADDRESS,
        challenge: '1795000000000.5C1F0A9E3B7D42A8964E10F2D7B3A6C8.abc',
        document: 'MYNUMBER-13107-0001',
        pin: 'eco2026',
        publicKey: `ED${'0'.repeat(64)}`,
        signature: '00',
      }),
      responses: {
        200: ok(
          'Issued (or already held).',
          v.object({
            accepted: v.boolean(),
            hashes: v.array(v.string()),
            issuer: v.string(),
            method: v.picklist(RESIDENCE_METHODS),
            municipality: v.string(),
            replaced: nullable(v.string()),
          }),
          {
            accepted: false,
            hashes: [],
            issuer: REGISTER,
            method: 'mynumber',
            municipality: '13107',
            replaced: null,
          },
        ),
        400: fail(
          'The document is unknown (`unknown_document`), the PIN or password is wrong (`wrong_secret`), the certificate was revoked (`revoked`), or the wallet has no ledger account yet (`unfunded`).',
          'revoked',
        ),
        401: fail('The signature does not prove this wallet.', 'not_your_wallet'),
        409: fail(
          'The same person is being verified by another request; try again in a minute.',
          'busy',
        ),
        503: fail(
          'Not on testnet, no relief seed, or the register account is opening (`issuer_opening`, try again).',
          'issuer_opening',
        ),
        ...limited,
      },
      summary: 'Verify residence',
      tags: ['wallet'],
    },
    put: {
      description:
        'Testnet only, relief staff only. The counter path: staff checked a 住民票の写し (issued within 90 days) against photo ID and issue ECO_JUMIN, with its move-in date, to the address the resident shows; the resident accepts it on their wallet.',
      requestBody: body(identityPutBody, {
        address: ADDRESS,
        birth: '1948-03-02',
        issuedOn: '2026-11-20',
        municipality: '13107',
        name: 'サトウ ハナ',
        since: '1980-04-01',
      }),
      responses: {
        200: ok(
          'Issued (or already held).',
          v.object({
            accepted: v.boolean(),
            hashes: v.array(v.string()),
            issuer: v.string(),
            method: v.picklist(RESIDENCE_METHODS),
            municipality: v.string(),
            replaced: nullable(v.string()),
          }),
          {
            accepted: false,
            hashes: [],
            issuer: REGISTER,
            method: 'counter',
            municipality: '13107',
            replaced: null,
          },
        ),
        400: fail(
          'The certificate is older than 90 days or its dates do not add up (`juminhyo_old`), or the wallet has no ledger account (`unfunded`).',
          'juminhyo_old',
        ),
        401: unauthorized,
        403: fail('The signed-in account is not relief staff.', 'staff_only'),
        409: fail('The same person is being verified by another request.', 'busy'),
        503: fail(
          'Not on testnet, no relief seed, or the register account is opening.',
          'issuer_opening',
        ),
        ...limited,
      },
      security: [{ session: [] }],
      summary: 'Verify residence at a counter',
      tags: ['staff'],
    },
  },
  '/api/disaster': {
    get: {
      description:
        'Pass `only=quakes` or `prefecture=…`. Upstream feeds are cached; a failed feed is `null`.',
      parameters: parameters('query', disasterQuery, {
        only: { example: 'quakes' },
        prefecture: { example: PREFECTURE_NAME },
      }),
      responses: {
        200: ok(
          'Report.',
          v.object({
            campaigns: v.optional(v.array(v.object({ id: v.string(), title: v.string() }))),
            jma: v.optional(section(warnings)),
            office: v.optional(v.string()),
            p2p: section(quakes),
            prefecture: v.optional(prefecture),
          }),
          {
            campaigns: [{ id: CAMPAIGN, title: CAMPAIGN_TITLE }],
            jma: {
              data: {
                headlines: [],
                reportedAt: '2026-11-18T10:50:00+09:00',
                warnings: [{ areas: ['天草・芦北地方'], fresh: true, level: 30, name: '大雨警報' }],
              },
              fetchedAt: AT * 1000,
            },
            office: '430000',
            p2p: {
              data: {
                eews: [],
                quakes: [
                  {
                    depth: 10,
                    hypocenter: '熊本県熊本地方',
                    lat: 32.6,
                    lng: 130.4,
                    magnitude: 4.8,
                    maxScale: 45,
                    prefectures: [PREFECTURE_NAME],
                    time: '2026/11/18 19:42:00',
                  },
                ],
                tsunamis: [],
              },
              fetchedAt: AT * 1000,
            },
            prefecture: PREFECTURE_NAME,
          },
        ),
        400: invalid,
        ...limitedRead,
      },
      summary: 'Quakes, JMA warnings and SONAE campaigns for a prefecture',
      tags: ['disaster'],
    },
  },
  '/api/domain': {
    get: {
      parameters: parameters('query', domainQuery, {
        account: { example: ADDRESS },
        fresh: {
          description: 'Any value: skips the browser HTTP cache. The server cache still applies.',
          example: '1',
        },
      }),
      responses: {
        200: ok('Check result.', domainCheck, {
          domain: 'relief.example.org',
          status: 'verified',
        }),
        400: invalid,
        ...limitedRead,
      },
      summary: "Check an account's Domain against its xrp-ledger.toml",
      tags: ['ledger'],
    },
  },
  '/api/faucet': {
    post: {
      description:
        'Testnet only. One grant per address, ever (the address is the primary key of the grant table). At most 20 grants per IP a day, kept loose because an evacuation centre shares one IP among many people, and 200 a day across all callers. Needs a Cloudflare Turnstile token in the `x-turnstile-token` header (middleware/03.turnstile.ts).',
      parameters: [
        {
          in: 'header',
          name: 'x-turnstile-token',
          required: true,
          schema: { maxLength: 2048, type: 'string' },
        },
      ],
      requestBody: body(faucetBody, { address: ADDRESS }),
      responses: {
        400: invalid,
        200: ok('Sent.', v.object({ hash: v.string(), status: v.literal('sent') }), {
          hash: TX,
          status: 'sent',
        }),
        403: fail('`turnstile_required` or `turnstile_failed`.', 'turnstile_required'),
        404: fail('Not on testnet.', 'testnet only'),
        409: fail('`already_funded` or `already_granted`.', 'already_granted'),
        503: ok(
          'Faucet refilling or not configured, or Turnstile unreachable (`turnstile_unavailable`); try again shortly.',
          v.union([v.object({ status: v.literal('refilling') }), error]),
          { status: 'refilling' },
        ),
        ...limited,
        429: {
          ...limited[429],
          ...fail(
            '`daily_cap` (all grants today), `ip_cap` (grants to this IP today) or `rate_limited` (too many requests this minute).',
            'daily_cap',
          ),
        },
      },
      summary: 'Get test XRP',
      tags: ['wallet'],
    },
  },
  '/api/fx': {
    get: {
      description:
        'Daily USD/JPY reference rate for RLUSD (1:1 USD) on `date` (default today, UTC), from ECB via Frankfurter; the answer’s `date` is the rate’s own. A future date gets today’s rate. When Frankfurter cannot be reached it answers a fixed reference rate with `source: "fallback-reference"` and the date asked. Edge-cached for an hour.',
      parameters: parameters('query', fxQuery, {
        date: { description: '`YYYY-MM-DD`; default today (UTC).', example: '2026-11-18' },
      }),
      responses: {
        200: ok(
          'Rate.',
          v.object({
            date: v.string(),
            pair: v.literal('RLUSD/JPY'),
            pegNote: v.string(),
            rateJpy: v.number(),
            source: v.picklist(['ecb-frankfurter', 'fallback-reference']),
          }),
          {
            date: '2026-11-18',
            pair: 'RLUSD/JPY',
            pegNote:
              'RLUSD is pegged 1:1 to USD. `source` names where this USD/JPY rate came from; it is for reference in Japanese bookkeeping.',
            rateJpy: 154.62,
            source: 'ecb-frankfurter',
          },
        ),
        400: invalid,
        ...limitedRead,
      },
      summary: 'RLUSD/JPY reference rate',
      tags: ['ledger'],
    },
  },
  '/api/geo': {
    get: {
      description: "Cloudflare's coarse IP location. Never cached; all `null` in local dev.",
      responses: {
        200: ok(
          'Hint.',
          v.object({
            lat: nullable(v.number()),
            lng: nullable(v.number()),
            prefecture: nullable(prefecture),
          }),
          { lat: 35.7, lng: 139.7, prefecture: '東京都' },
        ),
      },
      summary: 'Where the visitor probably is',
      tags: ['disaster'],
    },
  },
  '/api/geo/reverse': {
    get: {
      description: 'Rounded to ~1 km before GSI sees it.',
      parameters: parameters('query', reverseQuery, {
        lat: { description: 'Decimal degrees, e.g. `32.59`.', example: '32.59' },
        lng: { description: 'Decimal degrees, e.g. `130.43`.', example: '130.43' },
      }),
      responses: {
        200: ok(
          'The place, or `null` where the point has no municipality (sea, border).',
          v.nullable(v.object({ municipality: v.string(), prefecture })),
          { municipality: '上天草市', prefecture: PREFECTURE_NAME },
        ),
        400: invalid,
        404: fail('Outside Japan.', 'Outside Japan.'),
        502: fail('GSI unavailable.', 'GSI reverse geocoder unavailable.'),
        ...limitedRead,
      },
      summary: 'Municipality for a point',
      tags: ['disaster'],
    },
  },
  '/api/hanko-nft': {
    get: {
      description:
        'Metadata of one donation-box stamp (御朱印) XLS-46 DynamicNFT for `address` and `box`, in the XLS-24 art.v0 shape (schema, nftType, name, description, image, collection, attributes): arrived XRP/RLUSD gifts (kept separate), SONAE escrow states (held, released, returned), and report verification, always recomputed server-side from the ledger or D1 (never trusted from query params). `format=svg` answers the stamp image. This is what an older stamp URI (a URL on the site) reads; new stamps point at the IPFS copy that POST pins.',
      parameters: parameters('query', hankoQuery, hankoHints),
      responses: hankoResponses,
      summary: 'Hanko stamp (御朱印) DynamicNFT metadata',
      tags: ['wallet'],
    },
    post: {
      description:
        'Pins one stamp’s metadata to IPFS (CID v1) before its holder mints or updates the NFT. No signature: the server counts the state from `address`’s ledger history itself (never from the request) and refuses when `address` never gave to `box`, so a pin exists only for a real giver, box and state. It embeds the SVG image and adds the counted range (box address, last ledger index, SHA-256 of the counted gift hashes). Without a Pinata key, or past the daily caps (per address and per deploy), it answers the stamp URL on the site’s first `AUTH_ORIGINS` origin with `cid: null`.',
      requestBody: body(hankoBody, { address: ADDRESS, box: CAMPAIGN }),
      responses: {
        200: ok(
          'The URI to write into the NFToken: `ipfs://<cid>`, or the site URL when nothing was pinned.',
          v.object({ cid: v.nullable(v.string()), uri: v.string() }),
          {
            cid: 'bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy',
            uri: 'ipfs://bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy',
          },
        ),
        400: invalid,
        404: fail('`not_found`.', 'not_found'),
        409: fail(
          '`no_gifts`: `address` has no gift or pledge to `box` on the ledger.',
          'no_gifts',
        ),
        503: fail(
          '`ledger_unavailable`: nothing is pinned from a stale copy.',
          'ledger_unavailable',
        ),
        ...limited,
      },
      summary: 'Pin a Hanko stamp to IPFS',
      tags: ['wallet'],
    },
  },
  '/api/health': {
    get: {
      responses: {
        200: ok('`up` or `degraded`.', healthReport, healthUp),
        503: ok('`down`: the ledger cannot be read.', healthReport, {
          ...healthUp,
          ledger: null,
          ok: false,
          problems: ['ledger_unreachable'],
          status: 'down',
        }),
        ...limitedRead,
      },
      summary: 'Health for uptime monitors',
      tags: ['ops'],
    },
  },
  '/api/ipfs': {
    get: {
      responses: {
        200: ok(
          'Whether pinning is configured, and the gateway CIDs are served from.',
          v.object({ configured: v.boolean(), gateway: v.string(), provider: v.literal('pinata') }),
          { configured: true, gateway: 'gateway.pinata.cloud', provider: 'pinata' },
        ),
      },
      summary: 'IPFS pinning status',
      tags: ['campaigns'],
    },
    post: {
      description:
        'Login (session cookie) required. Pins up to 32 KB of JSON to the deploy’s Pinata account. Without Pinata configured it answers 200 `{configured: false}` and the content stays on the origin.',
      requestBody: body(ipfsBody, {
        content: { campaign: CAMPAIGN, title: CAMPAIGN_TITLE },
        name: 'xrp-eco-spending-report',
      }),
      responses: {
        200: ok('Pinning not configured.', v.object({ configured: v.literal(false) }), {
          configured: false,
        }),
        201: ok(
          'Pinned.',
          v.object({
            cached: v.boolean(),
            cid: v.string(),
            configured: v.literal(true),
            gatewayUrl: v.string(),
            uri: v.string(),
          }),
          {
            cached: false,
            cid: 'QmNpi8rcXEkohca8iXu7zysKKSJYqCvBJn3xJwga8jXqWU',
            configured: true,
            gatewayUrl:
              'https://gateway.pinata.cloud/ipfs/QmNpi8rcXEkohca8iXu7zysKKSJYqCvBJn3xJwga8jXqWU',
            uri: 'ipfs://QmNpi8rcXEkohca8iXu7zysKKSJYqCvBJn3xJwga8jXqWU',
          },
        ),
        400: invalid,
        401: unauthorized,
        403: unverified(
          'The account’s email is unconfirmed (`EMAIL_NOT_VERIFIED`), while confirmation is on.',
        ),
        ...limited,
        502: fail('Pinata refused the pin (`pin_failed`).', 'pin_failed'),
      },
      security: [{ session: [] }],
      summary: 'Pin JSON to IPFS',
      tags: ['campaigns'],
    },
  },
  '/api/issuers': {
    get: {
      description:
        'The accounts whose credentials this deployment names by kind: a credential type counts only from its issuer, so a wallet shows ECO_JUMIN, ECO_RISAI and ECO_SENBAZURU by name only when they come from these accounts. Public addresses only; each is null when the deployment has no such issuer (the register and relief issuer exist on testnet with a relief seed).',
      responses: {
        200: ok(
          'Trusted issuers.',
          v.object({
            register: v.nullable(v.string()),
            relief: v.nullable(v.string()),
            verifier: v.nullable(v.string()),
          }),
          { register: REGISTER, relief: RELIEF, verifier: VERIFIER },
        ),
      },
      summary: 'Trusted credential issuers',
      tags: ['wallet'],
    },
  },
  '/api/ledger-touch': {
    post: {
      description:
        'The app just sent a transaction or a Batch (up to 9 accounts) from or to these accounts: a donation box among them is read again on the next indexer tick, so an on-the-spot gift reaches the totals sooner. Unverified on purpose; a false touch only costs one extra ledger read.',
      requestBody: body(ledgerTouchBody, { accounts: [BOX, ADDRESS] }),
      responses: { 204: empty, 400: invalid, ...limited },
      summary: 'Mark donation boxes as changed',
      tags: ['ledger'],
    },
  },
  '/api/news': {
    get: {
      parameters: parameters('query', newsQuery, {
        pref: { example: PREFECTURE_NAME },
        since: {
          description:
            'Milliseconds since the epoch (integer, 0 or more; default 0): only newer items.',
          example: '1795000000000',
        },
      }),
      responses: {
        200: ok(
          'Up to 200 items, newest first.',
          v.object({
            items: v.array(
              v.omit(createSelectSchema(news, { prefectures: v.array(v.string()) }), [
                'notifiedAt',
              ]),
            ),
          }),
          {
            items: [
              {
                id: 'jma-quake-2026-11-18-kumamoto',
                kind: 'quake',
                prefectures: [PREFECTURE_NAME],
                publishedAt: AT * 1000,
                severity: 2,
                summary: '18日19時42分ごろ、熊本県で最大震度5弱の地震がありました。',
                title: '地震情報: 熊本県で最大震度5弱',
                url: 'https://www.jma.go.jp/bosai/map.html',
              },
            ],
          },
        ),
        400: invalid,
        ...limitedRead,
      },
      summary: 'Disaster news',
      tags: ['disaster'],
    },
  },
  '/api/news-live': {
    get: {
      description:
        'Server-Sent Events from Void live streams. Topics are `news:all` and `news:<prefecture>`; each event is an empty `changed` nudge to refetch `/api/news`.',
      parameters: [
        {
          description:
            'Client-generated connection id used to match subsequent POST subscribe/unsubscribe control requests.',
          example: UUID,
          in: 'query',
          name: 'connectionId',
          required: true,
          schema: { maxLength: 256, minLength: 16, type: 'string' },
        },
      ],
      responses: {
        200: {
          content: {
            'text/event-stream': {
              example: 'event: changed\ndata: \n\n',
              schema: { type: 'string' },
            },
          },
          description: 'Live event stream.',
        },
        400: invalid,
      },
      summary: 'News change notifications (SSE stream)',
      tags: ['disaster'],
    },
    post: {
      description:
        'Subscribe/unsubscribe control for a connection opened with GET. The body is Void’s live control format (`void/live/client` writes it); topics outside `news:` are refused.',
      requestBody: body(liveControl, {
        connectionId: UUID,
        operations: [{ id: 'news', kind: 'subscribe', topic: `news:${PREFECTURE_NAME}` }],
      }),
      responses: {
        200: ok('Applied.', liveResult, {
          accepted: true,
          connectionId: UUID,
          results: [{ id: 'news', kind: 'subscribe', ok: true }],
        }),
        403: { description: 'Topic not allowed.' },
        ...limited,
      },
      summary: 'Change news subscriptions',
      tags: ['disaster'],
    },
  },
  '/api/openapi.json': {
    get: {
      responses: { 200: { content: { 'application/json': {} }, description: 'This document.' } },
      summary: 'OpenAPI document',
      tags: ['ops'],
    },
  },
  '/api/docs': {
    get: {
      responses: {
        200: { content: { 'text/html': {} }, description: 'Interactive Scalar API reference.' },
      },
      summary: 'API Reference (Scalar)',
      tags: ['ops'],
    },
  },
  '/llms.txt': {
    get: {
      responses: {
        200: {
          content: { 'text/markdown': {} },
          description: 'OpenAPI specification rendered as Markdown for LLMs.',
        },
      },
      summary: 'LLM-friendly API documentation',
      tags: ['ops'],
    },
  },
  '/api/photos/{hash}': {
    get: {
      parameters: [
        {
          in: 'path',
          name: 'hash',
          required: true,
          example: GIFT,
          schema: { pattern: '^[0-9A-Fa-f]{64}$', type: 'string' },
        },
      ],
      responses: {
        400: invalid,
        200: {
          content: { 'image/*': { schema: { format: 'binary', type: 'string' } } },
          description: 'Immutable; served as an attachment.',
        },
        304: { description: 'Unchanged since `If-None-Match`.' },
        404: notFound('No such photo.', `/api/photos/${GIFT}`),
      },
      summary: 'A stored photo',
      tags: ['social'],
    },
  },
  '/api/post-authors': {
    get: {
      parameters: parameters('query', postAuthorQuery, { address: { example: ADDRESS } }),
      responses: {
        200: ok(
          'Whether the address shows its posts together.',
          v.object({ public: v.boolean() }),
          {
            public: false,
          },
        ),
        400: invalid,
      },
      summary: 'Whether an author made their posts public',
      tags: ['social'],
    },
    post: {
      description: `${signed} \`m\` is \`xrp.eco/author/v1\\n<address>\\n<public|private>\\n<at>\`, \`at\` (Unix seconds) within 10 minutes of now. Private until a choice says public; a choice signed before the stored one is ignored. The posts themselves stay public on /api/posts either way.`,
      requestBody: body(postAuthorBody, {
        k: ADDRESS_KEY,
        m: `xrp.eco/author/v1\n${ADDRESS}\npublic\n${AT}`,
        s: '50785DA632847D26DD6357E4A48BF95E6A9D495EBC512818CF931E8CA06191D44A2EA7108DA64CE088BF119F8131EA625FE82001738C1D84CCD78CD344628D00',
      }),
      responses: {
        200: done,
        400: fail('Signature, message or freshness invalid.', 'invalid choice'),
        ...limited,
      },
      summary: 'Show or hide your posts together',
      tags: ['social'],
    },
  },
  '/api/post-reports': {
    get: {
      description:
        'Staff only. Reported posts with no staff verdict yet, most reported first (50).',
      responses: {
        200: ok('The review queue.', reportQueue, {
          posts: [
            {
              address: ADDRESS,
              at: AT,
              body: '給水所は公民館です',
              id: POST_ID,
              kind: 'INFO',
              prefecture: PREFECTURE_NAME,
              reports: 3,
            },
          ],
        }),
        401: unauthorized,
        403: staffOnly,
      },
      security: [{ session: [] }],
      summary: 'Reported posts to review',
      tags: ['staff'],
    },
    post: {
      description: `${signed} \`m\` is \`xrp.eco/report/v1\\n<address>\\n<post id>\\n<at>\`, \`at\` (Unix seconds) within 10 minutes of now. The signer must hold a funded ledger account. One report per wallet and post; a repeat changes nothing. Three or more reports make the post \`caution\` until staff decide; nothing is hidden or deleted.`,
      requestBody: body(postReportBody, signedReport),
      responses: {
        200: ok(
          'Reported; how many wallets have reported it.',
          v.object({ ok: v.literal(true), reports: v.number() }),
          {
            ok: true,
            reports: 1,
          },
        ),
        400: fail('Signature, message or freshness invalid.', 'invalid report'),
        403: fail('The signer has no funded ledger account.', 'unfunded reporter'),
        404: fail('No such post.', 'no such post'),
        409: fail('The signer wrote the post.', 'own post'),
        ...limited,
      },
      summary: 'Report a post as possible misinformation',
      tags: ['social'],
    },
    put: {
      description:
        'Staff only. `confirmed` flags the post as misinformation; `dismissed` stops its reports from raising its trust level. A later verdict replaces the earlier one.',
      requestBody: body(reviewBody, { postId: POST_ID, verdict: 'dismissed' }),
      responses: {
        200: done,
        400: invalid,
        401: unauthorized,
        403: staffOnly,
        404: fail('No such post.', 'no such post'),
        ...limited,
      },
      security: [{ session: [] }],
      summary: 'Decide on a reported post',
      tags: ['staff'],
    },
  },
  '/api/posts': {
    delete: {
      description: `${deletion} \`id\` is the post id. Its photo leaves R2 when nothing else uses it.`,
      requestBody: body(postsDeleteBody, deletePost),
      responses: {
        200: done,
        400: fail('Signature, message or freshness invalid.', 'invalid deletion'),
        403: fail('Another wallet’s post.', 'not yours'),
        ...limited,
      },
      summary: 'Delete your post',
      tags: ['social'],
    },
    get: {
      description:
        '`author` is comma-separated addresses; `near` is `lat,lng`. Page backwards with `before`: pass the oldest `at` of the last page. The answer has no "more" flag; a full page (`limit` posts) means older posts may exist.',
      parameters: parameters('query', postsQuery, {
        author: { description: 'Comma-separated addresses, at most 100.', example: ADDRESS },
        kind: { example: 'INFO' },
        before: {
          description:
            'A post `at` in seconds (up to 13 digits); only strictly older posts are returned.',
          example: '1795000000',
        },
        limit: { description: 'Integer from 1 to 100 (default 50).', example: '20' },
        near: {
          description: '`lat,lng` to two decimals; posts within 0.2° of it.',
          example: '33.19,130.63',
        },
        pref: { example: PREFECTURE_NAME },
      }),
      responses: {
        200: ok('Newest first.', postList, [postRow]),
        304: { description: 'Unchanged since `If-None-Match`.' },
        400: invalid,
      },
      summary: 'Signed posts',
      tags: ['social'],
    },
    post: {
      description: `${signed} The optional photo must hash to the one the message names, and a post with a photo needs a signer with a funded ledger account.`,
      requestBody: body(postsBody, signedPost),
      responses: {
        200: done,
        400: fail('Signature, message or photo invalid, or deleted by its signer.', 'invalid post'),
        403: fail(
          'A photo post whose signer has no funded ledger account.',
          'unfunded photo poster',
        ),
        425: fail(
          'Valid, but `at` is dated ahead of the server clock beyond the 10-minute skew; keep the post and retry.',
          'clock ahead',
        ),
        ...limited,
      },
      summary: 'Publish a signed post',
      tags: ['social'],
    },
  },
  '/api/proxy-anpi': {
    delete: {
      description: `${deletion} \`id\` is the person's name; only the signer's own report on it is removed.`,
      requestBody: body(proxyDeleteBody, deleteProxy),
      responses: {
        200: done,
        400: fail('Signature, message or freshness invalid.', 'invalid deletion'),
        409: fail('A newer report exists.', 'newer report'),
        ...limited,
      },
      summary: 'Delete your proxy safety report',
      tags: ['anpi'],
    },
    get: {
      parameters: parameters('query', proxyQuery, {
        name: { description: '1 to 40 characters after trimming.', example: PERSON },
      }),
      responses: {
        200: ok('Up to 20 reports on that name, newest first.', v.array(storedProxyReport), [
          {
            address: HELPER,
            at: AT,
            k: signedProxy.k,
            m: signedProxy.m,
            name: PERSON,
            note: '避難所にいます',
            relation: 'FAMILY',
            s: signedProxy.s,
            status: 'EVACUATED',
          },
        ]),
        304: { description: 'Unchanged since `If-None-Match`.' },
        400: invalid,
        ...limitedRead,
      },
      summary: 'Reports filed on behalf of a named person',
      tags: ['anpi'],
    },
    post: {
      description: `${signed} Filed by a proxy for someone without a phone.`,
      requestBody: body(proxyBody, signedProxy),
      responses: {
        200: done,
        400: fail(
          'Signature or message invalid, deleted by its signer, or older than the stored report (`older_than_stored`).',
          'invalid report',
        ),
        425: fail(
          'Valid, but `at` is dated ahead of the server clock beyond the 10-minute skew; keep the report and retry.',
          'clock ahead',
        ),
        ...limited,
      },
      summary: 'Store a signed proxy safety report',
      tags: ['anpi'],
    },
  },
  '/api/push/subscribe': {
    delete: {
      requestBody: body(unsubscribeBody, { endpoint: PUSH_ENDPOINT }),
      responses: { 204: empty, 400: invalid, ...limited },
      summary: 'Unsubscribe from alerts',
      tags: ['disaster'],
    },
    post: {
      description:
        'The push endpoint is the credential: whoever knows it can replace or delete it.',
      requestBody: body(subscribeBody, {
        accounts: [ADDRESS],
        alerts: true,
        endpoint: PUSH_ENDPOINT,
        keys: {
          auth: 'Zl8ap0csTgMNT1FuHcKpvQ',
          p256dh:
            'BHy8Dx92UKJ3EEO6Jf5Mma6KLeLvYvzOCiDkbRFjfxUkAm4qOgWOyXRrP2bnKn2AEmCpKvJl-HFc8jquIUA7w1w',
        },
        prefectures: [PREFECTURE_NAME],
        reminder: { amount: '10', boxes: [CAMPAIGN], day: 15 },
      }),
      responses: { 204: empty, 400: invalid, ...limited },
      summary: 'Subscribe to alerts for prefectures',
      tags: ['disaster'],
    },
  },
  '/api/match': {
    get: {
      description:
        "Matching gifts on a donation box: which of `gifts` (comma-separated tx hashes, up to 50) an answer was already handed out for and for which escrow, and the escrows claimed in the last 10 minutes. How many units were released is on the ledger (the box's EscrowFinish transactions with the `match` memo). With `sponsor` and `count` (1–8) it also returns that many fresh `slot`s with the condition each sponsor EscrowCreate must carry, and refuses with 409 `deposit_auth` while the box requires deposit authorization (the ledger would refuse every release). `configured` is false until MATCH_SECRET (32 characters or more) is set.",
      parameters: parameters('query', matchQuery, {
        campaign: { example: CAMPAIGN },
        count: { description: 'Fresh slots to hand out, 1 to 8 (needs `sponsor`).', example: '2' },
        gifts: { description: 'Comma-separated gift tx hashes, at most 50.', example: GIFT },
        sponsor: { example: SPONSOR },
      }),
      responses: {
        200: ok(
          'Used gifts, taken escrows and, when asked, fresh slots.',
          v.object({
            configured: v.boolean(),
            slots: v.array(v.object({ condition: v.string(), slot: v.string() })),
            taken: v.array(v.string()),
            used: v.array(v.object({ escrow: v.string(), gift: v.string() })),
          }),
          {
            configured: true,
            slots: [
              { condition: `A0258020${GIFT}810120`, slot: '3f9a1c27b5d84e60' },
              { condition: `A0258020${ESCROW}810120`, slot: '7c21e0a94b6f3d58' },
            ],
            taken: [ESCROW],
            used: [{ escrow: ESCROW, gift: GIFT }],
          },
        ),
        400: invalid,
        ...limitedRead,
      },
      summary: 'Matching gifts of a box',
      tags: ['campaigns'],
    },
    post: {
      description:
        'The fulfillment of one sponsor escrow for one donor’s gifts (one, or up to 12 that add up to a unit), after the ledger shows both: the escrow is XRP, to this box, made with a slot this server derives and not about to expire, and the gifts are validated XRP payments to the box from one donor who is not the box or its organizer. The same escrow asking again for the same gifts gets the same fulfillment.',
      requestBody: body(matchBody, {
        campaign: CAMPAIGN,
        gifts: [GIFT],
        owner: ADDRESS,
        sequence: 12_345_678,
      }),
      responses: {
        200: ok('The fulfillment that opens the escrow.', v.object({ fulfillment: v.string() }), {
          fulfillment: FULFILLMENT,
        }),
        400: invalid,
        404: fail('`unknown_campaign`.', 'unknown_campaign'),
        409: fail(
          '`already_matched`: the gift or the escrow was used for another release.',
          'already_matched',
        ),
        422: fail(
          '`not_a_match_escrow`, `expired`, `not_validated`, `not_xrp_payment`, `wrong_box`, `organizer_gift`, `before_escrow` (a gift closed before the sponsor locked the unit), `mixed_donors` or `too_small`.',
          'not_a_match_escrow',
        ),
        503: fail(
          '`not_configured`: MATCH_SECRET is not set. `unavailable`: the database failed for a reason other than a used gift or escrow; ask again.',
          'not_configured',
        ),
        ...limited,
      },
      summary: 'Open a matching escrow with a gift',
      tags: ['campaigns'],
    },
  },
  '/api/relief-ledger': {
    get: {
      description:
        'Every relief escrow the three donor accounts created on testnet, with its status and the EscrowCreate / EscrowFinish / EscrowCancel hashes, read from account_tx. `reports` counts each zone’s recent board reports from ECO_JUMIN residents within about 5 km; it is for display only and moves no money.',
      responses: {
        200: ok(
          'Relief escrows, newest first.',
          v.object({
            configured: v.boolean(),
            grants: v.array(v.unknown()),
            reports: nullable(v.record(v.string(), v.number())),
          }),
          {
            configured: true,
            grants: [
              {
                lockedRlusd: 120,
                cancelAfterUnix: AT + 86_400,
                condition: `A0258020${ESCROW}810120`,
                createHash: ESCROW,
                createdAtUnix: AT,
                donorId: 'national',
                donorTitle: 'National relief fund',
                householdId: 'hh-sato',
                householdName: 'Sumida household model A (78, living alone)',
                id: GIFT,
                memo: null,
                owner: BOX,
                sequence: 12_345_678,
                settleHash: null,
                status: 'escrowed',
                useRestriction: 'Food and water',
                zoneName: 'Sumida',
              },
            ],
            reports: null,
          },
        ),
        ...limitedRead,
      },
      summary: 'Relief escrows on the ledger',
      tags: ['campaigns'],
    },
    post: {
      description:
        "Testnet only, signed by demo accounts derived from RELIEF_DEMO_SEED. `credential`: the mock municipality issues this disaster's ECO_RISAI_<event> and the household accepts it; the ledger allows one per account per disaster, so a second issue answers `alreadyIssued: true` instead of creating another (a plain ECO_RISAI from before still counts as eligibility); an older household also turns on DepositAuth and preauthorizes the ECO_DAIRI proxy credential, issued to the optional `proxy` (a funded XRPL address; default the demo proxy) and accepted by the proxy account itself on its own device. A helper’s ECO_DAIRI ends after 24 hours and at most 3 are in force at a time. `escrow`: after checking that credential on the ledger and that the household has no open escrow, each eligible donor locks RLUSD from its own account with its own expiry; the answer carries each claim code (fulfillment). `claim`: the household, or for an older household the accredited proxy with CredentialIDs, finishes one escrow with its code. `cancel` (no login: the ledger itself accepts EscrowCancel from anyone after CancelAfter): returns up to 20 escrows the ledger shows as expired to their donors. `aftershock` (staff): the aftershock's own ECO_RISAI_<aftershock> credential for a household hit again, issued like the first one but with no proxy steps. `topup` (staff): the repeat-disaster top-up from the international pool, for a household that holds both credentials. `code` (staff): the claim code (fulfillment) of an open grant, worked out again when the browser that made the escrow lost it; nothing is sent.",
      requestBody: bodyOf(reliefLedgerBody, {
        aftershock: { action: 'aftershock', householdId: 'hh-sato' },
        claim: { action: 'claim', createHash: ESCROW, fulfillment: FULFILLMENT },
        code: { action: 'code', createHash: ESCROW },
        credential: { action: 'credential', householdId: 'hh-sato' },
        escrow: { action: 'escrow', householdId: 'hh-sato' },
        topup: { action: 'topup', householdId: 'hh-sato' },
      }),
      responses: {
        200: ok(
          'Transaction hashes, plus claim codes for `escrow`, or the `fulfillment` of `code`.',
          reliefAction,
          {
            hashes: [TX],
          },
        ),
        400: invalid,
        401: fail(
          '`credential`, `escrow`, `aftershock`, `topup` or `code` without a login: all staff work.',
          'unauthorized',
        ),
        404: fail(
          'Unknown `householdId` (`unknown_household`), or `code` with no claim code to give (`no_code`).',
          'unknown_household',
        ),
        409: fail(
          '`credential_required`, `already_open`, `already_paid` (the person already received a grant in this disaster; send `again: true` to make another), `both_credentials_required` (`topup` for a household without both credentials), `history_unread` (a donor history too long to check for an open grant), `not_claimable`, `not_expired` (`cancel` when the ledger shows no escrow past its CancelAfter; nothing sent), `cancel_busy` (another return is running; retry), `proxy_limit` (3 proxy credentials are already in force) or `proxy_busy` (another proxy credential is being issued; retry), `escrow_busy` (another escrow or top-up is locking donor money; retry), `cosign_pending` (the issuer already has a co-sign waiting for approval), `bad_signature` (an approval does not match the transaction) or `cosign_busy` (another approval was recorded first; retry).',
          'not_claimable',
        ),
        422: fail(
          'The household is not eligible; or for `credential` with a `proxy`: `no_proxy_needed` (the household lets no proxy claim) or `proxy_not_funded` (the proxy account is not on the ledger).',
          'not_eligible',
        ),
        403: fail(
          'Those staff actions from an account without the `staff` or `admin` role (`staff_only`).',
          'staff_only',
        ),
        503: fail('`not_configured`: no RELIEF_DEMO_SEED, or not testnet.', 'not_configured'),
        ...limited,
      },
      security: sessionOptional,
      summary: 'Send a relief step to testnet',
      tags: ['campaigns'],
    },
  },
  '/api/relief-demo': {
    post: {
      description:
        "Admin only (`staff` gets 403 `admin_only`), testnet only (403 elsewhere), signed by demo accounts derived from RELIEF_DEMO_SEED. `refill`: sends the RLUSD the demo households claimed back to the donors it came from, one Payment per household and donor (Memo control `{action: 'refill'}`), so the next cycle has funds; nothing is sent while a relief escrow is open (409), and `dryRun: true` only returns the plan. The answer carries `hashes`, `payments` and each donor’s `now`, `incoming`, `after` and `need`. `open-accounts`: asks the public testnet faucet once for each demo account the seed derives that is not on the ledger yet (the donor receipt issuer above all) and opens a new donor's or household's RLUSD trust line; accounts already open are skipped, so a second run sends nothing. The answer carries `opened` (`role`, `address`) and `hashes`; `dryRun: true` only lists `opened`. `prod-seed`: makes the demo boxes, shops and 【デモ】 posts from the server's own demo seed; run it again until `seed.complete` is true; `undo: true` deletes the rows (the ledger transactions stay) and `dryRun: true` only plans.",
      requestBody: bodyOf(reliefDemoBody, {
        refill: { action: 'refill', dryRun: true },
      }),
      responses: {
        200: ok('Transaction hashes, plus what each action reports.', reliefDemoAction, {
          donors: [{ after: 20, id: 'global', incoming: 5, need: 12.5, now: 15 }],
          dryRun: true,
          hashes: [],
          payments: [{ amountRlusd: 5, donorId: 'global', householdId: 'hh-sato' }],
        }),
        400: invalid,
        401: fail('Without a login: every action is admin work.', 'unauthorized'),
        403: fail(
          'An account without the `admin` role, staff included (`admin_only`); or a network other than testnet (`testnet_only`).',
          'admin_only',
        ),
        409: fail(
          '`escrows_open` (`refill` while a relief escrow is open), `refill_busy` (another refill is running; retry), `accounts_busy` (another `open-accounts` is running; retry) or `prod_seed_busy` (another `prod-seed` is running; retry).',
          'escrows_open',
        ),
        503: fail('`not_configured`: no RELIEF_DEMO_SEED.', 'not_configured'),
        ...limited,
      },
      security: [{ session: [] }],
      summary: 'Run a relief demo maintenance action on testnet',
      tags: ['staff'],
    },
  },
  '/api/relief-oracle': {
    get: {
      description:
        'The AI damage oracle’s attestation for the testnet scenario’s event, read-only. `attestation` is the exact JSON text whose SHA-256 each grant memo made after it carries as `orc`: hash the string, not a re-serialized copy. Coverage and the statutory amounts come from the statute rules on the municipal tally; each ward’s score gives a severity tier (1 from 25, 2 from 50, 3 from 75), which sizes only the international fund’s grant (memo `rule` intl-tier/1, `sev`), capped at 500,000 yen per household. Null fields: no attestation recorded yet (`aiBinding` says whether this deployment can ask a model), no grant anchors it yet, or no IPFS copy.',
      responses: {
        200: ok(
          'The published attestation and where it is anchored.',
          v.object({
            aiBinding: v.boolean(),
            anchor: nullable(v.string()),
            attestation: nullable(v.string()),
            event: v.string(),
            ipfs: nullable(v.string()),
            sha256: nullable(v.string()),
          }),
          {
            aiBinding: true,
            anchor: TX,
            attestation: '{"version":1,"event":"JMA-2026-TOKYO-BAY-M71-D2"}',
            event: 'JMA-2026-TOKYO-BAY-M71-D2',
            ipfs: null,
            sha256: ESCROW,
          },
        ),
      },
      summary: 'AI damage oracle attestation',
      tags: ['disaster'],
    },
  },
  '/api/relief-cosign': {
    get: {
      description:
        'Staff only. Open requests for a second signature on the mock municipality’s transactions.',
      responses: {
        200: ok('Open cosign requests.', cosignList, {
          requests: [
            {
              createdBy: 'staff-user-1',
              expiresAt: (AT + 3600) * 1000,
              householdId: 'hh-sato',
              id: UUID,
              signers: [SPONSOR],
              tx: {
                Account: RELIEF,
                CredentialType: '45434F5F52495341495F4A4D412D323032362D544F4B594F2D4241592D4D3731',
                Subject: ADDRESS,
                TransactionType: 'CredentialCreate',
              },
              txHash: TX,
            },
          ],
        }),
        401: unauthorized,
        403: staffOnly,
      },
      security: [{ session: [] }],
      summary: 'Relief transactions waiting for a cosignature',
      tags: ['staff'],
    },
    post: {
      description:
        'Staff only, testnet only. Adds a second signature to an open request (`signer` made on another device, or the reviewer’s demo key) and submits once the SignerList quorum is met.',
      requestBody: body(reliefCosignBody, { id: UUID }),
      responses: {
        200: ok('Submitted hashes, or not yet (`submitted: false`).', cosignDone, {
          hashes: [TX],
          submitted: true,
        }),
        400: invalid,
        401: unauthorized,
        403: staffOnly,
        404: fail('`cosign_not_found`.', 'cosign_not_found'),
        409: fail(
          'Refused by the request’s state, the SignerList or the ledger result. `cosign_stale` (with `result`, a tef/tel code): the ledger would not take the signed transaction (its Sequence was used, its LastLedgerSequence passed, or the fee rose), so the request was closed; issue again. A tec code as `error` (with `hash`): the transaction was applied and charged its fee without doing what was asked, so the request was closed; issue again.',
          'no_signer_list',
        ),
        503: fail('`not_configured`: no RELIEF_DEMO_SEED, or not testnet.', 'not_configured'),
        ...limited,
      },
      security: [{ session: [] }],
      summary: 'Cosign a relief transaction',
      tags: ['staff'],
    },
  },
  '/api/staff-roles': {
    get: {
      description:
        'Admin only. The account with this id or (case-insensitive) email address, or null. Sign-up does not prove the address, so check `emailVerified` before granting by email.',
      parameters: parameters('query', staffRolesQuery, {
        find: { description: 'An account id or email address.', example: 'resident@example.com' },
      }),
      responses: {
        200: ok(
          'The account, or null.',
          v.object({
            account: v.nullable(
              v.object({
                email: v.string(),
                emailVerified: v.boolean(),
                id: v.string(),
                name: v.string(),
                role: v.string(),
              }),
            ),
          }),
          {
            account: {
              email: 'resident@example.com',
              emailVerified: true,
              id: UUID,
              name: '佐藤',
              role: 'user',
            },
          },
        ),
        400: invalid,
        401: unauthorized,
        403: fail('Not an admin account (`admin_only`).', 'admin_only'),
      },
      security: [{ session: [] }],
      summary: 'Find an account to give or remove the staff role',
      tags: ['staff'],
    },
    put: {
      description:
        'Admin only. Sets another account’s role to `staff` or `user` and writes one `role_change` row (who, whose, before, after, when) in the same batch. `changed: false` when it already had that role; nothing is logged then.',
      requestBody: body(staffRolesBody, { role: 'staff', userId: UUID }),
      responses: {
        200: ok('Whether the role changed.', v.object({ changed: v.boolean() }), { changed: true }),
        400: invalid,
        401: unauthorized,
        403: fail('Not an admin account (`admin_only`).', 'admin_only'),
        404: fail('`no_such_account`.', 'no_such_account'),
        409: fail(
          '`own_role` (an admin cannot change their own role) or `role_locked` (the account is an admin; that role is changed only in D1).',
          'own_role',
        ),
        ...limited,
      },
      security: [{ session: [] }],
      summary: 'Give or remove the staff role',
      tags: ['staff'],
    },
  },
  '/api/search': {
    get: {
      description:
        'Prefectures, donation boxes and curated entries matching `q`. An XRPL address that is not a box shows only what its account chose to publish: a domain that names it back, or a box’s shop credential.',
      parameters: parameters('query', searchQuery, {
        q: { description: '1 to 60 characters after trimming.', example: '熊本' },
      }),
      responses: {
        200: ok('Matches.', searchAnswer, {
          results: [
            { kind: 'area', prefecture: PREFECTURE_NAME },
            {
              account: BOX,
              boxKind: 'RELIEF',
              id: CAMPAIGN,
              kind: 'box',
              place: PLACE,
              prefecture: PREFECTURE_NAME,
              title: CAMPAIGN_TITLE,
            },
          ],
        }),
        400: invalid,
        ...limitedRead,
      },
      summary: 'Search',
      tags: ['campaigns'],
    },
  },
  '/api/senbazuru': {
    get: {
      description:
        'What the ledger confirms about this box for its thank-you crane (an ECO_SENBAZURU Credential from the verifier): the verifier’s address, `report` (the first payout its spending reports cite that the ledger shows leaving the box, and how many different accounts gave to it; null while none is verified) and the credential already issued to the box, if any. All `null` while no verifier is set up.',
      parameters: parameters('query', senbazuruQuery, { campaign: { example: CAMPAIGN } }),
      responses: {
        200: ok(
          'Verifier, verified report and issued credential.',
          v.object({
            credential: nullable(v.object({ accepted: v.boolean(), link: nullable(v.string()) })),
            report: nullable(v.object({ donors: v.number(), tx: v.string() })),
            verifier: nullable(v.string()),
          }),
          {
            credential: { accepted: false, link: null },
            report: { donors: 3, tx: TX },
            verifier: VERIFIER,
          },
        ),
        400: invalid,
        404: fail('`unknown_campaign`.', 'unknown_campaign'),
        ...limitedRead,
      },
      summary: 'A box’s thank-you crane status',
      tags: ['campaigns'],
    },
    post: {
      description:
        'Asks the verifier to issue the box its thank-you crane. Requires a wallet proof signed by the box’s own account naming `campaign.senbazuru <id>`: the server reads the ledger again, signs only when a spending report is verified (the cited payout validated from the box’s own account), and never twice for one box. The box then accepts the Credential with its own passkey. Testnet only.',
      requestBody: body(senbazuruBody, {
        campaign: CAMPAIGN,
        challenge: '1795000000000.5C1F0A9E3B7D42A8964E10F2D7B3A6C8.abc',
        publicKey: `ED${'0'.repeat(64)}`,
        signature: '00',
      }),
      responses: {
        200: ok(
          'Issued now (`hash`) or already issued (no `hash`).',
          v.object({
            hash: v.optional(v.string()),
            ok: v.literal(true),
            report: v.object({ donors: v.number(), tx: v.string() }),
          }),
          { hash: TX, ok: true, report: { donors: 3, tx: GIFT } },
        ),
        400: invalid,
        403: fail(
          '`testnet_only`, or `not_box_owner` (the signature does not prove this box’s account).',
          'not_box_owner',
        ),
        404: fail('`unknown_campaign`.', 'unknown_campaign'),
        409: fail(
          '`no_verified_report` (no verified spending report yet), or `crane_busy` (the crane for this box is already being issued; retry).',
          'no_verified_report',
        ),
        503: fail('`verifier_not_set_up`.', 'verifier_not_set_up'),
        ...limited,
      },
      summary: 'Ask the verifier for a box’s thank-you crane',
      tags: ['campaigns'],
    },
  },
  '/api/shelters/{layer}/{x}/{y}': {
    get: {
      description:
        'One zoom-10 tile of GSI designated shelters; `layer` is the hazard (1–8). The `x-data-source` header names the source in ASCII English (Geospatial Information Authority of Japan, designated emergency evacuation sites, with its URL), which any reuse must credit.',
      parameters: parameters('path', shelterParams, {
        layer: { description: 'Hazard layer, 1 to 8.', example: '1' },
        x: { description: 'Tile column at zoom 10, 0 to 1023.', example: '909' },
        y: { description: 'Tile row at zoom 10, 0 to 1023.', example: '403' },
      }),
      responses: {
        200: ok(
          'Shelters: `n` name, `a` address, `h` hazard layers.',
          v.array(
            v.object({
              a: v.string(),
              h: v.array(v.number()),
              lat: v.number(),
              lng: v.number(),
              n: v.string(),
            }),
          ),
          [
            {
              a: '熊本県上天草市大矢野町登立',
              h: [1, 2],
              lat: 32.588,
              lng: 130.428,
              n: '大矢野総合体育館',
            },
          ],
        ),
        400: invalid,
        502: fail('GSI unavailable.', 'GSI returned 503'),
        ...limitedRead,
      },
      summary: 'Evacuation shelters in a map tile',
      tags: ['disaster'],
    },
  },
  '/api/simulate': {
    get: {
      responses: {
        200: ok(
          'Endpoint description and active network.',
          v.object({ description: v.string(), network: v.string(), pricing: v.string() }),
          {
            description:
              'POST an unsigned XRPL transaction `{ "tx": { "TransactionType": "...", "Account": "r..." } }` to dry-run it safely without signing or submitting.',
            network: 'xrpl:testnet',
            pricing: 'free-goodwill',
          },
        ),
      },
      summary: 'XRPL simulate endpoint info',
      tags: ['ledger'],
    },
    post: {
      description:
        'Dry-run an unsigned XRPL transaction via the native `simulate` RPC method (with binary codec and account preflight fallback). Never signs or mutates ledger state: `applied` and `validated` are always false, and `wouldSucceed` is the dry-run verdict on the current open ledger, not a ledger outcome.',
      requestBody: body(simulateBody, {
        tx: { Account: ADDRESS, Amount: '1000000', Destination: BOX, TransactionType: 'Payment' },
      }),
      responses: {
        200: ok(
          'Dry-run simulation result.',
          v.object({
            applied: v.boolean(),
            engineResult: v.string(),
            engineResultMessage: v.string(),
            feeDrops: nullable(v.string()),
            humanSummary: v.string(),
            mode: v.picklist(['xrpl-simulate-rpc', 'preflight-fallback']),
            network: v.string(),
            validated: v.boolean(),
            wouldSucceed: v.boolean(),
          }),
          {
            applied: false,
            engineResult: 'tesSUCCESS',
            engineResultMessage: 'The simulated transaction would have been applied successfully.',
            feeDrops: '10',
            humanSummary: 'Payment of 1 XRP from the account to the box would succeed.',
            mode: 'xrpl-simulate-rpc',
            network: 'xrpl:testnet',
            validated: false,
            wouldSucceed: true,
          },
        ),
        400: invalid,
        ...limited,
      },
      summary: 'Dry-run an unsigned XRPL transaction',
      tags: ['ledger'],
    },
  },
  '/mcp': {
    get: {
      responses: {
        405: {
          content: {
            'text/plain': {
              example: 'POST JSON-RPC here (MCP Streamable HTTP, JSON responses only).',
              schema: { type: 'string' },
            },
          },
          description: 'Only POST is served.',
        },
      },
      summary: 'MCP endpoint info',
      tags: ['agents'],
    },
    post: {
      description: `Model Context Protocol 2025-06-18, Streamable HTTP with JSON responses only (no SSE). JSON-RPC 2.0: \`initialize\` (its \`instructions\` say how the tools fit together), \`ping\`, \`tools/list\`, \`tools/call\`. Every tool is read-only (\`readOnlyHint\`); xrpeco's own tools also list an \`outputSchema\` and answer with \`structuredContent\` next to the JSON text. \`prepare_donation\` only drafts an unsigned payment; no tool signs or holds a key. The tools answer from the same data as the HTTP operations in this document: use them from an agent, and the HTTP operations from a program. A typical start is \`find_campaigns\`, then \`get_campaign\` with an \`id\` from its result (the two request examples below).\n\nTools, each with one example of its arguments:\n\n${TOOL_GUIDE.join('\n')}`,
      requestBody: bodyOf(jsonRpc, {
        find_campaigns: {
          id: 1,
          jsonrpc: '2.0',
          method: 'tools/call',
          params: { arguments: { prefecture: PREFECTURE_NAME }, name: 'find_campaigns' },
        },
        get_campaign: {
          id: 2,
          jsonrpc: '2.0',
          method: 'tools/call',
          params: { arguments: { id: CAMPAIGN }, name: 'get_campaign' },
        },
      }),
      responses: {
        200: {
          content: {
            'application/json': {
              example: {
                id: 1,
                jsonrpc: '2.0',
                result: {
                  content: [{ text: JSON.stringify([campaignRow]), type: 'text' }],
                  structuredContent: { result: [campaignRow] },
                },
              },
              schema: schemaOf(jsonRpc, 'output'),
            },
          },
          description: 'JSON-RPC response.',
        },
        202: { description: 'Notification accepted; no body.' },
        403: ok('The `Origin` header names another origin.', jsonRpc, {
          error: { code: -32_600, message: 'Origin not allowed' },
          id: null,
          jsonrpc: '2.0',
        }),
        400: {
          content: {
            'application/json': {
              example: {
                error: { code: -32_700, message: 'Parse error' },
                id: null,
                jsonrpc: '2.0',
              },
              schema: schemaOf(jsonRpc, 'output'),
            },
          },
          description:
            'JSON-RPC parse error (-32700), or a batch of more than 5 messages (-32600).',
        },
        413: limited[413],
        429: {
          ...ok('Too many calls from this IP in the last minute.', jsonRpc, {
            error: { code: -32_000, message: 'Rate limited, retry after 60 s' },
            id: null,
            jsonrpc: '2.0',
          }),
          headers: { 'retry-after': { schema: { type: 'string' } } },
        },
      },
      summary: 'MCP server (JSON-RPC)',
      tags: ['agents'],
    },
  },
};

// `getApiPosts`-style ids, so generated clients get stable names without one more field per operation.
const withOperationIds = Object.fromEntries(
  Object.entries(paths).map(([path, operations]) => [
    path,
    Object.fromEntries(
      Object.entries(operations).map(([method, operation]) => [
        method,
        {
          operationId: `${method}${path
            .split(/[^A-Za-z0-9]+/)
            .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
            .join('')}`,
          ...operation,
        },
      ]),
    ),
  ]),
);

const TAGS = {
  agents: 'AI assistant, MCP server and the open campaign feed.',
  anpi: 'Signed safety reports (安否).',
  campaigns: 'Donation boxes.',
  disaster: 'Quakes, warnings, news, shelters and alerts.',
  ledger: 'XRPL account metadata.',
  ops: 'Monitoring.',
  social: 'Signed public posts.',
  staff:
    'Staff tools: each needs the session of an account with the `staff` or `admin` role; `/api/staff-roles` and `/api/relief-demo` need `admin`. Not part of the public API; listed so that what staff can do is as open as the rest.',
  wallet: 'Wallet helpers.',
};

export const openApiDocument = (origin: string) => ({
  components: {
    securitySchemes: {
      session: {
        description:
          'The Better Auth session cookie, set by signing in at `/login` (Better Auth serves `/api/auth/*`, which this document does not describe). Over HTTPS its name carries the `__Secure-` prefix.',
        in: 'cookie',
        name: 'better-auth.session_token',
        type: 'apiKey',
      },
    },
  },
  externalDocs: { description: 'Source code', url: SOURCE_URL },
  info: {
    description:
      'Public API of xrpeco. The XRP Ledger is the source of truth; these endpoints only cache, sign-check and relay. Every operation is open to anyone unless it names the `session` scheme; those under the `staff` tag also need a staff role. Writes are rate limited per IP (`429` with `retry-after`).',
    license: { identifier: 'MIT', name: 'MIT' },
    title: 'xrpeco API',
    version: packageJson.version,
  },
  openapi: '3.1.0',
  paths: withOperationIds,
  // Public by default: writes carry their own wallet signature in the body. Session-only operations say so.
  security: [{}],
  servers: [{ url: origin }],
  tags: Object.entries(TAGS).map(([name, description]) => ({ description, name })),
});

// ~178 KB: serialized once per origin instead of on every request (a Worker reuses its isolate).
const documentJson = renderPerOrigin((origin) => JSON.stringify(openApiDocument(origin)));

export const GET = defineHandler((c) =>
  c.body(documentJson(new URL(c.req.url).origin), 200, {
    'cache-control': 'public, max-age=300',
    'content-type': 'application/json',
  }),
);
