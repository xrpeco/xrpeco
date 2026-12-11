import * as v from 'valibot';
import { autofill, type RpcClient, submitAndWait } from 'xrp-dev/client';
import type { TxJson } from 'xrp-dev/codec';
import {
  challengeInvoiceId,
  decodeMppChargeRequest,
  encodeMppCredential,
  HEADER_AUTHORIZATION,
  HEADER_WWW_AUTHENTICATE,
  type MppChallenge,
  type MppChargePayload,
  type MppCurrency,
  type MppNetwork,
  parseMppCurrency,
  parseWwwAuthenticate,
  type XrplMppErrorCode,
} from './mpp.ts';

const LSF_DEPOSIT_AUTH = 0x01_00_00_00;

export class MppClientError extends Error {
  readonly code: XrplMppErrorCode;

  constructor(code: XrplMppErrorCode, message: string) {
    super(message);
    this.code = code;
    this.name = 'MppClientError';
  }
}

export type MppProgressEvent =
  | { amount: string; currency: string; recipient: string; type: 'challenge' }
  | { type: 'preflight' }
  | { type: 'signing' }
  | { mode: 'pull' | 'push'; type: 'signed' }
  | { type: 'submitting' }
  | { hash: string; type: 'confirmed' };

const accountInfoSchema = v.object({
  account_data: v.object({
    Flags: v.optional(v.number()),
  }),
});

const accountLinesSchema = v.object({
  lines: v.array(
    v.object({
      account: v.string(),
      currency: v.string(),
      freeze: v.optional(v.boolean()),
      freeze_peer: v.optional(v.boolean()),
    }),
  ),
});

/**
 * Checks recipient DepositAuth and (for issued currencies) recipient trustline before signing so misconfigurations fail
 * with a clear error instead of wasting a signed transaction or fee.
 */
export const preflightMppCharge = async (
  client: RpcClient,
  { currency, recipient }: { currency: MppCurrency; recipient: string },
): Promise<void> => {
  const info = await client.request('account_info', {
    account: recipient,
    ledger_index: 'validated',
  });
  const parsedInfo = v.safeParse(accountInfoSchema, info);

  if (
    parsedInfo.success &&
    ((parsedInfo.output.account_data.Flags ?? 0) & LSF_DEPOSIT_AUTH) !== 0
  ) {
    throw new MppClientError(
      'DESTINATION_PERMISSION_DENIED',
      `Recipient ${recipient} has DepositAuth enabled.`,
    );
  }

  if (currency !== 'XRP' && 'issuer' in currency && recipient !== currency.issuer) {
    const lines = await client.request('account_lines', {
      account: recipient,
      ledger_index: 'validated',
      peer: currency.issuer,
    });
    const parsedLines = v.safeParse(accountLinesSchema, lines);
    const matching = parsedLines.success
      ? parsedLines.output.lines.find(
          (line) => line.currency === currency.currency && line.account === currency.issuer,
        )
      : undefined;

    if (!matching || matching.freeze || matching.freeze_peer) {
      throw new MppClientError(
        'PAYMENT_PATH_FAILED',
        `Recipient ${recipient} has no active trustline for ${currency.currency} (${currency.issuer}).`,
      );
    }
  }
};

/**
 * Wraps `fetch` so `402` challenge responses copy their body bytes into fresh Responses on `clone()`, preventing
 * `Response.clone: Body has already been consumed` during async preflight/signing windows.
 */
export const challengeSafeFetch =
  (base: typeof fetch = fetch): typeof fetch =>
  async (input, init) => {
    const response = await base(input, init);

    if (response.status !== 402) {
      return response;
    }

    const bytes = await response.arrayBuffer();
    const makeCopy = () =>
      new Response(bytes.slice(0), {
        headers: new Headers(response.headers),
        status: response.status,
        statusText: response.statusText,
      });

    const buffered = makeCopy();
    Object.defineProperty(buffered, 'clone', {
      configurable: true,
      value: () => makeCopy(),
    });

    return buffered;
  };

export type PayMppChargeOptions = {
  account: string;
  client: RpcClient;
  mode?: 'pull' | 'push';
  /** Pin the expected XRPL network so a hostile challenge can never redirect a testnet seed to mainnet. */
  network?: MppNetwork;
  onProgress?: (event: MppProgressEvent) => void;
  preflight?: boolean;
  sign: (
    tx: TxJson,
  ) => Promise<{ hash: string; tx_blob: string }> | { hash: string; tx_blob: string };
};

const amountForCurrency = (amount: string, currency: MppCurrency): TxJson['Amount'] => {
  if (currency === 'XRP') {
    return amount;
  }

  if ('issuer' in currency) {
    return {
      currency: currency.currency,
      issuer: currency.issuer,
      value: amount,
    };
  }

  return {
    mpt_issuance_id: currency.mpt_issuance_id,
    value: amount,
  };
};

/** Builds an MPP `Authorization: Payment ...` header for a `charge` Challenge (Pull or Push mode). */
export const payMppCharge = async (
  challenge: MppChallenge,
  options: PayMppChargeOptions,
): Promise<string> => {
  const decoded = decodeMppChargeRequest(challenge.request);

  if (!decoded) {
    throw new Error('Challenge request payload is unreadable.');
  }

  if (options.network && decoded.methodDetails.network !== options.network) {
    throw new MppClientError(
      'NETWORK_MISMATCH',
      `Challenge is for ${decoded.methodDetails.network}, but client is pinned to ${options.network}.`,
    );
  }

  const currency = parseMppCurrency(decoded.currency);

  if (!currency) {
    throw new Error(`Unsupported currency in Challenge: ${decoded.currency}`);
  }

  options.onProgress?.({
    amount: decoded.amount,
    currency: decoded.currency,
    recipient: decoded.recipient,
    type: 'challenge',
  });

  if (options.preflight !== false) {
    options.onProgress?.({ type: 'preflight' });
    await preflightMppCharge(options.client, { currency, recipient: decoded.recipient });
  }

  const unsigned: TxJson = {
    Account: options.account,
    Amount: amountForCurrency(decoded.amount, currency),
    Destination: decoded.recipient,
    InvoiceID: challengeInvoiceId(challenge.id),
    TransactionType: 'Payment',
  };

  if (decoded.methodDetails.destinationTag !== undefined) {
    unsigned.DestinationTag = decoded.methodDetails.destinationTag;
  }

  if (decoded.methodDetails.sourceTag !== undefined) {
    unsigned.SourceTag = decoded.methodDetails.sourceTag;
  }

  options.onProgress?.({ type: 'signing' });
  const filled = await autofill(options.client, unsigned);
  const signed = await options.sign(filled);
  const mode = options.mode ?? 'pull';
  options.onProgress?.({ mode, type: 'signed' });

  let payload: MppChargePayload;

  if (mode === 'push') {
    options.onProgress?.({ type: 'submitting' });
    const settled = await submitAndWait(options.client, signed.tx_blob);

    if (settled.transaction_result !== 'tesSUCCESS') {
      throw new MppClientError(
        'SUBMISSION_FAILED',
        `Push payment failed on ledger with ${settled.transaction_result}.`,
      );
    }

    options.onProgress?.({ hash: settled.hash, type: 'confirmed' });
    payload = { hash: settled.hash, type: 'hash' };
  } else {
    payload = { blob: signed.tx_blob, type: 'transaction' };
  }

  return encodeMppCredential({
    challenge,
    payload,
    source: options.account,
  });
};

/** Performs a fetch that automatically fulfills an XRPL MPP `402` charge Challenge and retries once. */
export const mppFetch = async (
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  options: PayMppChargeOptions & { fetch?: typeof fetch },
): Promise<Response> => {
  const safeFetch = challengeSafeFetch(options.fetch ?? fetch);
  const first = await safeFetch(input, init);

  if (first.status !== 402) {
    return first;
  }

  const challenge = parseWwwAuthenticate(first.headers.get(HEADER_WWW_AUTHENTICATE));

  if (!challenge || challenge.intent !== 'charge') {
    return first;
  }

  const headerName = challenge.header ?? HEADER_AUTHORIZATION;
  const credentialHeader = await payMppCharge(challenge, options);
  const retryHeaders = new Headers(init?.headers);
  retryHeaders.set(headerName, credentialHeader);

  return safeFetch(input, { ...init, headers: retryHeaders });
};
