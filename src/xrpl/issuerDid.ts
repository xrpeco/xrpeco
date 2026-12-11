import { NETWORK_PRESETS } from 'xrp-dev/client';
import { ed25519, sha256 } from 'xrp-dev/crypto';
import {
  CREDENTIALS,
  type CredentialKind,
  credentialDocumentUri,
  credentialKind,
} from './credential.ts';
import { base64Url, didOf, issuerDidDocument } from './did.ts';
import { hexUtf8, utf8, utf8FromHex } from './hex.ts';
import { ISSUED_KINDS, ISSUER_ROLES, type IssuerRole, type TrustedIssuers } from './issuers.ts';

type IssuerEnv = {
  RELIEF_DEMO_SEED?: string | undefined;
  XRPL_NETWORK: 'xrpl:mainnet' | 'xrpl:testnet';
  XRPL_VERIFIER_SEED?: string | undefined;
};

// The mock municipality and its register exist on testnet only; their seed is the demo's.
const demoSeed = (env: IssuerEnv) =>
  env.XRPL_NETWORK === 'xrpl:testnet' ? env.RELIEF_DEMO_SEED : undefined;

/** The site everything written to the ledger names: the first `AUTH_ORIGINS` entry that is a URL, else the origin it was asked on. */
export const siteOrigin = (authOrigins: string | undefined, requestUrl: string) => {
  const first = (authOrigins ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .find((entry) => URL.canParse(entry));

  return new URL(first ?? requestUrl).origin;
};

/** The browser's `siteOrigin` host: the first of the loader's `siteHostsOf(AUTH_ORIGINS)`, else the page's own host. */
export const siteHost = (siteHosts: ReadonlyArray<string>, pageHost: string) =>
  siteHosts[0] ?? pageHost;

// Each issuer's VC key is derived from the secret its ledger key comes from, so no new secret has to be kept, yet it
// is a different key: a VC signature can never sign a transaction. ponytail: whoever holds the seed holds both; give
// the VC key its own secret when an issuer moves off the demo seed.
const vcPrivateKey = (secret: string, role: IssuerRole) =>
  sha256(utf8(`xrp.eco/did-vc\n${secret}\n${role}`));

// Only the issuers this deployment lists (`/api/issuers`) and holds the secret of.
const issuers = (env: IssuerEnv, trusted: TrustedIssuers) =>
  ISSUER_ROLES.flatMap((role) => {
    const address = trusted[role];
    const secret = role === 'verifier' ? env.XRPL_VERIFIER_SEED : demoSeed(env);

    return address && secret ? [{ address, role, secret }] : [];
  });

const credentialTypes = (role: IssuerRole) =>
  ISSUED_KINDS[role].map((kind) =>
    // Issued per disaster: ECO_RISAI_<event> (src/xrpl/credential.ts).
    kind === 'RISAI' ? 'ECO_RISAI_<event>' : (utf8FromHex(CREDENTIALS[kind]) ?? kind),
  );

/** The DID document of one of this deployment's issuers; null for any other account, people included. */
export const issuerDidDocumentOf = (
  env: IssuerEnv,
  trusted: TrustedIssuers,
  address: string,
  origin: string,
) => {
  const issuer = issuers(env, trusted).find((each) => each.address === address);

  if (!issuer) {
    return null;
  }

  const privateKey = vcPrivateKey(issuer.secret, issuer.role);
  const publicKey = ed25519.getPublicKey(privateKey);
  privateKey.fill(0);

  return issuerDidDocument({
    account: address,
    credentialTypes: credentialTypes(issuer.role),
    networkId: NETWORK_PRESETS[env.XRPL_NETWORK].networkId,
    origin,
    publicKey,
  });
};

const DAY_SECONDS = 24 * 60 * 60;

const jwtPart = (value: unknown) => base64Url(utf8(JSON.stringify(value)));

// A compact JWS (EdDSA) over `payload`, signed with the issuer's VC key named in its DID document as `#vc`.
const signedJwt = (issuer: { role: IssuerRole; secret: string }, did: string, payload: unknown) => {
  const signingInput = `${jwtPart({ alg: 'EdDSA', kid: `${did}#vc` })}.${jwtPart(payload)}`;
  const privateKey = vcPrivateKey(issuer.secret, issuer.role);
  const signature = ed25519.sign(utf8(signingInput), privateKey);
  privateKey.fill(0);

  return `${signingInput}.${base64Url(signature)}`;
};

const MEANING: Partial<Record<CredentialKind, string>> = {
  DAIRI: 'The holder may claim relief on behalf of a resident who has no phone.',
  JUMIN: "The holder lives in the issuing municipality's resident register.",
  KAIHO: "The verifier states that this 備え box's pledges were released.",
  RISAI: 'The holder is eligible for statutory relief for the named disaster event.',
  SENBAZURU: "The verifier states that this box's spending report matches the ledger.",
};

/**
 * The Verifiable Credential document a CredentialCreate URI names (XLS-70: "the URL where users can look up an
 * associated Verifiable Credential document"): what this issuer means by one credential type, signed with the VC key of
 * its DID document. It describes the type, not a holder: the holder is the ledger entry's Subject, and no personal data
 * is published. Null when this deployment's issuer does not issue that type. Valid for a year from the start of the UTC
 * day, like didConfiguration.
 */
export const credentialTypeDocument = (
  env: IssuerEnv,
  trusted: TrustedIssuers,
  address: string,
  type: string,
  origin: string,
  nowSec: number,
) => {
  const issuer = issuers(env, trusted).find((each) => each.address === address);
  const kind = credentialKind(hexUtf8(type));

  if (!issuer || !kind || !ISSUED_KINDS[issuer.role].includes(kind)) {
    return null;
  }

  const did = didOf(NETWORK_PRESETS[env.XRPL_NETWORK].networkId, address);
  const nbf = nowSec - (nowSec % DAY_SECONDS);
  const exp = nbf + 365 * DAY_SECONDS;
  const vc = {
    '@context': ['https://www.w3.org/2018/credentials/v1'],
    credentialSubject: {
      credentialType: type,
      id: credentialDocumentUri(origin, address, type),
      meaning: MEANING[kind] ?? null,
    },
    expirationDate: new Date(exp * 1000).toISOString(),
    issuanceDate: new Date(nbf * 1000).toISOString(),
    issuer: did,
    type: ['VerifiableCredential', 'XrplCredentialType'],
  };

  return {
    ...vc,
    proof: {
      jwt: signedJwt(issuer, did, { exp, iss: did, nbf, sub: vc.credentialSubject.id, vc }),
      type: 'JwtProof2020',
    },
  };
};

/**
 * `/.well-known/did-configuration.json` (DIF Well Known DID Configuration v1.0, JWT form): one Domain Linkage
 * Credential per issuer, signed with its VC key, so the origin names each DID back. Valid for a year from the start of
 * the UTC day, so the answer stays the same all day.
 */
export const didConfiguration = (
  env: IssuerEnv,
  trusted: TrustedIssuers,
  origin: string,
  nowSec: number,
) => {
  const nbf = nowSec - (nowSec % DAY_SECONDS);
  const exp = nbf + 365 * DAY_SECONDS;
  const networkId = NETWORK_PRESETS[env.XRPL_NETWORK].networkId;

  return {
    '@context': 'https://identity.foundation/.well-known/did-configuration/v1',
    linked_dids: issuers(env, trusted).map((issuer) => {
      const did = didOf(networkId, issuer.address);

      return signedJwt(issuer, did, {
        exp,
        iss: did,
        nbf,
        sub: did,
        vc: {
          '@context': [
            'https://www.w3.org/2018/credentials/v1',
            'https://identity.foundation/.well-known/did-configuration/v1',
          ],
          credentialSubject: { id: did, origin },
          expirationDate: new Date(exp * 1000).toISOString(),
          issuanceDate: new Date(nbf * 1000).toISOString(),
          issuer: did,
          type: ['VerifiableCredential', 'DomainLinkageCredential'],
        },
      });
    }),
  };
};
