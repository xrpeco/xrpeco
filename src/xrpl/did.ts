import * as v from 'valibot';
import type { RpcClient } from 'xrp-dev/client';
import type { TxJson } from 'xrp-dev/codec';
import { base58Decode, base58Encode, concatBytes, ed25519 } from 'xrp-dev/crypto';
import { isEntryMissing } from './account.ts';
import { fromBase64Url, hexUtf8, toBase64Url, utf8, utf8FromHex } from './hex.ts';

// The XLS-40 document encodes its parts the same way as every other base64url field (src/xrpl/hex.ts).
export const base64Url = toBase64Url;

// XLS-40: URI, Data and DIDDocument are each capped at 256 bytes.
const FIELD_MAX_BYTES = 256;

/** XLS-40's identifier: `did:xrpl:<NetworkID>:<address>` (testnet's NetworkID is 1, mainnet's 0). */
export const didOf = (networkId: number, account: string) => `did:xrpl:${networkId}:${account}`;

/** Where an issuer's DID URI points: its document, served by routes/did/[address].ts on `origin`. */
export const issuerDidUri = (origin: string, account: string) => `${origin}/did/${account}`;

/**
 * A minimal W3C DID document naming the box's page, kept whole in the ledger's DIDDocument field: no IPFS pin and no
 * server to trust. A box with a UUID id comes to about 220 to 235 bytes, depending on the host. As a `data:` URI in the
 * URI field it is over 256 bytes once percent-encoded or in base64, so it does not fit.
 */
export const boxDidDocument = (networkId: number, account: string, page: string) =>
  JSON.stringify({
    '@context': 'https://www.w3.org/ns/did/v1',
    id: didOf(networkId, account),
    service: [{ id: '#box', serviceEndpoint: page, type: 'DonationBox' }],
  });

const fieldHex = (text: string, name: string) => {
  const hex = hexUtf8(text);

  if (hex.length / 2 > FIELD_MAX_BYTES) {
    throw new Error(`The DID ${name} is over 256 bytes.`);
  }

  return hex;
};

// Only the fields given are written: DIDSet leaves an omitted URI, Data or DIDDocument as it was.
export const didSetTx = (
  account: string,
  {
    data,
    document,
    uri,
  }: { data?: string | undefined; document?: string | undefined; uri?: string | undefined },
): TxJson => {
  const tx: TxJson = { Account: account, TransactionType: 'DIDSet' };

  if (data !== undefined) {
    tx.Data = fieldHex(data, 'Data');
  }

  if (document !== undefined) {
    tx.DIDDocument = fieldHex(document, 'document');
  }

  if (uri !== undefined) {
    tx.URI = fieldHex(uri, 'URI');
  }

  return tx;
};

// Multibase `z` is Bitcoin's base58; xrp-dev encodes with the XRPL alphabet, the same 58 digits under other letters.
const XRPL_58 = 'rpshnaf39wBUDNEGHJKLM4PQRST7VWXYZ2bcdeCg65jkm8oFqi1tuvAxyz';
const BITCOIN_58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const swap58 = (text: string, from: string, to: string) =>
  Array.from(text, (digit) => to.charAt(from.indexOf(digit)) || '0').join('');

// The multicodec prefix of an Ed25519 public key in a Multikey.
const ED25519_PUB = Uint8Array.of(0xed, 0x01);

/**
 * An Ed25519 key as a Multikey `publicKeyMultibase` (z + base58btc). An issuer writes its VC key this way into its DID's
 * `Data` (XLS-40, 256 bytes at most; this is 48), so the ledger, not only the website, says which key is its own.
 */
export const vcKeyMultibase = (publicKey: Uint8Array) =>
  `z${swap58(base58Encode(concatBytes(ED25519_PUB, publicKey)), XRPL_58, BITCOIN_58)}`;

/**
 * A credential issuer's DID document, served from the URI its DID names (W3C DID Core / Controlled Identifiers v1.0):
 * the Ed25519 key it signs VCs with (not its ledger key), its domain linked both ways (DIF Well Known DID
 * Configuration) and the credential types it issues. It names the issuer only, never anyone it issued to.
 */
export const issuerDidDocument = ({
  account,
  credentialTypes,
  networkId,
  origin,
  publicKey,
}: {
  account: string;
  credentialTypes: Array<string>;
  networkId: number;
  origin: string;
  publicKey: Uint8Array;
}) => {
  const id = didOf(networkId, account);
  const key = `${id}#vc`;

  return {
    '@context': ['https://www.w3.org/ns/did/v1', 'https://w3id.org/security/multikey/v1'],
    alsoKnownAs: [origin],
    assertionMethod: [key],
    credentialTypes,
    id,
    service: [{ id: `${id}#domain`, serviceEndpoint: origin, type: 'LinkedDomains' }],
    verificationMethod: [
      {
        controller: id,
        id: key,
        publicKeyMultibase: vcKeyMultibase(publicKey),
        type: 'Multikey',
      },
    ],
  };
};

const issuerDocument = v.object({
  assertionMethod: v.array(v.string()),
  id: v.string(),
  service: v.optional(v.array(v.object({ serviceEndpoint: v.unknown(), type: v.string() }))),
  verificationMethod: v.array(
    v.object({ id: v.string(), publicKeyMultibase: v.optional(v.string()), type: v.string() }),
  ),
});

/**
 * The Ed25519 key a DID document asserts with, when the document is the one of `did`; null otherwise. `anchored` is the
 * key the DID's own `Data` names on the ledger: a document naming another key is refused, since whoever runs the
 * website could have swapped it. Without one (a DID set before keys were anchored) the document's key is taken as is.
 */
export const issuerKey = (
  document: unknown,
  did: string,
  anchored: string | null = null,
): { id: string; publicKey: Uint8Array } | null => {
  const parsed = v.safeParse(issuerDocument, document);

  if (!parsed.success || parsed.output.id !== did) {
    return null;
  }

  const { assertionMethod, verificationMethod } = parsed.output;
  const method = verificationMethod.find(
    ({ id, type }) => type === 'Multikey' && assertionMethod.includes(id),
  );
  const multibase = method?.publicKeyMultibase;

  if (
    !method ||
    !multibase?.startsWith('z') ||
    (anchored?.startsWith('z') && multibase !== anchored)
  ) {
    return null;
  }

  try {
    const bytes = base58Decode(swap58(multibase.slice(1), BITCOIN_58, XRPL_58));

    return bytes.length === 34 && bytes[0] === ED25519_PUB[0] && bytes[1] === ED25519_PUB[1]
      ? { id: method.id, publicKey: bytes.slice(2) }
      : null;
  } catch {
    return null;
  }
};

/** The HTTPS origin a DID document's LinkedDomains service names, or null. */
export const linkedOrigin = (document: unknown): string | null => {
  const parsed = v.safeParse(issuerDocument, document);
  const endpoint = parsed.success
    ? parsed.output.service?.find(({ type }) => type === 'LinkedDomains')?.serviceEndpoint
    : null;

  try {
    return typeof endpoint === 'string' &&
      new URL(endpoint).origin === endpoint &&
      endpoint.startsWith('https://')
      ? endpoint
      : null;
  } catch {
    return null;
  }
};

const linkage = v.object({ linked_dids: v.array(v.string()) });
const jwtHeader = v.object({ alg: v.literal('EdDSA'), kid: v.string() });
const jwtPayload = v.object({
  exp: v.number(),
  iss: v.string(),
  nbf: v.number(),
  sub: v.string(),
  vc: v.object({
    credentialSubject: v.object({ id: v.string(), origin: v.string() }),
    type: v.array(v.string()),
  }),
});

const jsonOf = (part: string) => JSON.parse(new TextDecoder().decode(fromBase64Url(part)));

/**
 * Whether a `/.well-known/did-configuration.json` (DIF Well Known DID Configuration, JWT form) holds a Domain Linkage
 * Credential for `did` and `origin`, in force at `nowSec` and signed by the DID document's assertion key.
 */
export const linksDomain = (
  configuration: unknown,
  {
    did,
    key,
    nowSec,
    origin,
  }: { did: string; key: { id: string; publicKey: Uint8Array }; nowSec: number; origin: string },
) => {
  const parsed = v.safeParse(linkage, configuration);

  return (
    parsed.success &&
    parsed.output.linked_dids.some((jwt) => {
      const [header, payload, signature, ...rest] = jwt.split('.');

      if (!header || !payload || !signature || rest.length > 0) {
        return false;
      }

      try {
        const { kid } = v.parse(jwtHeader, jsonOf(header));
        const claims = v.parse(jwtPayload, jsonOf(payload));

        return (
          kid === key.id &&
          claims.iss === did &&
          claims.sub === did &&
          claims.vc.credentialSubject.id === did &&
          claims.vc.credentialSubject.origin === origin &&
          claims.vc.type.includes('DomainLinkageCredential') &&
          claims.nbf <= nowSec &&
          nowSec < claims.exp &&
          ed25519.verify(fromBase64Url(signature), utf8(`${header}.${payload}`), key.publicKey)
        );
      } catch {
        return false;
      }
    })
  );
};

const didEntry = v.object({
  node: v.object({
    Data: v.optional(v.string()),
    DIDDocument: v.optional(v.string()),
    URI: v.optional(v.string()),
  }),
});

export type Did = { document: string | null; uri: string | null };

/**
 * The account's own DID, read straight from the ledger: only its key holder can set it. Null when it has none. `data`
 * is the Data field; an issuer keeps its VC key there (vcKeyMultibase).
 */
export const readDid = async (
  client: RpcClient,
  account: string,
): Promise<(Did & { data: string | null }) | null> => {
  try {
    const { node } = v.parse(
      didEntry,
      await client.request('ledger_entry', { did: account, ledger_index: 'validated' }),
    );

    return {
      data: node.Data ? utf8FromHex(node.Data) : null,
      document: node.DIDDocument ? utf8FromHex(node.DIDDocument) : null,
      uri: node.URI ? utf8FromHex(node.URI) : null,
    };
  } catch (error) {
    if (error instanceof Error && isEntryMissing(error)) {
      return null;
    }

    throw error;
  }
};

const service = v.object({
  service: v.array(v.object({ serviceEndpoint: v.string(), type: v.string() })),
});

// The page a DID document's DonationBox service names; null for someone else's document (not JSON, or no such service).
const documentPage = (document: string): string | null => {
  try {
    const parsed = v.safeParse(service, JSON.parse(document));

    return parsed.success
      ? (parsed.output.service.find(({ type }) => type === 'DonationBox')?.serviceEndpoint ?? null)
      : null;
  } catch {
    return null;
  }
};

/**
 * The page the DID names: the document's DonationBox service, else a bare URI (how boxes linked before the document).
 * Both are the account's own statement; nothing here says who the account belongs to.
 */
export const didPage = (did: Did | null): string | null =>
  (did?.document ? documentPage(did.document) : null) ?? did?.uri ?? null;

/** Whether the account keeps a DID document of its own that publishing ours would replace. */
export const holdsOtherDocument = (did: Did | null) =>
  Boolean(did?.document) && documentPage(did?.document ?? '') === null;

/**
 * The hosts of `AUTH_ORIGINS` (comma-separated): every host xrpeco is served from. A DID names the box on the host it
 * was set on; while both the old and the new host are listed, the same account still names the same box, and
 * organizers should not have to sign again. Unset or malformed entries add nothing.
 */
export const siteHostsOf = (authOrigins: string | undefined): Array<string> =>
  (authOrigins ?? '').split(',').flatMap((entry) => {
    try {
      return [new URL(entry.trim()).host.toLowerCase()];
    } catch {
      return [];
    }
  });

/**
 * Whether a page named in a DID is `pathname` on this site (this host or one of `siteHosts`; HTTPS or scheme-less),
 * ignoring trailing slash and host case.
 */
export const vouchesFor = (
  page: string | null,
  host: string,
  pathname: string,
  siteHosts: ReadonlyArray<string> = [],
) => {
  if (!page || /^http:\/\//i.test(page)) {
    return false;
  }

  const withoutQuery = page.split(/[?#]/, 1)[0] ?? '';
  const normalized = withoutQuery.replace(/^https:\/\//i, '').replace(/\/$/, '');
  const slash = normalized.indexOf('/');
  const pageHost = (slash === -1 ? normalized : normalized.slice(0, slash)).toLowerCase();
  const pagePath = slash === -1 ? '' : normalized.slice(slash);

  return (
    (pageHost === host.toLowerCase() || siteHosts.includes(pageHost)) &&
    pagePath === pathname.replace(/\/$/, '')
  );
};

/**
 * The URI a box's DIDSet writes for its pinned description (docs/design-upgrades.md, chapter 9): only over an empty
 * URI or one xrpeco wrote (an `ipfs://` description, or a page on one of `siteHosts`). Undefined leaves a URI the
 * account set for something else.
 */
export const boxDescriptionUri = (
  did: Did | null,
  pinned: string | null,
  siteHosts: ReadonlyArray<string>,
) => {
  const current = did?.uri;

  if (!pinned) {
    return undefined;
  }

  if (!current || current.startsWith('ipfs://')) {
    return pinned;
  }

  const host =
    current
      .replace(/^https:\/\//i, '')
      .split(/[/?#]/, 1)[0]
      ?.toLowerCase() ?? '';

  return siteHosts.includes(host) ? pinned : undefined;
};
