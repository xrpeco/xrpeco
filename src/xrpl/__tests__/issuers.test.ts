import { expect, test } from 'vite-plus/test';
import { ClientError } from 'xrp-dev/client';
import { entropyToSeed } from 'xrp-dev/wallet';
import type { JsonValue } from 'xrp-dev/x402';
import { fakeLedger, testWallet } from '../../test/fakes.ts';
import { CREDENTIALS } from '../credential.ts';
import { hexUtf8 } from '../hex.ts';
import { didConfiguration, issuerDidDocumentOf } from '../issuerDid.ts';
import { acceptsTogether, readIssuerTrust, type TrustedIssuers, vouchedKind } from '../issuers.ts';

const verifier = testWallet(1).address;
const stranger = testWallet(2).address;
const box = testWallet(3).address;
const trusted = { register: null, relief: null, verifier };

test('issuer trust reads three layers, and an issuer this deployment does not list is not accepted even with DID and domain', async () => {
  const origin = 'https://xrp.eco';
  const nowSec = Date.UTC(2026, 11, 8) / 1000;
  const env = {
    XRPL_NETWORK: 'xrpl:testnet' as const,
    XRPL_VERIFIER_SEED: entropyToSeed(new Uint8Array(16).fill(1), 'ed25519'),
  };
  const document = issuerDidDocumentOf(env, trusted, verifier, origin);
  const documentUri = `${origin}/did/${verifier}`;

  const read = (
    configuration: JsonValue,
    list: TrustedIssuers,
    uri: string | null = documentUri,
    at = nowSec,
  ) =>
    readIssuerTrust({
      address: verifier,
      client: fakeLedger({
        ledger_entry: () => {
          if (!uri) {
            throw new ClientError({ message: 'entryNotFound', reason: 'rippled_error' });
          }

          return { node: { URI: hexUtf8(uri) } };
        },
      }).client,
      fetchJson: async (url) => {
        if (url === documentUri) {
          return document;
        }

        if (url === `${origin}/.well-known/did-configuration.json`) {
          return configuration;
        }

        throw new Error(`unexpected fetch ${url}`);
      },
      networkId: 1,
      nowSec: at,
      trusted: list,
    });

  const linked = didConfiguration(env, trusted, origin, nowSec);

  expect(await read(linked, trusted)).toEqual({
    accepted: true,
    anchored: false,
    did: true,
    domain: origin,
  });
  expect(await read(linked, { ...trusted, verifier: null })).toEqual({
    accepted: false,
    anchored: false,
    did: true,
    domain: origin,
  });
  // The domain links another origin, lists nothing, or the linkage has expired: the DID stands, the domain does not.
  expect(
    await read(didConfiguration(env, trusted, 'https://evil.example', nowSec), trusted),
  ).toEqual({
    accepted: true,
    anchored: false,
    did: true,
    domain: null,
  });
  expect(await read({ linked_dids: [] }, trusted)).toEqual({
    accepted: true,
    anchored: false,
    did: true,
    domain: null,
  });
  expect(await read(linked, trusted, documentUri, nowSec + 400 * 24 * 60 * 60)).toEqual({
    accepted: true,
    anchored: false,
    did: true,
    domain: null,
  });
  expect(await read(linked, trusted, null)).toEqual({
    accepted: true,
    anchored: false,
    did: false,
    domain: null,
  });
});

const keyEnv = (fill: number) => ({
  XRPL_NETWORK: 'xrpl:testnet' as const,
  XRPL_VERIFIER_SEED: entropyToSeed(new Uint8Array(16).fill(fill), 'ed25519'),
});

test('a DID whose ledger Data names the VC key anchors it; a document naming another key is no DID at all', async () => {
  const origin = 'https://xrp.eco';
  const uri = hexUtf8(`${origin}/did/${verifier}`);
  const served = issuerDidDocumentOf(keyEnv(1), trusted, verifier, origin);
  const anchoredKey = served?.verificationMethod[0]?.publicKeyMultibase ?? '';
  const otherKey =
    issuerDidDocumentOf(keyEnv(2), trusted, verifier, origin)?.verificationMethod[0]
      ?.publicKeyMultibase ?? '';

  const read = (node: { Data?: string; URI: string }) =>
    readIssuerTrust({
      address: verifier,
      client: fakeLedger({ ledger_entry: () => ({ node }) }).client,
      fetchJson: async (url) =>
        url.endsWith('did-configuration.json') ? { linked_dids: [] } : served,
      networkId: 1,
      nowSec: Date.UTC(2026, 11, 8) / 1000,
      trusted,
    });

  expect(await read({ Data: hexUtf8(anchoredKey), URI: uri })).toEqual({
    accepted: true,
    anchored: true,
    did: true,
    domain: null,
  });
  expect(await read({ Data: hexUtf8(otherKey), URI: uri })).toEqual({
    accepted: true,
    anchored: false,
    did: false,
    domain: null,
  });
  expect(await read({ URI: uri })).toEqual({
    accepted: true,
    anchored: false,
    did: true,
    domain: null,
  });
});

test('a kind is named only when its own issuer sent it; a copied name is just a type', () => {
  const crane = { CredentialType: CREDENTIALS.SENBAZURU, Subject: box };

  expect(vouchedKind({ ...crane, Issuer: verifier }, trusted)).toBe('SENBAZURU');
  expect(vouchedKind({ ...crane, Issuer: stranger }, trusted)).toBeNull();
  // No register on this deployment: a residence credential is never named.
  expect(
    vouchedKind({ CredentialType: CREDENTIALS.JUMIN, Issuer: stranger, Subject: box }, trusted),
  ).toBeNull();
});

test('a box’s own record and the credentials a box hands out keep their names, but only vouched ones go in one press', () => {
  const kigan = { CredentialType: CREDENTIALS.KIGAN, Issuer: box, Subject: box };
  const shop = { CredentialType: CREDENTIALS.SHOP, Issuer: box, Subject: stranger };

  expect(vouchedKind(kigan, trusted)).toBe('KIGAN');
  expect(vouchedKind({ ...kigan, Issuer: stranger }, trusted)).toBeNull();
  expect(vouchedKind(shop, trusted)).toBe('SHOP');
  expect(acceptsTogether(shop, trusted)).toBe(false);
  expect(
    acceptsTogether(
      { CredentialType: CREDENTIALS.SENBAZURU, Issuer: verifier, Subject: box },
      trusted,
    ),
  ).toBe(true);
});
