import { expect, test } from 'vite-plus/test';
import { PAYMENT_OUTBOX_KEY } from '../../lib/outboxKeys.ts';
import { freshStorage } from '../../test/fakes.ts';
import { cachedTickets, markTicketSpent, rememberSpendable, saveTickets } from '../offline.ts';
import { backupFormats, forgetWallet } from '../wallet.ts';
import { readWallet, type StoredWallet } from '../walletStore.ts';

const base = {
  address: 'rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh',
  credentialId: 'cred-1',
  publicKey: 'ED'.padEnd(66, '0'),
  sealed: { ciphertext: 'AA', iv: 'BB', salt: 'CC' },
};

test('backupFormats offers only the formats that can carry the wallet key', () => {
  const edWallet: StoredWallet = {
    ...base,
    algorithm: 'ed25519',
    format: 'family-seed',
    kind: 'sealed',
  };

  const secpWallet: StoredWallet = {
    ...base,
    algorithm: 'secp256k1',
    format: 'secret-numbers',
    kind: 'sealed',
  };

  const mnemonicWallet: StoredWallet = {
    ...base,
    algorithm: 'secp256k1',
    format: 'mnemonic',
    kind: 'sealed',
  };

  expect(backupFormats(edWallet)).toEqual(['family-seed']);
  expect(backupFormats(secpWallet)).toEqual(['secret-numbers', 'family-seed']);
  expect(backupFormats(mnemonicWallet)).toEqual(['mnemonic']);
});

test('forgetting the wallet drops the cached Tickets and balance but keeps the spent list and the outbox', () => {
  const items = freshStorage();
  const outbox = '[{"queued":"kept"}]';

  saveTickets([5, 6]);
  markTicketSpent(base.address, 5);
  rememberSpendable(9_000_000n, 1);
  items.set(PAYMENT_OUTBOX_KEY, outbox);

  const spent = items.get('eco:tickets-spent');

  expect(spent).toContain('5');
  expect(cachedTickets()).toEqual([6]);

  forgetWallet();

  expect(items.has('eco:tickets')).toBe(false);
  expect(items.has('eco:spendable')).toBe(false);
  // Re-importing the same wallet must not offer a Ticket that is already spent again.
  expect(items.get('eco:tickets-spent')).toBe(spent);
  expect(items.get(PAYMENT_OUTBOX_KEY)).toBe(outbox);
});

test('a sealed record missing its secret is no wallet, not a legacy passkey wallet', () => {
  freshStorage().set(
    'eco:wallet',
    JSON.stringify({
      address: 'rPT1Sjq2YGrBMTttX4GZHjKu9dyfzbpAYe',
      credentialId: 'id',
      kind: 'sealed',
      publicKey: `02${'A'.repeat(64)}`,
    }),
  );

  expect(readWallet()).toBeNull();
});

test('a record saved before `kind` existed still reads as a passkey wallet', () => {
  freshStorage().set(
    'eco:wallet',
    JSON.stringify({
      address: 'rPT1Sjq2YGrBMTttX4GZHjKu9dyfzbpAYe',
      credentialId: 'id',
      publicKey: `02${'A'.repeat(64)}`,
    }),
  );

  expect(readWallet()?.kind).toBe('passkey');
});
