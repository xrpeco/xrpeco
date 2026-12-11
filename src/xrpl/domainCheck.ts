import * as v from 'valibot';
import { env } from 'void/env';
import { readCapped } from '../lib/readCapped.ts';
import { ECO_APP } from './app.ts';
import { siteHostsOf } from './did.ts';
import {
  domainCheck,
  domainFromHex,
  domainStatus,
  tomlAccounts,
  tomlUrl,
  type DomainCheck,
} from './domain.ts';
import { listedToml } from './domainToml.ts';
import { serverClient } from './serverClient.ts';
import { tomlNetwork } from './xrpLedgerToml.ts';

// Ops choices, not protocol limits: a 10-minute cache, a 5 s fetch, and a 64 KB body cap for one domain's toml.
const CACHE_SECONDS = 600;
const TOML_TIMEOUT_MS = 5000;
const TOML_MAX_BYTES = 64_000;

const readToml = async (domain: string) => {
  // 'manual': a redirect would let the domain point us anywhere, so it counts as no toml.
  const response = await fetch(tomlUrl(domain), {
    redirect: 'manual',
    signal: AbortSignal.timeout(TOML_TIMEOUT_MS),
  }).catch(() => null);

  if (!response?.ok) {
    return '';
  }

  return (await readCapped(response, TOML_MAX_BYTES).catch(() => null)) ?? '';
};

/** `/api/domain`'s cached answer; the agent tools call this instead of fetching the route. */
export const checkDomain = async ({
  account,
  origin,
}: {
  account: string;
  origin: string;
}): Promise<DomainCheck> => {
  const cache = await caches.open('domain-check');

  // Canonical cache key per account so arbitrary query params cannot amplify upstream fetches.
  const key = new Request(`${origin}/api/domain?account=${encodeURIComponent(account)}`);
  const cached = await cache.match(key);

  if (cached) {
    return v.parse(domainCheck, await cached.json());
  }

  const client = serverClient(env.XRPL_NETWORK);

  const info = await client
    .request<{ account_data: { Domain?: string } }>('account_info', {
      account,
      ledger_index: 'validated',
    })
    .catch(() => null);

  const domain = domainFromHex(info?.account_data.Domain);
  const expectedNetwork = tomlNetwork(env.XRPL_NETWORK);

  // Our own toml is built here, not fetched: a Worker cannot fetch its own workers.dev host, and in dev https://xrp.eco
  // is not this server. It lists only the verifier, never a box (src/xrpl/domainToml.ts). Every `AUTH_ORIGINS` host is
  // this server: after a host change the verifier's `Domain` names the other one until the hourly sweep rewrites it.
  const own =
    domain === ECO_APP ||
    domain === new URL(origin).hostname ||
    (!!domain && siteHostsOf(env.AUTH_ORIGINS).includes(domain));

  const listed = !domain
    ? []
    : tomlAccounts(own ? listedToml() : await readToml(domain), expectedNetwork);

  const check: DomainCheck = domain
    ? { domain, status: domainStatus(account, listed) }
    : { status: 'none' };

  // A failed ledger read is not cached, so the next visitor tries again.
  if (info) {
    await cache.put(
      key,
      Response.json(check, { headers: { 'cache-control': `public, max-age=${CACHE_SECONDS}` } }),
    );
  }

  return check;
};
