import * as v from 'valibot';
import { hexUtf8, utf8FromHex } from './hex.ts';

// Two-way domain check: the ledger names the domain and the domain's toml names the account back.
export const domainCheck = v.variant('status', [
  v.object({ status: v.literal('none') }),
  v.object({ domain: v.string(), status: v.picklist(['verified', 'unverified']) }),
]);

export type DomainCheck = v.InferOutput<typeof domainCheck>;

// A bare host name: no scheme, path, port or credentials, so the fetch can only reach `https://<host>/...`.
const HOST = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** AccountRoot.Domain is hex of ASCII; anything that is not a plain host name counts as unset. */
export const domainFromHex = (hex: string | undefined): string | null => {
  if (!hex) {
    return null;
  }

  const text = (utf8FromHex(hex) ?? '').trim().toLowerCase();

  return HOST.test(text) ? text : null;
};

export const isHost = (text: string) => HOST.test(text);

export const tomlUrl = (domain: string) => `https://${domain}/.well-known/xrp-ledger.toml`;

// A comment starts at a # that follows whitespace; a # inside a value stays. Scanning for the # keeps this linear,
// where /\s+#.*$/ backtracks quadratically on a long whitespace run in an attacker-controlled toml.
const stripComment = (raw: string) => {
  for (let hash = raw.indexOf('#'); hash !== -1; hash = raw.indexOf('#', hash + 1)) {
    if (hash > 0 && /\s/.test(raw.charAt(hash - 1))) {
      return raw.slice(0, hash).trim();
    }
  }

  return raw.trim();
};

/** The `address` of every `[[ACCOUNTS]]` table in an xrp-ledger.toml (XLS-26), filtered by network when given. */
export const tomlAccounts = (toml: string, expectedNetwork?: 'main' | 'testnet'): Array<string> => {
  const addresses: Array<string> = [];
  let inAccounts = false;
  let currentAddress: string | null = null;
  let currentNetwork: string | null = null;

  const flush = () => {
    if (!currentAddress) {
      return;
    }

    // No `network` means "the production XRP Ledger and possibly other network chains" (xrp-ledger.toml reference):
    // the same key controls the address on every network, so it counts on any.
    const entryNet = currentNetwork?.toLowerCase() ?? null;

    const matches =
      !expectedNetwork ||
      entryNet === null ||
      (expectedNetwork === 'main'
        ? entryNet === 'main' || entryNet === 'mainnet'
        : entryNet === 'testnet' || entryNet === 'test');

    if (matches) {
      addresses.push(currentAddress);
    }

    currentAddress = null;
    currentNetwork = null;
  };

  for (const raw of toml.split(/\r?\n/)) {
    const line = stripComment(raw);

    if (line.startsWith('[')) {
      flush();
      inAccounts = /^\[\[\s*ACCOUNTS\s*\]\]$/.test(line);
      continue;
    }

    if (!inAccounts) {
      continue;
    }

    const addr = /^address\s*=\s*["']([^"']+)["']$/.exec(line);

    if (addr?.[1]) {
      currentAddress = addr[1];
      continue;
    }

    const net = /^network\s*=\s*["']([^"']+)["']$/.exec(line);

    if (net?.[1]) {
      currentNetwork = net[1];
    }
  }

  flush();

  return addresses;
};

export const accountSetDomainTx = (account: string, domain: string) => {
  const clean = domain.trim().toLowerCase();

  if (!isHost(clean)) {
    throw new Error('Domain must be a valid host name.');
  }

  return {
    Account: account,
    Domain: hexUtf8(clean),
    TransactionType: 'AccountSet',
  };
};

/** `listed` is the `[[ACCOUNTS]]` of the domain's toml. */
export const domainStatus = (account: string, listed: ReadonlyArray<string>) =>
  listed.includes(account) ? ('verified' as const) : ('unverified' as const);
