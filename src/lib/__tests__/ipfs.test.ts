import { afterEach, expect, test, vi } from 'vite-plus/test';
import { kvStore } from '../../test/voidKv.ts';
import { PINS_PER_ADDRESS_PER_DAY, PINS_PER_DAY, pinJsonToIpfs } from '../ipfs.ts';

const { env } = vi.hoisted(() => ({
  env: {
    PINATA_GATEWAY: 'https://gateway.pinata.cloud/ipfs/',
    // SAFETY: tests assign a token string; the product reads it as an optional string.
    PINATA_JWT: undefined as string | undefined,
  },
}));

vi.mock('void/kv', () => import('../../test/voidKv.ts'));

vi.mock('void/env', () => ({ env }));

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi';

const pinata = (response: Response) => {
  const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(response);

  vi.stubGlobal('fetch', fetchMock);

  return fetchMock;
};

const hankocho = () => pinJsonToIpfs({ content: { boxes: 2, cranes: 5 }, name: 'hankocho.json' });

afterEach(() => {
  kvStore.clear();
  env.PINATA_JWT = undefined;
});

test('without a Pinata key nothing is pinned and Pinata is never called', async () => {
  const fetchMock = pinata(Response.json({ IpfsHash: CID }));

  expect(await hankocho()).toBeNull();
  expect(fetchMock).not.toHaveBeenCalled();
});

test('the same JSON is pinned once; the second request reuses the CID', async () => {
  env.PINATA_JWT = 'pinata-jwt';
  const fetchMock = pinata(Response.json({ IpfsHash: CID }));

  expect(await hankocho()).toEqual({
    cached: false,
    cid: CID,
    gatewayUrl: `https://gateway.pinata.cloud/ipfs/${CID}`,
    uri: `ipfs://${CID}`,
  });
  expect(await hankocho()).toEqual({
    cached: true,
    cid: CID,
    gatewayUrl: `https://gateway.pinata.cloud/ipfs/${CID}`,
    uri: `ipfs://${CID}`,
  });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test('a refused pin returns null and is tried again next time', async () => {
  env.PINATA_JWT = 'expired-jwt';
  const fetchMock = pinata(new Response('{"error":"Unauthorized"}', { status: 401 }));

  expect(await hankocho()).toBeNull();
  expect(await hankocho()).toBeNull();
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

test('Pinata unreachable or timing out gives null, so the caller can answer 502 instead of failing', async () => {
  env.PINATA_JWT = 'pinata-jwt';
  vi.stubGlobal(
    'fetch',
    vi
      .fn<typeof fetch>()
      .mockRejectedValue(new DOMException('The operation timed out.', 'TimeoutError')),
  );

  expect(await hankocho()).toBeNull();
});

test('a Pinata reply that is not JSON gives null', async () => {
  env.PINATA_JWT = 'pinata-jwt';
  pinata(
    new Response('<html>502 Bad Gateway</html>', { headers: { 'content-type': 'text/html' } }),
  );

  expect(await hankocho()).toBeNull();
});

// Every signed-in account can pin, and each distinct document is a fresh pin on the deploy's Pinata plan.
test('fresh pins stop at the daily cap; already pinned content is still answered from KV', async () => {
  env.PINATA_JWT = 'pinata-jwt';
  const fetchMock = vi
    .fn<typeof fetch>()
    .mockImplementation(async () => Response.json({ IpfsHash: CID }));
  vi.stubGlobal('fetch', fetchMock);

  for (let index = 0; index < PINS_PER_DAY; index += 1) {
    expect(await pinJsonToIpfs({ content: { index }, name: 'n.json' })).not.toBeNull();
  }

  expect(await pinJsonToIpfs({ content: { index: PINS_PER_DAY }, name: 'n.json' })).toBeNull();
  expect(fetchMock).toHaveBeenCalledTimes(PINS_PER_DAY);
  expect((await pinJsonToIpfs({ content: { index: 0 }, name: 'n.json' }))?.cached).toBe(true);
});

// A stamp's URI is its CID, so the CID version is part of what the ledger stores: v1 (base32, `bafy…`).
test('pins ask Pinata for a v1 CID', async () => {
  env.PINATA_JWT = 'pinata-jwt';
  const fetchMock = pinata(Response.json({ IpfsHash: CID }));

  await hankocho();

  const [, init] = fetchMock.mock.calls[0] ?? [];

  expect(JSON.parse(String(init?.body))).toMatchObject({ pinataOptions: { cidVersion: 1 } });
});

const pinBy = (by: string, index: number) =>
  pinJsonToIpfs({ by, content: { by, index }, name: 'n.json' });

// One wallet signing many challenges must not spend the whole deploy's daily allowance.
test('one address stops at its own daily cap while another still pins', async () => {
  env.PINATA_JWT = 'pinata-jwt';
  const fetchMock = vi
    .fn<typeof fetch>()
    .mockImplementation(async () => Response.json({ IpfsHash: CID }));
  vi.stubGlobal('fetch', fetchMock);

  for (let index = 0; index < PINS_PER_ADDRESS_PER_DAY; index += 1) {
    expect(await pinBy('rDonor', index)).not.toBeNull();
  }

  expect(await pinBy('rDonor', PINS_PER_ADDRESS_PER_DAY)).toBeNull();
  expect(await pinBy('rOther', 0)).not.toBeNull();
  expect(fetchMock).toHaveBeenCalledTimes(PINS_PER_ADDRESS_PER_DAY + 1);
});
