import * as v from 'valibot';
import { env } from 'void/env';
import { kv } from 'void/kv';
import { bytesToHex, sha256 } from 'xrp-dev/crypto';
import type { JsonValue } from 'xrp-dev/x402';

const PINATA_JSON_URL = 'https://api.pinata.cloud/pinning/pinJSONToIPFS';
const PINATA_FILE_URL = 'https://api.pinata.cloud/pinning/pinFileToIPFS';
const KV_PREFIX = 'ipfs:sha256:';
const KV_FILE_PREFIX = 'ipfs:file:sha256:';
const KV_TTL_SECONDS = 30 * 24 * 60 * 60;

// Fresh pins share one daily allowance on the deploy's Pinata plan, and each signer gets a slice of it, so one wallet
// signing challenges in a loop cannot spend the day's allowance alone. ponytail: KV counters, not atomic, so a burst can
// overshoot by its concurrency.
export const PINS_PER_DAY = 100;
export const PINS_PER_ADDRESS_PER_DAY = 20;

const takePin = async (by: string | undefined) => {
  const today = new Date().toISOString().slice(0, 10);
  const caps: Array<[key: string, cap: number]> = [[`ipfs:pins:${today}`, PINS_PER_DAY]];

  if (by !== undefined) {
    caps.push([`ipfs:pins:${today}:${by}`, PINS_PER_ADDRESS_PER_DAY]);
  }

  const used = await Promise.all(caps.map(async ([key]) => Number(await kv.get(key)) || 0));

  if (caps.some(([, cap], index) => (used[index] ?? 0) >= cap)) {
    return false;
  }

  const expiration = Math.floor(Date.now() / 1000) + 2 * 24 * 60 * 60;

  await Promise.all(
    caps.map(([key], index) => kv.put(key, String((used[index] ?? 0) + 1), { expiration })),
  );

  return true;
};

const pinataResponse = v.object({
  IpfsHash: v.pipe(v.string(), v.minLength(10), v.maxLength(128)),
});

type IpfsPinResult = {
  cached: boolean;
  cid: string;
  gatewayUrl: string;
  uri: string;
};

const ipfsGatewayUrl = (cid: string): string => `${env.PINATA_GATEWAY.replace(/\/+$/, '')}/${cid}`;

// Lowercase: the KV keys of earlier pins are lowercase, and xrp-dev's `bytesToHex` answers uppercase.
const sha256Hex = (text: string): string =>
  bytesToHex(sha256(new TextEncoder().encode(text))).toLowerCase();

// Any failure (refused, timed out, network down, a reply that is not the expected JSON) is null, never a throw.
const pinata = async (
  jwt: string,
  url: string,
  body: BodyInit,
  headers: Record<string, string> = {},
) => {
  try {
    const response = await fetch(url, {
      body,
      headers: { authorization: `Bearer ${jwt}`, ...headers },
      method: 'POST',
      signal: AbortSignal.timeout(8000),
    });

    const parsed = response.ok ? v.safeParse(pinataResponse, await response.json()) : null;

    return parsed?.success ? parsed.output.IpfsHash : null;
  } catch {
    return null;
  }
};

const pinResult = (cid: string, cached: boolean): IpfsPinResult => ({
  cached,
  cid,
  gatewayUrl: ipfsGatewayUrl(cid),
  uri: `ipfs://${cid}`,
});

// Deduplicates by the SHA-256 of `bytes` in KV, so identical content never spends Pinata's free-tier quota twice.
const pinOnce = async (
  cacheKey: string,
  by: string | undefined,
  upload: () => Promise<string | null>,
): Promise<IpfsPinResult | null> => {
  try {
    const existingCid = await kv.get(cacheKey);

    if (existingCid) {
      return pinResult(existingCid, true);
    }
  } catch {
    // An unreadable cache is treated as a miss.
  }

  if (!(await takePin(by))) {
    return null;
  }

  const cid = await upload();

  if (!cid) {
    return null;
  }

  try {
    await kv.put(cacheKey, cid, { expiration: Math.floor(Date.now() / 1000) + KV_TTL_SECONDS });
  } catch {
    // A lost cache entry only costs a duplicate pin later.
  }

  return pinResult(cid, false);
};

/**
 * Pins canonical JSON to Pinata IPFS when `PINATA_JWT` is configured. Pinata serializes the object itself, so the stored
 * bytes are its JSON, not necessarily this string: use `pinTextToIpfs` when a hash of the exact bytes must match. `by`
 * names the signer whose daily slice a fresh pin spends. A cron passes `jwt` from its own bindings: `void/env` reads
 * secrets as unset there. Returns `null` when Pinata is unconfigured, a cap is reached or the pin failed.
 */
export const pinJsonToIpfs = async ({
  by,
  content,
  jwt = env.PINATA_JWT,
  name,
}: {
  by?: string;
  content: JsonValue;
  jwt?: string;
  name: string;
}): Promise<IpfsPinResult | null> => {
  if (!jwt) {
    return null;
  }

  const canonical = JSON.stringify(content);

  return pinOnce(`${KV_PREFIX}${sha256Hex(canonical)}`, by, () =>
    pinata(
      jwt,
      PINATA_JSON_URL,
      JSON.stringify({
        pinataContent: content,
        pinataMetadata: { name: name.slice(0, 80) },
        pinataOptions: { cidVersion: 1 },
      }),
      { 'content-type': 'application/json' },
    ),
  );
};

/**
 * Pins `text` as a file, byte for byte, so the SHA-256 of what IPFS serves is the SHA-256 of `text`. Same keys, caps
 * and `null` cases as `pinJsonToIpfs`.
 */
export const pinTextToIpfs = async ({
  by,
  jwt = env.PINATA_JWT,
  name,
  text,
}: {
  by?: string;
  jwt?: string;
  name: string;
  text: string;
}): Promise<IpfsPinResult | null> => {
  if (!jwt) {
    return null;
  }

  return pinOnce(`${KV_FILE_PREFIX}${sha256Hex(text)}`, by, () => {
    const form = new FormData();
    form.append(
      'file',
      new Blob([text], { type: 'application/json' }),
      `${name.slice(0, 80)}.json`,
    );
    form.append('pinataMetadata', JSON.stringify({ name: name.slice(0, 80) }));
    form.append('pinataOptions', JSON.stringify({ cidVersion: 1 }));

    return pinata(jwt, PINATA_FILE_URL, form);
  });
};
