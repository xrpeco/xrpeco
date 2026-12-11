import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';
import { freshStorage } from '../../test/fakes.ts';
import { createWallet, withWallet } from '../wallet.ts';

vi.mock('xrp-dev/passkey', async (importOriginal) => ({
  ...(await importOriginal<typeof import('xrp-dev/passkey')>()),
  registerPasskey: () => Promise.resolve({ credentialId: new Uint8Array([7, 7, 7]) }),
}));

// The well-known genesis family seed: public, never funded on testnet by this test.
const GENESIS_SEED = 'snoPBrXtMeMyMHUVTgbuqAfg1SUTb';

const prfAnswer = {
  getClientExtensionResults: () => ({ prf: { results: { first: new Uint8Array(32).fill(1) } } }),
};

let persist: ReturnType<typeof vi.fn>;
let signalUnknownCredential: ReturnType<typeof vi.fn>;

beforeEach(() => {
  freshStorage();
  persist = vi.fn(() => Promise.resolve(true));
  signalUnknownCredential = vi.fn(() => Promise.resolve());
  vi.stubGlobal('location', { hostname: 'xrp.eco' });
  vi.stubGlobal('PublicKeyCredential', { signalUnknownCredential });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const stubNavigator = (get: () => Promise<typeof prfAnswer>) =>
  vi.stubGlobal('navigator', { credentials: { get }, storage: { persist } });

test('creating a wallet asks the browser to keep its storage', async () => {
  stubNavigator(() => Promise.resolve(prfAnswer));

  await createWallet({ kind: 'import', passphrase: '', text: GENESIS_SEED });

  expect(persist).toHaveBeenCalledTimes(1);
});

test('a passkey made for sealing is reported unknown when the second prompt fails', async () => {
  stubNavigator(() => Promise.reject(new DOMException('denied', 'NotAllowedError')));

  // The reader's language decides the words, so what is asserted is that the browser's own message is not shown.
  await expect(
    createWallet({ kind: 'import', passphrase: '', text: GENESIS_SEED }),
  ).rejects.not.toThrow('denied');

  expect(signalUnknownCredential).toHaveBeenCalledWith({ credentialId: 'BwcH', rpId: 'xrp.eco' });
  expect(localStorage.getItem('eco:wallet')).toBeNull();
});

test('a refused or deleted wallet passkey leaves the wallet in place and points to its backup', async () => {
  stubNavigator(() => Promise.resolve(prfAnswer));
  await createWallet({ kind: 'import', passphrase: '', text: GENESIS_SEED });
  stubNavigator(() =>
    Promise.reject(
      new DOMException('The operation either timed out or was not allowed.', 'NotAllowedError'),
    ),
  );

  // The passkey's name is the same in every language; the browser's own message must not be what the user reads.
  const refused = withWallet(() => 'signed');

  await expect(refused).rejects.toThrow('xrpeco wallet');
  await expect(refused).rejects.not.toThrow('timed out or was not allowed');

  expect(localStorage.getItem('eco:wallet')).not.toBeNull();
});
