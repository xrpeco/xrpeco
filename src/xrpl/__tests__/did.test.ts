import { expect, test } from 'vite-plus/test';
import { ClientError } from 'xrp-dev/client';
import { ed25519 } from 'xrp-dev/crypto';
import { fakeLedger, testWallet } from '../../test/fakes.ts';
import {
  boxDescriptionUri,
  boxDidDocument,
  didPage,
  didSetTx,
  holdsOtherDocument,
  issuerDidDocument,
  issuerKey,
  linkedOrigin,
  readDid,
  siteHostsOf,
  vouchesFor,
} from '../did.ts';
import { hexUtf8 } from '../hex.ts';

const box = 'rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh';

test('an issuer DID document names its VC key, its domain and the types it issues, and no one else', () => {
  const publicKey = ed25519.getPublicKey(new Uint8Array(32).fill(7));
  const did = `did:xrpl:1:${box}`;

  const document = issuerDidDocument({
    account: box,
    credentialTypes: ['ECO_SENBAZURU', 'ECO_KAIHO'],
    networkId: 1,
    origin: 'https://xrp.eco',
    publicKey,
  });

  expect(document).toEqual({
    '@context': ['https://www.w3.org/ns/did/v1', 'https://w3id.org/security/multikey/v1'],
    alsoKnownAs: ['https://xrp.eco'],
    assertionMethod: [`${did}#vc`],
    credentialTypes: ['ECO_SENBAZURU', 'ECO_KAIHO'],
    id: did,
    service: [{ id: `${did}#domain`, serviceEndpoint: 'https://xrp.eco', type: 'LinkedDomains' }],
    verificationMethod: [
      {
        controller: did,
        id: `${did}#vc`,
        // Every Ed25519 Multikey starts z6Mk: multibase base58btc of the 0xed01 multicodec prefix.
        publicKeyMultibase: expect.stringMatching(/^z6Mk[1-9A-HJ-NP-Za-km-z]+$/),
        type: 'Multikey',
      },
    ],
  });
  expect(issuerKey(document, did)).toEqual({ id: `${did}#vc`, publicKey });
  expect(issuerKey(document, `did:xrpl:1:${testWallet(1).address}`)).toBeNull();
  expect(linkedOrigin(document)).toBe('https://xrp.eco');
});

test('an issuer DIDSet writes only the URI of its document, at most 256 bytes', () => {
  const uri = `https://old.example/did/${box}`;

  expect(didSetTx(box, { uri })).toEqual({
    Account: box,
    TransactionType: 'DIDSet',
    URI: hexUtf8(uri),
  });
  expect(() => didSetTx(box, { uri: `https://xrp.eco/${'x'.repeat(250)}` })).toThrow(
    'The DID URI is over 256 bytes.',
  );
});

test('a box description URI replaces only an empty or xrpeco-written URI, in the DIDSet that writes the document', () => {
  const hosts = siteHostsOf('https://old.example,https://xrp.eco');
  const pinned = 'ipfs://bafkreih5aznjvttude6c3wbvqeebb6rlx5wkbzyppv7garjiubll2ceym4';
  const page = 'https://xrp.eco/c/abc';
  const document = boxDidDocument(1, box, page);

  expect(boxDescriptionUri(null, pinned, hosts)).toBe(pinned);
  expect(boxDescriptionUri({ document: null, uri: 'https://xrp.eco/c/abc' }, pinned, hosts)).toBe(
    pinned,
  );
  expect(boxDescriptionUri({ document: null, uri: 'old.example/c/abc' }, pinned, hosts)).toBe(
    pinned,
  );
  expect(boxDescriptionUri({ document, uri: 'ipfs://bafyold' }, pinned, hosts)).toBe(pinned);
  // Someone else's URI stays: an omitted field is left as it is by DIDSet.
  expect(
    boxDescriptionUri({ document: null, uri: 'https://example.org/me' }, pinned, hosts),
  ).toBeUndefined();
  expect(boxDescriptionUri({ document: null, uri: 'http://xrp.eco/c/abc' }, pinned, hosts)).toBe(
    undefined,
  );
  expect(boxDescriptionUri(null, null, hosts)).toBeUndefined();

  const tx = didSetTx(box, { document, uri: boxDescriptionUri(null, pinned, hosts) });

  expect(tx.URI).toBe(hexUtf8(pinned));
  expect(tx.DIDDocument).toBe(hexUtf8(document));
  expect(didSetTx(box, { document, uri: undefined })).not.toHaveProperty('URI');
  // Once the description lands the page still comes from the document; an old URI-only box still names its page.
  expect(didPage({ document, uri: pinned })).toBe(page);
  expect(didPage({ document: null, uri: page })).toBe(page);
});

test('a DID page vouches only for the exact campaign on this site', () => {
  expect(vouchesFor('https://xrp.eco/c/abc', 'xrp.eco', '/c/abc')).toBe(true);
  expect(vouchesFor('xrp.eco/c/abc/', 'XRP.eco', '/c/abc')).toBe(true);
  expect(vouchesFor('https://localhost:5173/c/abc', 'localhost:5173', '/c/abc')).toBe(true);
  expect(vouchesFor('https://xrp.eco/c/abcd', 'xrp.eco', '/c/abc')).toBe(false);
  expect(vouchesFor('https://evil.example/c/abc', 'xrp.eco', '/c/abc')).toBe(false);
  expect(vouchesFor('https://xrp.eco.evil.example/c/abc', 'xrp.eco', '/c/abc')).toBe(false);
  expect(vouchesFor('http://xrp.eco/c/abc', 'xrp.eco', '/c/abc')).toBe(false);
  expect(vouchesFor(null, 'xrp.eco', '/c/abc')).toBe(false);
});

// A DID set on any AUTH_ORIGINS host counts, so organizers never sign it again for another host.
test('a DID set on a configured host of the site vouches, any other host never', () => {
  const both = siteHostsOf('https://old.example, https://xrp.eco/');

  expect(both).toEqual(['old.example', 'xrp.eco']);
  expect(vouchesFor('https://old.example/c/abc', 'xrp.eco', '/c/abc', both)).toBe(true);
  expect(vouchesFor('https://xrp.eco/c/abc', 'old.example', '/c/abc', both)).toBe(true);
  expect(vouchesFor('https://old.example/c/abc', 'xrp.eco', '/c/other', both)).toBe(false);
  expect(vouchesFor('https://other.589.workers.dev/c/abc', 'xrp.eco', '/c/abc', both)).toBe(false);
});

test('a host missing from AUTH_ORIGINS is not ours, even the one we may move to', () => {
  const current = siteHostsOf('https://old.example');

  expect(vouchesFor('https://xrp.eco/c/abc', 'old.example', '/c/abc', current)).toBe(false);
  expect(vouchesFor('https://xrp.eco/c/abc', 'old.example', '/c/abc')).toBe(false);
  expect(siteHostsOf(undefined)).toEqual([]);
  expect(siteHostsOf('not a url')).toEqual([]);
});

test('only a DID document of another use counts as one to replace', () => {
  const ours = boxDidDocument(1, box, 'https://xrp.eco/c/abc');

  expect(holdsOtherDocument({ document: '{"id":"did:example:1"}', uri: null })).toBe(true);
  expect(holdsOtherDocument({ document: 'not json', uri: null })).toBe(true);
  expect(holdsOtherDocument({ document: ours, uri: null })).toBe(false);
  expect(holdsOtherDocument({ document: null, uri: 'https://example.com' })).toBe(false);
  expect(holdsOtherDocument(null)).toBe(false);
});

// The longest box page today: a UUID id on the workers.dev host. It has to fit the ledger's 256-byte field whole.
test('a box DID document fits the DIDDocument field and names the page and the did:xrpl id', () => {
  const page = 'https://old.example/c/42eae172-fdfa-4531-90aa-95b6436704bb';
  const tx = didSetTx(box, { document: boxDidDocument(1, box, page) });

  expect(String(tx.DIDDocument).length / 2).toBeLessThanOrEqual(256);
  expect(tx).not.toHaveProperty('URI');

  const document = JSON.parse(Buffer.from(String(tx.DIDDocument), 'hex').toString('utf8'));

  expect(document.id).toBe(`did:xrpl:1:${box}`);
  expect(didPage({ document: JSON.stringify(document), uri: null })).toBe(page);
});

test('a DID document over 256 bytes is refused', () => {
  expect(() =>
    didSetTx(box, { document: boxDidDocument(1, box, `https://xrp.eco/${'x'.repeat(200)}`) }),
  ).toThrow('The DID document is over 256 bytes.');
});

test('the page comes from the DonationBox service, else from a bare URI set before', () => {
  const document = boxDidDocument(1, box, 'https://xrp.eco/c/new');

  expect(didPage({ document, uri: 'https://xrp.eco/c/old' })).toBe('https://xrp.eco/c/new');
  expect(didPage({ document: null, uri: 'https://xrp.eco/c/old' })).toBe('https://xrp.eco/c/old');
  // Someone else's document (not JSON, or with no DonationBox service) leaves the URI.
  expect(didPage({ document: 'doc', uri: 'https://xrp.eco/c/old' })).toBe('https://xrp.eco/c/old');
  expect(didPage({ document: '{"service":[]}', uri: null })).toBeNull();
  expect(didPage(null)).toBeNull();
});

test('readDid decodes all three fields from the ledger entry', async () => {
  const { client } = fakeLedger({
    ledger_entry: () => ({
      node: {
        Data: hexUtf8('z6MkAnchoredKey'),
        DIDDocument: hexUtf8('{"service":[]}'),
        URI: hexUtf8('https://xrp.eco/c/abc'),
      },
    }),
  });

  expect(await readDid(client, box)).toEqual({
    data: 'z6MkAnchoredKey',
    document: '{"service":[]}',
    uri: 'https://xrp.eco/c/abc',
  });
});

// rippled and Clio say "Entry not found." in the message; only the error code says entryNotFound.
test.each(['ledger_entry: Entry not found.', 'ledger_entry: entryNotFound'])(
  'an account without a DID reads as no DID (%s)',
  async (message) => {
    const { client } = fakeLedger({
      ledger_entry: () => {
        throw new ClientError({ message, reason: 'rippled_error' });
      },
    });

    expect(await readDid(client, box)).toBeNull();
  },
);
