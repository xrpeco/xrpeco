import { defineHandler } from 'void';
import { env } from 'void/env';
import { NETWORK_PRESETS } from 'xrp-dev/client';
import type { JsonValue } from 'xrp-dev/x402';
import { registerAddress } from '../../src/demo/keys.ts';
import { RELIEF_ISSUER } from '../../src/demo/scenario.ts';
import {
  credentialTypeDocument,
  didConfiguration,
  issuerDidDocumentOf,
  siteOrigin,
} from '../../src/xrpl/issuerDid.ts';
import { ISSUER_ROLES, readIssuerTrust, type TrustedIssuers } from '../../src/xrpl/issuers.ts';
import { historyClient } from '../../src/xrpl/serverClient.ts';
import { verifierAddress } from '../../src/xrpl/verifier.ts';

/** The accounts whose credentials this deployment names by kind (src/xrpl/issuers.ts). Public addresses only. */
const trustedIssuers = (): TrustedIssuers => ({
  register: registerAddress(env.XRPL_NETWORK === 'xrpl:testnet' ? env.RELIEF_DEMO_SEED : undefined),
  relief: env.XRPL_NETWORK === 'xrpl:testnet' ? RELIEF_ISSUER : null,
  verifier: verifierAddress(env),
});

// The issuer DID routes (routes/did/[address].ts, /.well-known/did-configuration.json) serve these same accounts; this
// file is where the demo issuers are read (vite.config.ts lists it as a demo seam).
export const issuerDidOf = (address: string, requestUrl: string) =>
  issuerDidDocumentOf(env, trustedIssuers(), address, siteOrigin(env.AUTH_ORIGINS, requestUrl));

export const didConfigurationOf = (requestUrl: string, nowSec: number) =>
  didConfiguration(env, trustedIssuers(), siteOrigin(env.AUTH_ORIGINS, requestUrl), nowSec);

export const credentialDocumentOf = (
  address: string,
  type: string,
  requestUrl: string,
  nowSec: number,
) =>
  credentialTypeDocument(
    env,
    trustedIssuers(),
    address,
    type,
    siteOrigin(env.AUTH_ORIGINS, requestUrl),
    nowSec,
  );

const FETCH_TIMEOUT_MS = 5000;

/**
 * Issuer trust for the chat and MCP tools. This site's own issuer documents and did-configuration are answered here:
 * a Worker cannot fetch its own workers.dev host. Any other issuer's are fetched over HTTPS.
 */
export const issuerTrustOf = (requestUrl: string) => async (address: string) => {
  const trusted = trustedIssuers();

  // The URLs come from the ledger, so resolving any account's DID would let anyone with a testnet key make this public
  // tool fetch a host of their choosing. Unlisted issuers are answered without a read.
  if (!ISSUER_ROLES.some((role) => trusted[role] === address)) {
    return { accepted: false, anchored: false, did: false, domain: null };
  }

  const site = siteOrigin(env.AUTH_ORIGINS, requestUrl);
  const nowSec = Math.floor(Date.now() / 1000);

  const fetchJson = async (url: string): Promise<JsonValue> => {
    const target = new URL(url);

    if (target.origin === site) {
      const [, did, account] = target.pathname.split('/');

      return target.pathname === '/.well-known/did-configuration.json'
        ? didConfigurationOf(requestUrl, nowSec)
        : did === 'did' && account
          ? issuerDidOf(account, requestUrl)
          : null;
    }

    const res = await fetch(target, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });

    return res.ok ? res.json() : null;
  };

  return readIssuerTrust({
    address,
    client: historyClient(env.XRPL_NETWORK),
    fetchJson,
    networkId: NETWORK_PRESETS[env.XRPL_NETWORK].networkId,
    nowSec,
    trusted,
  });
};

export const GET = defineHandler(() => trustedIssuers());
