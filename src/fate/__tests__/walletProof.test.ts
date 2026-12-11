import { expect, test } from 'vite-plus/test';
import { createChallenge, loginMessage } from 'xrp-dev/auth';
import { fakeLedger, testWallet } from '../../test/fakes.ts';
import { ECO_APP } from '../../xrpl/app.ts';
import { utf8 } from '../../xrpl/hex.ts';
import { provesAccount } from '../walletProof.ts';

const secret = 'test-challenge-secret';
const origin = 'https://xrp.eco';
const owner = testWallet(1);
const stranger = testWallet(2);

const onceEach = () => {
  const seen = new Set<string>();

  return (nonce: string) => {
    if (seen.has(nonce)) {
      return false;
    }

    seen.add(nonce);

    return true;
  };
};

const signedBy = async (wallet: typeof owner, message = (challenge: string) => challenge) => {
  const challenge = await createChallenge(secret, { app: ECO_APP, origin });

  return {
    app: ECO_APP,
    challenge,
    consumeChallenge: onceEach(),
    origin,
    publicKey: wallet.publicKey,
    signature: wallet.signMessage(utf8(message(loginMessage({ app: ECO_APP, challenge, origin })))),
  };
};

const ledgerWithFlags = (Flags: number) =>
  fakeLedger({ account_info: () => ({ account_data: { Flags } }) }).client;

test('the account’s own key proves it', async () => {
  expect(
    await provesAccount(
      secret,
      { account: owner.address, ...(await signedBy(owner)) },
      ledgerWithFlags(0),
    ),
  ).toBe(true);
});

test('a valid signature by another wallet does not prove the account', async () => {
  expect(
    await provesAccount(
      secret,
      { account: owner.address, ...(await signedBy(stranger)) },
      ledgerWithFlags(0),
    ),
  ).toBe(false);
});

test('a signature over another message, or under another secret, proves nothing', async () => {
  const tampered = await signedBy(owner, (message) => `${message}!`);

  expect(
    await provesAccount(secret, { account: owner.address, ...tampered }, ledgerWithFlags(0)),
  ).toBe(false);
  expect(
    await provesAccount(
      'another-secret',
      { account: owner.address, ...(await signedBy(owner)) },
      ledgerWithFlags(0),
    ),
  ).toBe(false);
});

test('a challenge proves the account once', async () => {
  const proof = await signedBy(owner);

  expect(
    await provesAccount(secret, { account: owner.address, ...proof }, ledgerWithFlags(0)),
  ).toBe(true);
  expect(
    await provesAccount(secret, { account: owner.address, ...proof }, ledgerWithFlags(0)),
  ).toBe(false);
});

// A holder who disabled a leaked master key: that key's signature no longer speaks for the account.
test('a master key the account disabled proves nothing', async () => {
  expect(
    await provesAccount(
      secret,
      { account: owner.address, ...(await signedBy(owner)) },
      ledgerWithFlags(0x00_10_00_00),
    ),
  ).toBe(false);
});
