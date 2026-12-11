import { createRpcClient, NETWORK_PRESETS, type NetworkKey, type RpcClient } from 'xrp-dev/client';
import { failoverClient, isTxNotFound } from './failover.ts';

// A Worker has no CORS, so Ripple's own JSON-RPC port serves as the second operator.
const BACKUP_RPC: Partial<Record<NetworkKey, string>> = {
  'xrpl:mainnet': 'https://s2.ripple.com:51234/',
  'xrpl:testnet': 'https://s.altnet.rippletest.net:51234/',
};

// The node that keeps the full history. The testnet preset and s.altnet keep only recent ledgers (how long is up to each node);
// Clio keeps all of them. Mainnet's s2.ripple.com is full-history already.
const HISTORY_RPC: Partial<Record<NetworkKey, string>> = {
  'xrpl:mainnet': 'https://s2.ripple.com:51234/',
  'xrpl:testnet': 'https://clio.altnet.rippletest.net:51234/',
};

// workerd does not implement fetch's `redirect: 'error'`. 'manual' returns a 3xx as is, and xrp-dev treats any
// non-ok answer as an http error, so redirects are still never followed.
const edgeFetch: typeof fetch = (input, init) =>
  fetch(input, init?.redirect === 'error' ? { ...init, redirect: 'manual' } : init);

// 6 s a node (xrp-dev's default is 10 s) so a hung primary still leaves time for the backup inside one request.
const nodesFor = (urls: ReadonlyArray<string | undefined>): Array<RpcClient> =>
  urls.flatMap((url) =>
    url === undefined ? [] : [createRpcClient({ fetch: edgeFetch, timeoutMs: 6000, url })],
  );

// A client is a stateless request function (`createRpcClient` closes over the url, fetch and timeout), and a Worker
// reuses its isolate: one per network instead of one per request.
const serverClients = new Map<NetworkKey, RpcClient>();

export const serverClient = (key: NetworkKey): RpcClient => {
  const existing = serverClients.get(key);

  if (existing !== undefined) {
    return existing;
  }

  const created = failoverClient(nodesFor([NETWORK_PRESETS[key].rpc, BACKUP_RPC[key]]));
  serverClients.set(key, created);

  return created;
};

// For reading transaction history. The preset's public node can be a Clio with a short window: it answers account_tx
// with only the recent transactions and no error, so a failover never fires and old escrows silently vanish. The
// full-history node goes first. The list is for a paginated read, which must stay on the node that answered its
// first page (see the indexer).
const historyClientLists = new Map<NetworkKey, ReadonlyArray<RpcClient>>();

export const historyClients = (key: NetworkKey): ReadonlyArray<RpcClient> => {
  const existing = historyClientLists.get(key);

  if (existing !== undefined) {
    return existing;
  }

  const created = nodesFor([
    ...new Set([HISTORY_RPC[key], NETWORK_PRESETS[key].rpc, BACKUP_RPC[key]]),
  ]);
  historyClientLists.set(key, created);

  return created;
};

const historyFailovers = new Map<NetworkKey, RpcClient>();

export const historyClient = (key: NetworkKey): RpcClient => {
  const existing = historyFailovers.get(key);

  if (existing !== undefined) {
    return existing;
  }

  const created = failoverClient(historyClients(key));
  historyFailovers.set(key, created);

  return created;
};

/**
 * Whether the full-history node itself says the transaction does not exist. A failover node with a short window also
 * answers txnNotFound for an old transaction, so only this node's answer is proof; an unreachable node is no proof.
 */
const txAbsentNodes = new Map<NetworkKey, ReadonlyArray<RpcClient>>();

export const txAbsent = async (key: NetworkKey, hash: string) => {
  let nodes = txAbsentNodes.get(key);

  if (nodes === undefined) {
    nodes = nodesFor([HISTORY_RPC[key] ?? NETWORK_PRESETS[key].rpc]);
    txAbsentNodes.set(key, nodes);
  }

  const [node] = nodes;

  try {
    await node?.request('tx', { transaction: hash });

    return false;
  } catch (error) {
    return isTxNotFound(error);
  }
};
