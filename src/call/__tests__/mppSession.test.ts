import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { fakeLedger, testWallet } from '../../test/fakes.ts';
import { clearTables } from '../../test/sqliteDb.ts';
import {
  channelId as computeChannelId,
  channelKeyChallenge,
  deriveChannelKey,
  signChannelClaim,
} from '../../xrpl/paychan.ts';
import { RIPPLE_EPOCH } from '../../xrpl/rippleTime.ts';
import { decodeMppReceipt, encodeMppCredential } from '../mpp.ts';
import { closeMppChannel, type LedgerPayChannel, verifyMppSession } from '../mppSession.ts';
import { d1MppStore } from '../paymentStore.ts';

vi.mock('void/db', () => import('../../test/voidDb.ts'));

const funder = testWallet(5);
const shop = testWallet(6);
const SECRET = 'mpp-session-secret';
const REALM = 'xrp.eco';
const NOW_MS = 1_700_000_000_000;
const NOW_RIPPLE = Math.floor(NOW_MS / 1000) - RIPPLE_EPOCH;

const chanId = computeChannelId(funder.address, shop.address, 42);
const channelKey = deriveChannelKey(
  funder.signMessage(channelKeyChallenge(shop.address, 'session-1')),
);

const makeChannel = (overrides: Partial<LedgerPayChannel> = {}): LedgerPayChannel => ({
  Account: funder.address,
  Amount: '500000',
  Balance: '0',
  Destination: shop.address,
  PublicKey: channelKey.publicKey,
  SettleDelay: 7200,
  ...overrides,
});

beforeEach(() => {
  clearTables('payment_invoice', 'payment_channel_mark');
});

describe('MPP session intent (Payment Channel cumulative vouchers)', () => {
  it('verifies cumulative vouchers keylessly, advances D1 high-water mark, emits callbacks, and closes via separate collector', async () => {
    const store = d1MppStore(() => NOW_MS);
    const channel = makeChannel({ CancelAfter: NOW_RIPPLE + 86_400 });
    const accepted: Array<{ cumulative: bigint; remainingDrops: bigint }> = [];
    const disputes: Array<string> = [];

    const config = {
      channelLookup: async () => channel,
      incrementDrops: 50_000n,
      network: 'testnet' as const,
      now: () => NOW_MS,
      onDisputeDetected: ({ channelId: id }: { channelId: string }) => disputes.push(id),
      onVoucherAccepted: ({
        cumulative,
        remainingDrops,
      }: {
        cumulative: bigint;
        remainingDrops: bigint;
      }) => accepted.push({ cumulative, remainingDrops }),
      realm: REALM,
      recipient: shop.address,
      secret: SECRET,
      store,
    };

    const challengeOutcome = await verifyMppSession(null, config);
    expect(challengeOutcome.ok).toBe(false);
    if (challengeOutcome.ok) {
      return;
    }

    // 1st voucher: 50,000 drops
    const sig1 = signChannelClaim(channelKey.privateKey, chanId, 50_000n);
    const r1 = await verifyMppSession(
      encodeMppCredential({
        challenge: challengeOutcome.challenge,
        payload: { channelId: chanId, cumulative: '50000', signature: sig1, type: 'voucher' },
        source: funder.address,
      }),
      config,
    );
    expect(r1.ok).toBe(true);
    if (!r1.ok) {
      return;
    }
    const receipt1 = decodeMppReceipt(r1.receiptHeader);
    expect(receipt1).toMatchObject({
      channelId: chanId,
      cumulative: '50000',
      method: 'xrpl',
      reference: chanId,
      status: 'success',
    });
    expect(receipt1?.txHash).toBeUndefined();

    // Replaying 50,000 fails with REPLAY_DETECTED.
    const replay = await verifyMppSession(
      encodeMppCredential({
        challenge: challengeOutcome.challenge,
        payload: { channelId: chanId, cumulative: '50000', signature: sig1, type: 'voucher' },
      }),
      config,
    );
    expect(replay.ok).toBe(false);
    if (!replay.ok) {
      expect(replay.problem.code).toBe('REPLAY_DETECTED');
    }

    // 2nd voucher: 100,000 drops succeeds.
    const sig2 = signChannelClaim(channelKey.privateKey, chanId, 100_000n);
    const r2 = await verifyMppSession(
      encodeMppCredential({
        challenge: challengeOutcome.challenge,
        payload: { channelId: chanId, cumulative: '100000', signature: sig2, type: 'voucher' },
      }),
      config,
    );
    expect(r2.ok).toBe(true);
    expect(accepted).toEqual([
      { cumulative: 50_000n, remainingDrops: 450_000n },
      { cumulative: 100_000n, remainingDrops: 400_000n },
    ]);
    expect(disputes).toEqual([chanId, chanId]);

    // Separate collector closes the channel with tfClose and finalizes the mark.
    let submittedClose = 0;
    const { client } = fakeLedger({
      account_info: () => ({ account_data: { Sequence: 15 } }),
      fee: () => ({ drops: { open_ledger_fee: '12' } }),
      ledger: () => ({ ledger_index: 900 }),
      ledger_current: () => ({ ledger_current_index: 900 }),
      submit: () => {
        submittedClose += 1;

        return { engine_result: 'tesSUCCESS', engine_result_message: '' };
      },
      tx: () => ({ ledger_index: 901, meta: { TransactionResult: 'tesSUCCESS' }, validated: true }),
    });

    const closed = await closeMppChannel({
      channelId: chanId,
      client,
      network: 'testnet',
      publicKey: channelKey.publicKey,
      recipient: shop.address,
      sign: (tx) => shop.sign(tx),
      signature: sig2,
      store,
    });
    expect(closed).toMatchObject({ cumulative: 100_000n });
    expect(submittedClose).toBe(1);

    // Idempotent second close does nothing.
    expect(
      await closeMppChannel({
        channelId: chanId,
        client,
        network: 'testnet',
        publicKey: channelKey.publicKey,
        recipient: shop.address,
        sign: (tx) => shop.sign(tx),
        signature: sig2,
        store,
      }),
    ).toEqual({ alreadyFinalized: true });

    // Any voucher after close is rejected immediately as CHANNEL_EXPIRED.
    const sig3 = signChannelClaim(channelKey.privateKey, chanId, 150_000n);
    const afterClose = await verifyMppSession(
      encodeMppCredential({
        challenge: challengeOutcome.challenge,
        payload: { channelId: chanId, cumulative: '150000', signature: sig3, type: 'voucher' },
      }),
      config,
    );
    expect(afterClose.ok).toBe(false);
    if (!afterClose.ok) {
      expect(afterClose.problem.code).toBe('CHANNEL_EXPIRED');
    }
  });

  it('rejects all invalid channel conditions with specific MPP error codes', async () => {
    const store = d1MppStore(() => NOW_MS);
    const baseConfig = {
      incrementDrops: 50_000n,
      network: 'testnet' as const,
      now: () => NOW_MS,
      realm: REALM,
      recipient: shop.address,
      secret: SECRET,
      store,
    };

    const initial = await verifyMppSession(null, {
      ...baseConfig,
      channelLookup: async () => makeChannel(),
    });
    if (initial.ok) {
      return;
    }

    const validSig = signChannelClaim(channelKey.privateKey, chanId, 50_000n);
    const auth = encodeMppCredential({
      challenge: initial.challenge,
      payload: { channelId: chanId, cumulative: '50000', signature: validSig, type: 'voucher' },
    });

    const cases: Array<[string, LedgerPayChannel | null, string, string?]> = [
      ['missing channel', null, 'CHANNEL_NOT_FOUND'],
      [
        'wrong destination',
        makeChannel({ Destination: funder.address }),
        'DESTINATION_PERMISSION_DENIED',
      ],
      ['short settle delay', makeChannel({ SettleDelay: 60 }), 'CHANNEL_SETTLE_DELAY_TOO_SHORT'],
      ['expired channel', makeChannel({ Expiration: NOW_RIPPLE - 10 }), 'CHANNEL_EXPIRED'],
      ['closing within margin', makeChannel({ Expiration: NOW_RIPPLE + 60 }), 'CHANNEL_CLOSING'],
      ['exhausted channel', makeChannel({ Amount: '40000' }), 'CHANNEL_EXHAUSTED'],
      [
        'invalid signature',
        makeChannel(),
        'INVALID_SIGNATURE',
        encodeMppCredential({
          challenge: initial.challenge,
          payload: {
            channelId: chanId,
            cumulative: '50000',
            signature: '00'.repeat(64),
            type: 'voucher',
          },
        }),
      ],
    ];

    for (const [_label, channel, expectedCode, customAuth] of cases) {
      const outcome = await verifyMppSession(customAuth ?? auth, {
        ...baseConfig,
        channelLookup: async () => channel,
      });
      expect(outcome.ok).toBe(false);
      if (!outcome.ok) {
        expect(outcome.problem.code).toBe(expectedCode);
      }
    }
  });
});
