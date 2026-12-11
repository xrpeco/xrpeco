import { type Handler, Hono } from 'hono';
import * as v from 'valibot';
import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';
import { campaign } from '../../../db/schema.ts';
import { POST } from '../../../routes/api/hanko-nft.ts';
import { fakeLedger, hash, partialFake, testWallet } from '../../test/fakes.ts';
import { clearTables, db, seedUser } from '../../test/sqliteDb.ts';
import { kvStore } from '../../test/voidKv.ts';

const { env, ledger } = vi.hoisted(() => ({
  env: {
    AUTH_ORIGINS: 'https://xrp.eco, https://old.example',
    PINATA_GATEWAY: 'https://gateway.pinata.cloud/ipfs',
    // SAFETY: tests assign a token string; the product reads it as an optional string.
    PINATA_JWT: undefined as string | undefined,
    XRPL_NETWORK: 'xrpl:testnet',
  },
  ledger: { readable: true },
}));

vi.mock('void/db', () => import('../../test/voidDb.ts'));
vi.mock('void/env', () => ({ env }));
vi.mock('void/kv', () => import('../../test/voidKv.ts'));

const donor = testWallet(1);
const stranger = testWallet(2);
const boxAccount = testWallet(3).address;
const OPENED_AT = 1_700_000_000_000;
const CID = 'bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy';

const client = fakeLedger({
  account_tx: () => {
    if (!ledger.readable) {
      throw new Error('node unreachable');
    }

    return {
      transactions: [
        {
          close_time_iso: new Date(OPENED_AT + 10_000).toISOString(),
          hash: hash(1),
          ledger_index: 77,
          meta: { delivered_amount: '2000000', TransactionResult: 'tesSUCCESS' },
          tx_json: { Account: donor.address, Destination: boxAccount, TransactionType: 'Payment' },
          validated: true,
        },
      ],
    };
  },
}).client;

vi.mock('../../xrpl/serverClient.ts', () => ({ historyClient: () => client }));

// SAFETY: the route reads only the request URL and JSON body and answers with plain JSON.
const app = new Hono().post('/api/hanko-nft', partialFake<typeof POST, Handler>(POST));

type PinBody = { address: string; box: string; content?: unknown; s?: string };

const pin = (
  body: PinBody = { address: donor.address, box: 'box-1' },
  origin = 'https://xrp.eco',
) =>
  app.request(`${origin}/api/hanko-nft`, {
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
    method: 'POST',
  });

const pinata = () => {
  const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ IpfsHash: CID }));

  vi.stubGlobal('fetch', fetchMock);

  return fetchMock;
};

const pinned = v.object({
  pinataContent: v.object({
    attributes: v.array(
      v.object({ trait_type: v.string(), value: v.union([v.string(), v.number()]) }),
    ),
    image: v.string(),
  }),
  pinataOptions: v.object({ cidVersion: v.number() }),
});

beforeEach(async () => {
  clearTables('campaign');
  kvStore.clear();
  ledger.readable = true;
  env.PINATA_JWT = 'pinata-jwt';
  await seedUser('organizer');
  await db.insert(campaign).values([
    {
      account: boxAccount,
      createdAt: new Date(OPENED_AT),
      id: 'box-1',
      kind: 'RELIEF',
      ownerId: 'organizer',
      title: '能登 募金箱',
    },
    {
      account: testWallet(4).address,
      createdAt: new Date(OPENED_AT),
      id: 'box-2',
      kind: 'RELIEF',
      ownerId: 'organizer',
      title: '熊本 募金箱',
    },
  ]);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

// The content comes only from the ledger, so a pin exists only for a real (giver, box, state); no signature needed.
test('an address that never gave to the box gets nothing pinned', async () => {
  const fetchMock = pinata();

  expect((await pin({ address: stranger.address, box: 'box-1' })).status).toBe(409);
  expect((await pin({ address: donor.address, box: 'box-2' })).status).toBe(409);
  expect(fetchMock).not.toHaveBeenCalled();
});

test('pins what the server read from the ledger, never what the client sent, and answers the ipfs URI', async () => {
  const fetchMock = pinata();
  const res = await pin({
    address: donor.address,
    box: 'box-1',
    content: { attributes: [{ trait_type: 'Arrived XRP', value: '9999' }] },
    s: 'fake.999----1',
  });

  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ cid: CID, uri: `ipfs://${CID}` });

  const [, init] = fetchMock.mock.calls[0] ?? [];
  const body = v.parse(pinned, JSON.parse(String(init?.body)));
  const trait = (name: string) =>
    body.pinataContent.attributes.find(({ trait_type }) => trait_type === name)?.value;

  expect(body.pinataOptions.cidVersion).toBe(1);
  expect(trait('Arrived XRP')).toBe('2');
  expect(trait('Giver')).toBe(donor.address);
  expect(trait('Box Address')).toBe(boxAccount);
  expect(trait('Last Ledger Index')).toBe(77);
  expect(trait('Gifts SHA-256')).toMatch(/^[0-9a-f]{64}$/);
  // The image travels inside the pinned JSON, so the stamp draws with xrpeco offline.
  expect(body.pinataContent.image).toMatch(/^data:image\/svg\+xml/);
});

test('without Pinata the stamp names the first AUTH_ORIGINS origin, not the host the request came in on', async () => {
  env.PINATA_JWT = undefined;
  const preview = 'https://preview.eco.workers.dev';
  const res = await pin(undefined, preview);

  expect(res.status).toBe(200);

  const { cid, uri } = v.parse(v.object({ cid: v.null(), uri: v.string() }), await res.json());
  const url = new URL(uri);

  expect(cid).toBeNull();
  expect(url.origin).toBe('https://xrp.eco');
  expect(url.searchParams.get('box')).toBe('box-1');
});

// The pinned JSON outlives the request: a stale D1 copy must never be fixed into IPFS.
test('nothing is pinned while the ledger cannot be read', async () => {
  const fetchMock = pinata();
  ledger.readable = false;

  expect((await pin()).status).toBe(503);
  expect(fetchMock).not.toHaveBeenCalled();
});
