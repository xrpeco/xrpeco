import * as v from 'valibot';
import { defineHandler } from 'void';
import { env } from 'void/env';
import {
  chargeOnDelivery,
  HEADER_PAYMENT_SIGNATURE,
  type JsonRecord,
  requirePayment,
  type PaymentGate,
  type X402SettlementContext,
} from 'xrp-dev/x402';
import {
  createMppChallenge,
  formatWwwAuthenticate,
  HEADER_AUTHORIZATION,
  HEADER_PAYMENT_RECEIPT,
  HEADER_WWW_AUTHENTICATE,
  mppProblemResponse,
  verifyMppCharge,
} from '../../../src/call/mpp.ts';
import { d1InvoiceStore, d1MppStore } from '../../../src/call/paymentStore.ts';
import { relayNeedsPayment } from '../../../src/call/relay.ts';
import { isTurnRelayLimited } from '../../../src/call/turnUsage.ts';
import { readStoredTurnUsage } from '../../../src/call/turnUsageStore.ts';
import { ledgerFacilitator, X402_TESTNET } from '../../../src/call/x402.ts';
import { faucetAddress } from '../../../src/ops/health.ts';
import { serverClient } from '../../../src/xrpl/serverClient.ts';

declare module 'void' {
  interface CloudContextVariables {
    x402?: X402SettlementContext;
  }
}

// Public STUN servers cost $0 and handle ~80-85% of P2P calls directly.
const FREE_STUN_SERVERS: ReadonlyArray<RTCIceServer> = [
  { urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] },
];

// Video-chat TURN relay is the ONLY surface that supports optional x402 micro-support (0.05 test XRP).
// All other features (donations, safety reports, board, AI guide, audio-only calls, transparency feed) are 100% free.
const VIDEO_RELAY_DROPS = '50000';

// Cloudflare drops a relayed call shortly after its credential expires, so this must outlast a long call. The budget
// check runs only when a credential is handed out, against a reading refreshed hourly, so a credential can keep
// relaying for up to this long plus an hour after the budget is reached; src/call/turnUsage.ts sizes the headroom.
const TURN_TTL_SECONDS = 3 * 60 * 60;

// The gate holds the invoice store and facilitator, so it is rebuilt when the configured payee changes.
let videoRelayGate: { gate: PaymentGate; payTo: string } | null = null;

export const getQuery = v.object({
  mode: v.optional(v.picklist(['audio', 'video']), 'video'),
  paid: v.optional(v.picklist(['0', '1']), '0'),
  relay: v.optional(v.picklist(['0', '1']), '1'),
});

const turnResponseSchema = v.object({
  iceServers: v.union([
    v.array(
      v.object({
        credential: v.optional(v.string()),
        urls: v.union([v.string(), v.array(v.string())]),
        username: v.optional(v.string()),
      }),
    ),
    v.object({
      credential: v.optional(v.string()),
      urls: v.union([v.string(), v.array(v.string())]),
      username: v.optional(v.string()),
    }),
  ]),
});

const fetchCloudflareTurn = async (): Promise<ReadonlyArray<RTCIceServer> | null> => {
  const keyId = env.CF_REALTIME_TURN_KEY_ID;
  const token = env.CF_REALTIME_TURN_API_TOKEN;

  if (!keyId || !token) {
    return null;
  }

  try {
    const response = await fetch(
      `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(keyId)}/credentials/generate-ice-servers`,
      {
        body: JSON.stringify({ ttl: TURN_TTL_SECONDS }),
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
        },
        method: 'POST',
        signal: AbortSignal.timeout(5000),
      },
    );

    if (!response.ok) {
      return null;
    }

    const parsed = v.safeParse(turnResponseSchema, await response.json());

    if (!parsed.success) {
      return null;
    }

    const servers = Array.isArray(parsed.output.iceServers)
      ? parsed.output.iceServers
      : [parsed.output.iceServers];

    return servers;
  } catch {
    return null;
  }
};

// RTCIceServer is a DOM interface, not JSON; the paid answer must be a JSON object for chargeOnDelivery to settle it.
// A TURN server comes with both a username and a credential, a STUN server with neither.
const jsonServer = ({ credential, urls, username }: RTCIceServer): JsonRecord =>
  username !== undefined && credential !== undefined ? { credential, urls, username } : { urls };

export const GET = defineHandler.withValidator({ query: getQuery })(async (c, { query }) => {
  const wantsRelay = query.relay === '1';
  const relayConfigured = Boolean(env.CF_REALTIME_TURN_KEY_ID && env.CF_REALTIME_TURN_API_TOKEN);
  const payTo = env.XRPL_NETWORK === 'xrpl:testnet' ? env.X402_PAY_TO || faucetAddress() : null;

  // Read only when a relay is wanted; stored month-to-date egress decides whether TURN is handed out.
  const relayLimited =
    wantsRelay && relayConfigured && isTurnRelayLimited(await readStoredTurnUsage(), new Date());

  const relayAvailable = relayConfigured && !relayLimited;

  const buildPayload = async (
    tier: 'free-p2p' | 'cf-realtime-free-tier' | 'x402-video-relay',
    prefetchedTurn?: ReadonlyArray<RTCIceServer> | null,
  ) => {
    const turnServers =
      prefetchedTurn !== undefined
        ? prefetchedTurn
        : wantsRelay && relayAvailable
          ? await fetchCloudflareTurn()
          : null;

    const iceServers = (
      turnServers ? [...FREE_STUN_SERVERS, ...turnServers] : FREE_STUN_SERVERS
    ).map(jsonServer);

    return {
      iceServers,
      mode: query.mode,
      policy: 'Calls are free. A video relay request with paid=1 adds an optional x402 tip.',
      relayConfigured,
      relayEnabled: Boolean(turnServers),
      relayLimited,
      tier: turnServers ? tier : 'free-p2p',
      ttlSeconds: TURN_TTL_SECONDS,
      // No tip is offered for a relay that is not there.
      x402Available: Boolean(payTo) && relayAvailable,
    };
  };

  if (
    payTo &&
    relayNeedsPayment({
      mode: query.mode,
      paid: query.paid,
      payTo,
      relayConfigured: relayAvailable,
    })
  ) {
    const client = serverClient('xrpl:testnet');
    const realm = new URL(c.req.url).host || 'xrp.eco';
    const mppAuth = c.req.header(HEADER_AUTHORIZATION);
    const mppPayment = mppAuth !== undefined && /^Payment\s+/i.test(mppAuth);
    // An unpaid request only gets the 402 challenge, so it must not mint TURN credentials it would throw away.
    const carriesPayment = mppPayment || c.req.header(HEADER_PAYMENT_SIGNATURE) !== undefined;
    const wantsPaidTurn = carriesPayment && wantsRelay && relayAvailable;

    // Settle nothing for a relay we cannot hand out: a paid answer without TURN is a refund nobody would see.
    const paidTurn = wantsPaidTurn ? await fetchCloudflareTurn() : null;

    if (wantsPaidTurn && paidTurn === null) {
      return c.json({ error: 'relay_unavailable' }, 503, { 'cache-control': 'no-store' });
    }

    if (mppAuth && mppPayment) {
      const outcome = await verifyMppCharge(mppAuth, {
        amount: VIDEO_RELAY_DROPS,
        client,
        description: 'xrpeco P2P video call relay server support (0.05 XRP)',
        network: 'testnet',
        realm,
        recipient: payTo,
        secret: env.ECO_CHALLENGE_SECRET,
        store: d1MppStore(),
      });

      if (!outcome.ok) {
        return mppProblemResponse(outcome);
      }

      return c.json(await buildPayload('x402-video-relay', paidTurn), 200, {
        'cache-control': 'private, no-store',
        [HEADER_PAYMENT_RECEIPT]: outcome.receiptHeader,
      });
    }

    if (videoRelayGate?.payTo !== payTo) {
      videoRelayGate = {
        gate: requirePayment({
          description: 'xrpeco P2P video call relay server support (0.05 XRP)',
          facilitator: ledgerFacilitator(client, X402_TESTNET),
          invoiceStore: d1InvoiceStore(),
          network: X402_TESTNET,
          payToAddress: payTo,
          price: VIDEO_RELAY_DROPS,
        }),
        payTo,
      };
    }

    const { gate } = videoRelayGate;
    // A plain object, not a Response: chargeOnDelivery settles only then, and a Response would go out unsettled,
    // leaving the same signed payment reusable. The gate marks the answer uncacheable itself.
    const response = await chargeOnDelivery(c, gate, () =>
      buildPayload('x402-video-relay', paidTurn),
    );

    if (response.status === 402 && !response.headers.has(HEADER_WWW_AUTHENTICATE)) {
      const challenge = await createMppChallenge({
        description: 'xrpeco P2P video call relay server support (0.05 XRP)',
        intent: 'charge',
        realm,
        request: {
          amount: VIDEO_RELAY_DROPS,
          currency: 'XRP',
          methodDetails: { network: 'testnet' },
          recipient: payTo,
        },
        secret: env.ECO_CHALLENGE_SECRET,
      });
      const headers = new Headers(response.headers);
      headers.set(HEADER_WWW_AUTHENTICATE, formatWwwAuthenticate(challenge));

      return new Response(response.body, {
        headers,
        status: response.status,
        statusText: response.statusText,
      });
    }

    return response;
  }

  return c.json(await buildPayload('cf-realtime-free-tier'), 200, {
    'cache-control': 'no-store',
  });
});
