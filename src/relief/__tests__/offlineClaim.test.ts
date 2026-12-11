import * as v from 'valibot';
import { afterEach, expect, test, vi } from 'vite-plus/test';
import type { RpcClient } from 'xrp-dev/client';
import { decode } from 'xrp-dev/codec';
import { partialFake, testWallet } from '../../test/fakes.ts';
import { newCondition } from '../../xrpl/condition.ts';
import { CREDENTIALS } from '../../xrpl/credential.ts';
import { RLUSD_CURRENCY, RLUSD_TESTNET_ISSUER } from '../../xrpl/escrow.ts';
import { readMemo, XRPECO_SOURCE_TAG } from '../../xrpl/meaning.ts';
import { checkOfflinePayment, ticketCancelTx } from '../../xrpl/offline.ts';
import { buildOfflineClaim, isClaimExpired, prepareOfflineClaim } from '../offlineClaim.ts';

const proxy = testWallet(3);
const relayer = testWallet(4);

// A matching pair: the condition is PREIMAGE-SHA-256 of 32 bytes of 0x07, so the ledger would accept this code.
const grant = {
  condition: 'A02580204BB06F8E4E3A7715D201D573D0AA423762E55DABD61A2C02278FA56CC6D294E0810120',
  owner: testWallet(5).address,
  sequence: 42,
};

const fulfillment = `A0228020${'07'.repeat(32)}`;
const credentialId = 'D'.repeat(64);

const claim = (ticket = 9) =>
  buildOfflineClaim({ credentialId, fulfillment, grant, proxy: proxy.address, ticket });

const check = (blob: string, usedTickets: Array<string> = []) =>
  checkOfflinePayment(blob, { known: [], me: relayer.address, usedTickets });

test('a signed offline claim passes the relay check for anyone, on its Ticket', () => {
  const blob = proxy.sign(claim()).tx_blob;

  expect(check(blob)).toMatchObject({
    from: proxy.address,
    kind: 'claim',
    offerSequence: 42,
    ok: true,
    owner: grant.owner,
    ticket: 9,
  });
});

test('the claim names the escrow, the ECO_DAIRI credential and the offline release', () => {
  const tx = decode(proxy.sign(claim()).tx_blob);

  expect(tx).toMatchObject({
    CredentialIDs: [credentialId],
    Fee: '525',
    Fulfillment: fulfillment,
    OfferSequence: 42,
    Owner: grant.owner,
    Sequence: 0,
    SourceTag: XRPECO_SOURCE_TAG,
    TicketSequence: 9,
  });
  expect(
    readMemo(tx, 'release', v.object({ credential: v.string(), offline: v.boolean() })),
  ).toEqual({ credential: 'ECO_DAIRI', offline: true });
});

test('a relayer cannot alter the claim: any change breaks the signature', () => {
  const blob = proxy.sign(claim()).tx_blob;
  const at = blob.indexOf(fulfillment) + 20;
  const tampered = `${blob.slice(0, at)}E${blob.slice(at + 1)}`;

  expect(check(tampered)).toEqual({ ok: false, reason: 'bad_signature' });
});

test('a claim whose Ticket was voided or already relayed is refused', () => {
  const blob = proxy.sign(claim()).tx_blob;

  expect(check(blob, [`${proxy.address}:9`])).toEqual({ ok: false, reason: 'duplicate' });
});

test('an EscrowFinish without a Ticket or without a credential is refused', () => {
  const { TicketSequence: _ticket, ...noTicket } = claim();
  const { CredentialIDs: _credentials, ...noCredential } = claim();

  expect(check(proxy.sign({ ...noTicket, Sequence: 5 }).tx_blob)).toEqual({
    ok: false,
    reason: 'no_ticket',
  });
  expect(check(proxy.sign(noCredential).tx_blob)).toEqual({ ok: false, reason: 'not_payment' });
});

test('other transaction types stay refused offline', () => {
  const blob = proxy.sign({ ...ticketCancelTx(proxy.address, 9), Fee: '12' }).tx_blob;

  expect(check(blob)).toEqual({ ok: false, reason: 'not_payment' });
});

test('a grant without a claim condition cannot be built', () => {
  expect(() =>
    buildOfflineClaim({
      credentialId,
      fulfillment,
      grant: { ...grant, condition: null },
      proxy: proxy.address,
      ticket: 9,
    }),
  ).toThrow(/no claim condition/);
});

// 35 base fees: 15 drops each normally, 28 when the proxy expects a busy ledger, still under the relay's 1000-drop cap.
test.each([
  { congested: false, fee: '525' },
  { congested: true, fee: '980' },
])(
  'an offline claim signed with congested $congested pays $fee drops and still passes the relay check',
  ({ congested, fee }) => {
    const blob = proxy.sign(
      buildOfflineClaim({
        congested,
        credentialId,
        fulfillment,
        grant,
        proxy: proxy.address,
        ticket: 9,
      }),
    ).tx_blob;

    expect(decode(blob)).toMatchObject({ Fee: fee });
    expect(check(blob)).toMatchObject({ kind: 'claim', ok: true });
  },
);

// The household's ledger: one escrow, a DepositPreauth naming `town` for ECO_DAIRI, and the proxy's credentials.
const household = testWallet(6).address;
const town = testWallet(8).address;

const ledgerWith = ({
  cancelAfter,
  condition,
  credentials,
}: {
  cancelAfter?: number;
  condition: string;
  credentials: Array<{ accepted: boolean; expiration?: number; issuer: string }>;
}) => {
  const objects = {
    deposit_preauth: [
      {
        AuthorizeCredentials: [{ Credential: { CredentialType: CREDENTIALS.DAIRI, Issuer: town } }],
      },
    ],
    escrow: [
      {
        Account: grant.owner,
        Amount: { currency: RLUSD_CURRENCY, issuer: RLUSD_TESTNET_ISSUER, value: '22.45' },
        CancelAfter: cancelAfter,
        Condition: condition,
        Destination: household,
        PreviousTxnID: 'A'.repeat(64),
        Sequence: 77,
      },
    ],
  };

  type Params = { credential?: { credential_type: string; issuer: string }; type?: string };

  // SAFETY: prepareOfflineClaim only calls account_objects and ledger_entry (credential).
  const client = partialFake<
    { request: (method: string, params: Params) => Promise<object> },
    RpcClient
  >({
    request: async (method, params) => {
      if (method === 'account_objects') {
        return {
          account_objects:
            params.type === 'escrow' || params.type === 'deposit_preauth'
              ? objects[params.type]
              : [],
        };
      }

      const found = credentials.find(({ issuer }) => issuer === params.credential?.issuer);

      if (!found || params.credential?.credential_type !== CREDENTIALS.DAIRI) {
        throw new Error('entryNotFound');
      }

      const node = {
        CredentialType: CREDENTIALS.DAIRI,
        Expiration: found.expiration,
        Flags: found.accepted ? 0x1_00_00 : 0,
        Issuer: found.issuer,
        Subject: proxy.address,
      };

      return {
        index: String(credentials.indexOf(found)).padStart(64, '0'),
        node,
      };
    },
  });

  return client;
};

test('a prepared claim names the escrow the code opens and the credential the household accepts', async () => {
  const { condition, fulfillment: code } = newCondition();
  const other = testWallet(9).address;

  const client = ledgerWith({
    condition,
    credentials: [
      { accepted: true, issuer: other },
      { accepted: true, issuer: town },
    ],
  });

  const found = await prepareOfflineClaim(client, {
    fulfillment: code,
    household,
    proxy: proxy.address,
  });

  expect(found).toMatchObject({
    claim: {
      condition,
      credentialId: '1'.padStart(64, '0'),
      owner: grant.owner,
      sequence: 77,
    },
    ok: true,
  });
});

test('a claim is not prepared without an accepted credential, a matching escrow or a well-formed code', async () => {
  const { condition, fulfillment: code } = newCondition();

  const client = ledgerWith({
    condition,
    credentials: [{ accepted: false, issuer: town }],
  });

  const prepare = (fulfillment: string) =>
    prepareOfflineClaim(client, { fulfillment, household, proxy: proxy.address });

  expect(await prepare(code)).toEqual({ ok: false, problem: 'no_credential' });
  expect(await prepare(newCondition().fulfillment)).toEqual({ ok: false, problem: 'no_escrow' });
  expect(await prepare('not a code')).toEqual({ ok: false, problem: 'bad_code' });
});

afterEach(() => {
  vi.useRealTimers();
});

// The ledger refuses an EscrowFinish once its close time is past CancelAfter, and a claim signed offline reaches the
// ledger only after someone relays it: an escrow with under 30 seconds left would be refused by then.
test('a claim is not prepared for an escrow with under 30 seconds before its CancelAfter', async () => {
  // 2026-12-10T06:00:00Z is Ripple time 850197600.
  vi.useFakeTimers({ now: new Date('2026-12-10T06:00:00Z'), toFake: ['Date'] });

  const { condition, fulfillment: code } = newCondition();
  const credentials = [{ accepted: true, issuer: town }];

  const prepare = (cancelAfter: number) =>
    prepareOfflineClaim(ledgerWith({ cancelAfter, condition, credentials }), {
      fulfillment: code,
      household,
      proxy: proxy.address,
    });

  expect(await prepare(850_197_600)).toEqual({ ok: false, problem: 'expired' });
  expect(await prepare(850_197_630)).toEqual({ ok: false, problem: 'expired' });
  expect(await prepare(850_197_631)).toMatchObject({ ok: true });
});

// A claim is kept for days; the escrow may be cancelled before the proxy finally signs it with no signal.
test('a prepared claim remembers when its escrow can be cancelled, and is refused for signing after that', async () => {
  vi.useFakeTimers({ now: new Date('2026-12-10T06:00:00Z'), toFake: ['Date'] });

  const { condition, fulfillment: code } = newCondition();

  const found = await prepareOfflineClaim(
    ledgerWith({
      cancelAfter: 850_197_631,
      condition,
      credentials: [{ accepted: true, issuer: town }],
    }),
    { fulfillment: code, household, proxy: proxy.address },
  );

  if (!found.ok) {
    throw new Error('the claim should have been prepared');
  }

  const claim = { ...found.claim, amount: '22.45 RLUSD' };
  // Ripple time 850197631 is 2026-12-10T06:00:31Z.
  const cancelAfter = Date.parse('2026-12-10T06:00:31Z');

  expect(claim.cancelAfter).toBe(cancelAfter);
  expect(isClaimExpired(claim, Date.now())).toBe(false);

  vi.setSystemTime(new Date('2026-12-10T06:00:01Z'));
  expect(isClaimExpired(claim, Date.now())).toBe(true);
});

test('a claim without a CancelAfter never expires', () => {
  const claim = {
    amount: '1',
    condition: 'C',
    credentialId: 'D',
    fulfillment: 'F',
    household,
    owner: grant.owner,
    proxy: proxy.address,
    sequence: 1,
  };

  expect(isClaimExpired(claim, Date.now())).toBe(false);
});

test('a claim is refused when the proxy ECO_DAIRI credential expires within 30s or before offline signing', async () => {
  // 2026-12-10T06:00:00Z is Ripple time 850197600.
  vi.useFakeTimers({ now: new Date('2026-12-10T06:00:00Z'), toFake: ['Date'] });

  const { condition, fulfillment: code } = newCondition();

  const tooSoon = await prepareOfflineClaim(
    ledgerWith({
      cancelAfter: 850_284_000,
      condition,
      credentials: [{ accepted: true, expiration: 850_197_630, issuer: town }],
    }),
    { fulfillment: code, household, proxy: proxy.address },
  );

  expect(tooSoon).toEqual({ ok: false, problem: 'credential_expiring' });

  const validNow = await prepareOfflineClaim(
    ledgerWith({
      cancelAfter: 850_284_000,
      condition,
      credentials: [{ accepted: true, expiration: 850_197_700, issuer: town }],
    }),
    { fulfillment: code, household, proxy: proxy.address },
  );

  if (!validNow.ok) {
    throw new Error('the claim should have been prepared');
  }

  const claim = { ...validNow.claim, amount: '22.45 RLUSD' };

  expect(claim.credentialExpiresAt).toBe(Date.parse('2026-12-10T06:01:40Z'));
  expect(isClaimExpired(claim, Date.now())).toBe(false);

  // Even though the escrow CancelAfter is 24h away, signing must stop once ECO_DAIRI is within 30s of expiry.
  vi.setSystemTime(new Date('2026-12-10T06:01:10Z'));
  expect(isClaimExpired(claim, Date.now())).toBe(true);
});
