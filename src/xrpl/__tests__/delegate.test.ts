import { expect, test } from 'vite-plus/test';
import { decode, type TxJson } from 'xrp-dev/codec';
import {
  canPayFor,
  delegatedPaymentTx,
  delegateProblem,
  delegateSetTx,
  isLargePayment,
  PAYMENT_PERMISSION,
} from '../delegate.ts';
import { keypairFromEntropy, signTransaction } from '../keys.ts';

const owner = keypairFromEntropy(new Uint8Array(16).fill(7), 'ed25519');
const helper = keypairFromEntropy(new Uint8Array(16).fill(8), 'ed25519');
const base = { Fee: '12', Sequence: 1 };

test('the owner grants and revokes payments, and the helper pays from the owner with its own key', () => {
  const signed = (keypair: typeof owner, tx: TxJson) =>
    decode(signTransaction(keypair, { ...base, ...tx }).tx_blob);

  expect(
    signed(owner, delegateSetTx(owner.address, helper.address, [PAYMENT_PERMISSION])),
  ).toMatchObject({
    Account: owner.address,
    Authorize: helper.address,
    Permissions: [{ Permission: { PermissionValue: 'Payment' } }],
  });
  expect(signed(owner, delegateSetTx(owner.address, helper.address, []))).toMatchObject({
    Permissions: [],
  });
  expect(
    signed(
      helper,
      delegatedPaymentTx({
        account: owner.address,
        delegate: helper.address,
        destination: helper.address,
        drops: 1_000_000n,
      }),
    ),
  ).toMatchObject({
    Account: owner.address,
    Amount: '1000000',
    Delegate: helper.address,
    SigningPubKey: helper.publicKey,
  });
});

test('delegate address checks match the signer', () => {
  expect(delegateProblem({ address: helper.address, owner: owner.address })).toBeNull();
  expect(delegateProblem({ address: owner.address, owner: owner.address })).toBe('self');
  expect(delegateProblem({ address: 'rNotAnAddress', owner: owner.address })).toBe('invalid');
  expect(delegateProblem({ address: '', owner: owner.address })).toBe('invalid');
});

test('canPayFor needs the Payment permission for that delegate', () => {
  const list = [{ account: owner.address, delegate: helper.address, permissions: ['Payment'] }];

  expect(canPayFor(list, helper.address)).toBe(true);
  expect(canPayFor(list, owner.address)).toBe(false);
  expect(canPayFor([{ ...list[0]!, permissions: ['TrustSet'] }], helper.address)).toBe(false);
});

test('large payments are 100 XRP or more, or half of what the account can spend', () => {
  expect(isLargePayment(99_000_000n, 1_000_000_000n)).toBe(false);
  expect(isLargePayment(100_000_000n, 1_000_000_000n)).toBe(true);
  expect(isLargePayment(5_000_000n, 10_000_000n)).toBe(true);
  expect(isLargePayment(4_999_999n, 10_000_000n)).toBe(false);
});
