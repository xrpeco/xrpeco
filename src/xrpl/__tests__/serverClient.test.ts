import { expect, test } from 'vite-plus/test';
import { historyClient, historyClients, serverClient } from '../serverClient.ts';

// A client is a stateless request function and a Worker reuses its isolate, so the same object must come back.
test('server and history clients are built once per network and reused', () => {
  expect(serverClient('xrpl:testnet')).toBe(serverClient('xrpl:testnet'));
  expect(serverClient('xrpl:mainnet')).not.toBe(serverClient('xrpl:testnet'));

  expect(historyClient('xrpl:testnet')).toBe(historyClient('xrpl:testnet'));
  expect(historyClients('xrpl:testnet')).toBe(historyClients('xrpl:testnet'));
  // The full-history node comes first; the preset and Ripple's own node follow.
  expect(historyClients('xrpl:testnet')).toHaveLength(3);
});
