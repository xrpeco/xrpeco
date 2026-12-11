import { expect, test } from 'vite-plus/test';
import { COSIGNERS, issuerCosigners, JUMIN_ROLE, reliefKeypair, reliefWallet } from '../keys.ts';

// A seed that is not the one the pinned addresses in scenario.ts were derived from.
const wrong = 'not the relief demo seed';

test.each(['issuer', 'national'])(
  'a seed that does not derive the pinned %s account is refused',
  (role) => {
    expect(() => reliefWallet(wrong, role)).toThrow(/does not derive the .* account/);
    expect(() => reliefKeypair(wrong, role)).toThrow(/does not derive the .* account/);
  },
);

test('roles with no pinned address are accepted with any seed, and derive the same account either way', () => {
  for (const role of [JUMIN_ROLE, ...Object.values(COSIGNERS)]) {
    const wallet = reliefWallet(wrong, role);
    const keypair = reliefKeypair(wrong, role);

    expect(keypair.address, role).toBe(wallet.address);
    wallet.destroy();
    keypair.privateKey.fill(0);
  }
});

// relief-accounts.ts --multisig takes its signers from here, so a wrong seed stops before any plan is printed.
test('the issuer’s SignerList members come only from the seed that derives the pinned issuer', () => {
  expect(() => issuerCosigners(wrong)).toThrow(/does not derive the issuer account/);
});
