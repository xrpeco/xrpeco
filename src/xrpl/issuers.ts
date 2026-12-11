import type { RpcClient } from 'xrp-dev/client';
import type { JsonValue } from 'xrp-dev/x402';
import { type CredentialKind, credentialKind } from './credential.ts';
import { didOf, issuerKey, linkedOrigin, linksDomain, readDid, vcKeyMultibase } from './did.ts';

/**
 * A credential's meaning is its issuer and its type together (XLS-70: "the type of credential from the issuer"): anyone
 * can send a CredentialCreate named ECO_SENBAZURU. So a kind is shown by name only when the issuer is the one that kind
 * belongs to. `null` where this deployment has no such issuer.
 */
export type TrustedIssuers = {
  /** Issues ECO_JUMIN: the mock resident register. */
  register: string | null;
  /** Issues ECO_RISAI_<event> and ECO_DAIRI, standing in for the municipality. */
  relief: string | null;
  /** Issues ECO_SENBAZURU and ECO_KAIHO: xrpeco's verifier. */
  verifier: string | null;
};

export type IssuerRole = keyof TrustedIssuers;

/** The kinds each issuer vouches for: what names a credential here, and what its DID document lists. */
export const ISSUED_KINDS: Readonly<Record<IssuerRole, ReadonlyArray<CredentialKind>>> = {
  register: ['JUMIN'],
  relief: ['RISAI', 'DAIRI'],
  verifier: ['SENBAZURU', 'KAIHO'],
};

export const ISSUER_ROLES: ReadonlyArray<IssuerRole> = ['register', 'relief', 'verifier'];

// A box issues these to the shops and recipients it chose; the box is the issuer shown next to them, not vouched for.
const BOX_ISSUED: ReadonlySet<CredentialKind> = new Set(['SHOP', 'UKETORI']);

const issuerOf = (kind: CredentialKind, trusted: TrustedIssuers, subject: string) => {
  if (kind === 'KIGAN') {
    return subject;
  }

  const role = ISSUER_ROLES.find((each) => ISSUED_KINDS[each].includes(kind));

  return role ? trusted[role] : null;
};

/** The kind, when the credential comes from the issuer it names; otherwise null and it is shown as its raw type. */
export const vouchedKind = (
  credential: { CredentialType: string; Issuer: string; Subject: string },
  trusted: TrustedIssuers,
): CredentialKind | null => {
  const kind = credentialKind(credential.CredentialType);

  if (kind === null) {
    return null;
  }

  return BOX_ISSUED.has(kind) || issuerOf(kind, trusted, credential.Subject) === credential.Issuer
    ? kind
    : null;
};

/** Accepted in one press with the others: issued by the account its kind belongs to, never by a box. */
export const acceptsTogether = (
  credential: { CredentialType: string; Issuer: string; Subject: string },
  trusted: TrustedIssuers,
) => {
  const kind = vouchedKind(credential, trusted);

  return kind !== null && !BOX_ISSUED.has(kind);
};

/** `anchored`: the DID's ledger `Data` names the same VC key as the document, so the website cannot swap it. */
export type IssuerTrust = {
  accepted: boolean;
  anchored: boolean;
  did: boolean;
  domain: string | null;
};

/**
 * Trust in an issuer, layer by layer (docs/tx/credentials.md): `did` when its DID names a document that is its own and
 * holds a VC key, and that key is the one the DID's `Data` names when it names one; `anchored` when it does;
 * `domain` when that document's LinkedDomains origin links the DID back in its did-configuration.json; `accepted` only
 * when this deployment lists it. The first three never imply the fourth.
 */
export const readIssuerTrust = async ({
  address,
  client,
  fetchJson,
  networkId,
  nowSec,
  trusted,
}: {
  address: string;
  client: RpcClient;
  fetchJson: (url: string) => Promise<JsonValue>;
  networkId: number;
  nowSec: number;
  trusted: TrustedIssuers;
}): Promise<IssuerTrust> => {
  const accepted = ISSUER_ROLES.some((role) => trusted[role] === address);
  const did = didOf(networkId, address);
  const entry = await readDid(client, address);
  const uri = entry?.uri;
  // ponytail: https only; an ipfs:// document needs a gateway the reader trusts.
  const document = uri?.startsWith('https://') ? await fetchJson(uri).catch(() => null) : null;
  const key = issuerKey(document, did, entry?.data ?? null);
  const anchored = key !== null && entry?.data === vcKeyMultibase(key.publicKey);
  const origin = key ? linkedOrigin(document) : null;

  if (!key || !origin) {
    return { accepted, anchored, did: key !== null, domain: null };
  }

  const configuration = await fetchJson(`${origin}/.well-known/did-configuration.json`).catch(
    () => null,
  );

  return {
    accepted,
    anchored,
    did: true,
    domain: linksDomain(configuration, { did, key, nowSec, origin }) ? origin : null,
  };
};
