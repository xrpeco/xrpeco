import { type Handler, Hono } from 'hono';
import { parse } from 'smol-toml';
import { expect, test, vi } from 'vite-plus/test';
import { entropyToSeed, Wallet } from 'xrp-dev/wallet';
import { GET as tomlRoute } from '../../../routes/.well-known/xrp-ledger.toml.ts';
import { partialFake, testWallet } from '../../test/fakes.ts';
import { tomlAccounts } from '../domain.ts';
import { listedToml } from '../domainToml.ts';
import { xrpLedgerToml } from '../xrpLedgerToml.ts';

const env = vi.hoisted(() => ({
  XRPL_FAUCET_SEED: undefined as string | undefined,
  XRPL_NETWORK: 'xrpl:testnet' as 'xrpl:mainnet' | 'xrpl:testnet',
  XRPL_VERIFIER_SEED: undefined as string | undefined,
}));
vi.mock('void/env', () => ({ env }));

const verifierSeed = entropyToSeed(new Uint8Array(16).fill(3), 'ed25519');
const faucetSeed = entropyToSeed(new Uint8Array(16).fill(4), 'ed25519');
const listed = () =>
  ((parse(listedToml()).ACCOUNTS ?? []) as Array<{ address: string }>).map((a) => a.address);

test('the faucet is listed beside the verifier on testnet, and never on mainnet', () => {
  env.XRPL_VERIFIER_SEED = verifierSeed;
  env.XRPL_FAUCET_SEED = faucetSeed;
  const verifier = Wallet.fromSeed(verifierSeed).address;

  env.XRPL_NETWORK = 'xrpl:testnet';
  expect(listed()).toEqual([verifier, Wallet.fromSeed(faucetSeed).address]);

  env.XRPL_NETWORK = 'xrpl:mainnet';
  expect(listed()).toEqual([verifier]);
});

test('xrpLedgerToml lists every account so our own reader and a TOML parser agree', () => {
  const accounts = [
    { address: testWallet(1).address, desc: 'xrp.eco "verifier"\\ \n\u007f 🕊️' },
    { address: testWallet(2).address, desc: 'second' },
  ];

  const toml = xrpLedgerToml({ accounts, network: 'xrpl:testnet' });

  expect(parse(toml)).toEqual({
    ACCOUNTS: accounts.map(({ address, desc }) => ({ address, desc, network: 'testnet' })),
  });
  expect(tomlAccounts(toml)).toEqual(accounts.map(({ address }) => address));
  expect(
    parse(xrpLedgerToml({ accounts: accounts.slice(1), network: 'xrpl:mainnet' })),
  ).toMatchObject({
    ACCOUNTS: [{ network: 'main' }],
  });
  expect(parse(xrpLedgerToml({ accounts: [], network: 'xrpl:mainnet' }))).toEqual({});
});

test('.well-known/xrp-ledger.toml serves application/toml and reuses the cache on repeat hits', async () => {
  const store = new Map<string, Response>();
  vi.stubGlobal('caches', {
    open: async () => ({
      match: async (req: Request) => store.get(req.url)?.clone(),
      put: async (req: Request, res: Response) => {
        store.set(req.url, res);
      },
    }),
  });
  env.XRPL_VERIFIER_SEED = verifierSeed;
  env.XRPL_FAUCET_SEED = undefined;
  env.XRPL_NETWORK = 'xrpl:testnet';

  try {
    const app = new Hono().get(
      '/.well-known/xrp-ledger.toml',
      partialFake<typeof tomlRoute, Handler>(tomlRoute),
    );
    const first = await app.request('https://xrp.eco/.well-known/xrp-ledger.toml');
    expect(first.status).toBe(200);
    expect(first.headers.get('content-type')).toBe('application/toml; charset=utf-8');
    expect(parse(await first.text())).toMatchObject({
      ACCOUNTS: [{ address: Wallet.fromSeed(verifierSeed).address, network: 'testnet' }],
    });

    const second = await app.request('https://xrp.eco/.well-known/xrp-ledger.toml');
    expect(second.status).toBe(200);
    expect(store.size).toBe(1);
  } finally {
    vi.unstubAllGlobals();
  }
});
