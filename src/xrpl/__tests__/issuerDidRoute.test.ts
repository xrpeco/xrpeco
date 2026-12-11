import { type Handler, Hono } from 'hono';
import { beforeAll, expect, test, vi } from 'vite-plus/test';
import { ed25519 } from 'xrp-dev/crypto';
import { entropyToSeed } from 'xrp-dev/wallet';
import { GET as didConfigurationRoute } from '../../../routes/.well-known/did-configuration.json.ts';
import { GET as didRoute } from '../../../routes/did/[address].ts';
import { GET as credentialDocRoute } from '../../../routes/did/[address]/credentials/[type].ts';
import { registerAddress } from '../../demo/keys.ts';
import {
  DONOR_LAYERS,
  MOCK_HOUSEHOLDS,
  RELIEF_ISSUER,
  RELIEF_KEEPER,
  RELIEF_PROXY,
} from '../../demo/scenario.ts';
import { partialFake, testWallet } from '../../test/fakes.ts';
import { siteHostsOf } from '../did.ts';
import { issuerKey } from '../did.ts';
import { siteHost, siteOrigin } from '../issuerDid.ts';
import { voucherProgramLink } from '../voucher.ts';

const { env } = vi.hoisted(() => ({
  env: {
    AUTH_ORIGINS: 'https://xrp.eco,https://old.example',
    RELIEF_DEMO_SEED: 'test-master',
    XRPL_NETWORK: 'xrpl:testnet',
    XRPL_VERIFIER_SEED: '',
  },
}));

vi.mock('void/env', () => ({ env }));

beforeAll(() => {
  env.XRPL_VERIFIER_SEED = entropyToSeed(new Uint8Array(16).fill(1), 'ed25519');
});

// SAFETY: each route reads only the request and its URL params through Hono's context.
const app = new Hono()
  .get('/did/:address', partialFake<typeof didRoute, Handler>(didRoute))
  .get(
    '/.well-known/did-configuration.json',
    partialFake<typeof didConfigurationRoute, Handler>(didConfigurationRoute),
  )
  .get(
    '/did/:address/credentials/:type',
    partialFake<typeof credentialDocRoute, Handler>(credentialDocRoute),
  );

test('each issuer this deployment accepts has a DID document on the first configured origin', async () => {
  for (const issuer of [RELIEF_ISSUER, registerAddress('test-master'), testWallet(1).address]) {
    const res = await app.request(`http://localhost/did/${issuer}`);

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/did+json');
    expect(await res.json()).toMatchObject({
      alsoKnownAs: ['https://xrp.eco'],
      id: `did:xrpl:1:${issuer}`,
    });
  }

  const linkage = await app.request('http://localhost/.well-known/did-configuration.json');

  expect(await linkage.json()).toMatchObject({
    linked_dids: [expect.any(String), expect.any(String), expect.any(String)],
  });
});

test('no DID document is ever served for a person: households, the proxy, the keeper, donors', async () => {
  const people = [
    ...MOCK_HOUSEHOLDS.map((household) => household.wallet),
    ...DONOR_LAYERS.map((donor) => donor.wallet),
    RELIEF_PROXY,
    RELIEF_KEEPER,
    testWallet(2).address,
    'not-an-address',
  ];

  const statuses = await Promise.all(
    people.map(async (person) => (await app.request(`http://localhost/did/${person}`)).status),
  );

  expect(new Set(statuses)).toEqual(new Set([404]));
});

// XLS-70 CredentialCreate URI: "the URL where users can look up an associated Verifiable Credential document".
test('a credential URI resolves to a VC signed with the key of the issuer DID document', async () => {
  const did = `did:xrpl:1:${RELIEF_ISSUER}`;
  const res = await app.request(
    `http://localhost/did/${RELIEF_ISSUER}/credentials/ECO_RISAI_noto2024`,
  );
  const vc: { credentialSubject: { id: string }; proof: { jwt: string } } = await res.json();
  const document = await (await app.request(`http://localhost/did/${RELIEF_ISSUER}`)).json();
  const key = issuerKey(document, did);
  const [header, payload, signature] = vc.proof.jwt.split('.');

  expect(vc).toMatchObject({
    credentialSubject: { credentialType: 'ECO_RISAI_noto2024' },
    issuer: did,
    type: ['VerifiableCredential', 'XrplCredentialType'],
  });
  expect(
    ed25519.verify(
      Buffer.from(signature, 'base64url'),
      new TextEncoder().encode(`${header}.${payload}`),
      key?.publicKey ?? new Uint8Array(),
    ),
  ).toBe(true);
  // VC Data Model 1.1 §6.3.1 (JWT): "sub MUST represent the id property contained in the credentialSubject".
  expect(JSON.parse(Buffer.from(payload ?? '', 'base64url').toString())).toMatchObject({
    iss: did,
    sub: vc.credentialSubject.id,
  });
});

test('no credential document for a type the issuer does not issue', async () => {
  const res = await app.request(`http://localhost/did/${RELIEF_ISSUER}/credentials/ECO_JUMIN`);

  expect(res.status).toBe(404);
});

test.each([
  ['https://xrp.eco,http://localhost:5174', 'https://xrp.eco', 'xrp.eco'],
  ['not a url,https://xrp.eco', 'https://xrp.eco', 'xrp.eco'],
  [undefined, 'https://request.example', 'browser.example'],
])(
  'with AUTH_ORIGINS %s the server and the browser write the same site to the ledger',
  (authOrigins, origin, host) => {
    expect(siteOrigin(authOrigins, 'https://request.example/api/x')).toBe(origin);

    const browserHost = siteHost(siteHostsOf(authOrigins), 'browser.example');

    expect(voucherProgramLink(browserHost, 'rIssuer')).toBe(`${host}/vouchers?issuer=rIssuer`);
    expect(`https://${browserHost}/c/box-1`).toBe(`https://${host}/c/box-1`);
  },
);
