import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';
import { fakeCaches, fakeLedger, testWallet } from '../../test/fakes.ts';
import { checkDomain } from '../domainCheck.ts';

const account = testWallet(3).address;
const domainHex = Buffer.from('issuer.example').toString('hex').toUpperCase();
const listing = `[[ACCOUNTS]]\naddress = "${account}"\nnetwork = "testnet"\n`;

vi.mock('../serverClient.ts', () => ({
  serverClient: () =>
    fakeLedger({ account_info: () => ({ account_data: { Domain: domainHex } }) }).client,
}));

const mockEnv = vi.hoisted(() => ({
  AUTH_ORIGINS: undefined as string | undefined,
  XRPL_NETWORK: 'xrpl:testnet',
}));

vi.mock('void/env', () => ({ env: mockEnv }));

const requests: Array<RequestInit | undefined> = [];

const answer = (respond: () => Promise<Response>) => {
  vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
    requests.push(init);

    return respond();
  });
};

const check = () => checkDomain({ account, origin: 'https://eco.test' });

beforeEach(() => {
  requests.length = 0;
  vi.stubGlobal('caches', fakeCaches().caches);
});

afterEach(() => {
  mockEnv.AUTH_ORIGINS = undefined;
  vi.unstubAllGlobals();
});

// A Worker cannot fetch its own host, so a domain this server answers for is read from its own toml.
test('a domain that is one of this site’s hosts is not fetched', async () => {
  mockEnv.AUTH_ORIGINS = 'https://xrp.example,https://issuer.example';
  answer(async () => new Response(listing));

  await check();

  expect(requests).toEqual([]);
});

test('a toml listing the account verifies it', async () => {
  answer(async () => new Response(listing));

  expect(await check()).toEqual({ domain: 'issuer.example', status: 'verified' });
});

// A followed redirect would let the domain vouch through another host.
test('a redirect is not followed and leaves the account unverified', async () => {
  answer(
    async () =>
      new Response(null, { headers: { location: 'https://other.example/' }, status: 302 }),
  );

  expect(await check()).toEqual({ domain: 'issuer.example', status: 'unverified' });
  expect(requests[0]?.redirect).toBe('manual');
});

test.each([
  [
    'declared',
    () => new Response(listing.padEnd(64_001, '#'), { headers: { 'content-length': '64001' } }),
  ],
  ['streamed', () => new Response(new Blob([listing.padEnd(64_001, '\n')]).stream())],
])('a toml over the 64 KB cap (%s size) leaves the account unverified', async (_size, respond) => {
  answer(async () => respond());

  expect(await check()).toEqual({ domain: 'issuer.example', status: 'unverified' });
});

test('a host that times out leaves the account unverified', async () => {
  answer(async () => {
    throw new DOMException('The operation timed out.', 'TimeoutError');
  });

  expect(await check()).toEqual({ domain: 'issuer.example', status: 'unverified' });
  expect(requests[0]?.signal).toBeInstanceOf(AbortSignal);
});
