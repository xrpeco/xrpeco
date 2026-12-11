import { useShared } from '@void/react';
import {
  createRpcClient,
  createWsClient,
  NETWORK_PRESETS,
  type NetworkKey,
  type NetworkPreset,
  type RpcClient,
} from 'xrp-dev/client';
import type { SharedData } from '../lib/shared.ts';
import { failoverClient } from './failover.ts';

export const useNetwork = (): NetworkPreset => NETWORK_PRESETS[useShared<SharedData>().network];

// The preset's testnet RPC keeps only recent ledgers, so account_tx and tx lookups come back empty for
// anything older and the donation box looks empty. Clio has full history; over WebSocket CORS does not apply.
const FULL_HISTORY_WS: Partial<Record<NetworkKey, string>> = {
  'xrpl:testnet': 'wss://clio.altnet.rippletest.net:51233',
};

// Public nodes go down or rate-limit, so each network gets a second operator. WebSocket because Ripple's JSON-RPC
// ports refuse the browser's CORS preflight.
const BACKUP_NODE: Partial<Record<NetworkKey, string>> = {
  'xrpl:mainnet': 'wss://s2.ripple.com',
};

// In place of the preset's node. The testnet preset's `testnet.xrpl-labs.com` answered 502 on JSON-RPC and failed on
// WebSocket; a failing JSON-RPC answer carries no CORS header, so every box page that cross-checks its keys logged a
// CORS error. Ripple's own testnet rippled sits beside the Clio above.
const PRIMARY_NODE: Partial<Record<NetworkKey, string>> = {
  'xrpl:testnet': 'wss://s.altnet.rippletest.net:51233',
};

/** Every node the browser may connect to, in failover order; the CSP's `connect-src` lists the same URLs. */
export const nodeUrls = (preset: NetworkPreset): Array<string> =>
  [
    FULL_HISTORY_WS[preset.key],
    PRIMARY_NODE[preset.key] ?? preset.rpc,
    BACKUP_NODE[preset.key],
  ].filter((url): url is string => url !== undefined);

const nodes = new Map<string, Array<RpcClient>>();
const clients = new Map<string, RpcClient>();

const nodesFor = (preset: NetworkPreset): Array<RpcClient> => {
  let list = nodes.get(preset.key);

  if (!list) {
    list = nodeUrls(preset).map((url) =>
      url.startsWith('wss:') ? createWsClient({ url }) : createRpcClient({ url }),
    );
    nodes.set(preset.key, list);
  }

  return list;
};

const clientFor = (preset: NetworkPreset): RpcClient => {
  let client = clients.get(preset.key);

  if (!client) {
    client = failoverClient(nodesFor(preset));
    clients.set(preset.key, client);
  }

  return client;
};

export const useClient = () => clientFor(useNetwork());

/** For code that loads this module on demand and so cannot call the hook (`src/lib/useOutboxFlush.ts`). */
export const clientOf = (network: NetworkKey) => clientFor(NETWORK_PRESETS[network]);

/** Each node on its own, for reads that must agree across operators rather than fail over. */
export const useNodeClients = () => nodesFor(useNetwork());

export const isMainnet = (preset: NetworkPreset) => preset.key === 'xrpl:mainnet';

export const explorerTx = (preset: NetworkPreset, hash: string) =>
  `${preset.explorer}/transactions/${hash}`;

export const explorerAccount = (preset: NetworkPreset, address: string) =>
  `${preset.explorer}/accounts/${address}`;

export const explorerNft = (preset: NetworkPreset, tokenId: string) =>
  `${preset.explorer}/nft/${tokenId}`;

export const DROPS_PER_XRP = 1_000_000n;

/** An address cut to its first 6 and last 4 characters, for a list where the full one would crowd the row. */
export const shortAddress = (address: string) => `${address.slice(0, 6)}…${address.slice(-4)}`;

export const formatXrp = (drops: bigint) => {
  const whole = drops / DROPS_PER_XRP;
  const fraction = (drops % DROPS_PER_XRP).toString().padStart(6, '0').replace(/0+$/, '');

  return fraction ? `${whole}.${fraction}` : `${whole}`;
};

export const parseXrp = (text: string): bigint | null => {
  const match = /^(\d{1,11})(?:\.(\d{1,6}))?$/.exec(text.trim());

  if (!match) {
    return null;
  }

  const drops = BigInt(match[1]) * DROPS_PER_XRP + BigInt((match[2] ?? '').padEnd(6, '0'));

  return drops > 0n ? drops : null;
};
