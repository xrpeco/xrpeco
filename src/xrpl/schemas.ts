import * as v from 'valibot';
import { isValidClassicAddress, xAddressToClassic } from 'xrp-dev/address';

// The checksum check catches a mistyped address a pattern would let through.
export const classicAddress = v.pipe(
  v.string(),
  v.trim(),
  v.check(isValidClassicAddress, 'Not an XRP Ledger address.'),
);

type ParsedAddress = {
  address: string;
  amount?: string;
  tag: number | null;
  testnet: boolean | null;
};

const MAX_DESTINATION_TAG = 0xff_ff_ff_ff;
const URI_PREFIX = /^(?:web\+xrpl|xrpl|ripple):(?:\/\/)?/i;
const XRP_AMOUNT = /^\d+(?:\.\d{1,6})?$/;

const parseTagParam = (raw: string | null): number | null | undefined => {
  if (raw === null || raw === '') {
    return null;
  }

  if (!/^\d+$/.test(raw)) {
    return undefined;
  }

  const value = Number(raw);

  return Number.isSafeInteger(value) && value <= MAX_DESTINATION_TAG ? value : undefined;
};

const parseBareAddress = (raw: string): ParsedAddress | null => {
  if (isValidClassicAddress(raw)) {
    return { address: raw, tag: null, testnet: null };
  }

  if (raw.startsWith('X') || raw.startsWith('T')) {
    try {
      const decoded = xAddressToClassic(raw);

      return {
        address: decoded.classicAddress,
        tag: decoded.tag === false ? null : decoded.tag,
        testnet: decoded.test,
      };
    } catch {
      return null;
    }
  }

  return null;
};

/**
 * Accepts a classic `r...` address, an XLS-5d X-Address (`X...` / `T...`), or an XRPL payment URI
 * (`xrpl:` / `web+xrpl:` / `ripple:`), decoding any embedded DestinationTag and optional XRP amount.
 */
export const parseXrplAddress = (raw: string): ParsedAddress | null => {
  const trimmed = raw.trim();

  if (!URI_PREFIX.test(trimmed)) {
    return parseBareAddress(trimmed);
  }

  const rest = trimmed.replace(URI_PREFIX, '');
  const queryIndex = rest.indexOf('?');
  const target = (queryIndex === -1 ? rest : rest.slice(0, queryIndex)).replace(/\/+$/, '');
  const base = parseBareAddress(target);

  if (!base) {
    return null;
  }

  if (queryIndex === -1) {
    return base;
  }

  const params = new URLSearchParams(rest.slice(queryIndex + 1));
  const queryTag = parseTagParam(params.get('dt') ?? params.get('destinationTag'));

  if (queryTag === undefined) {
    return null;
  }

  if (base.tag !== null && queryTag !== null && base.tag !== queryTag) {
    return null;
  }

  const amountParam = params.get('amount')?.trim();
  const amount = amountParam && XRP_AMOUNT.test(amountParam) ? amountParam : undefined;

  const result: ParsedAddress = {
    address: base.address,
    tag: base.tag ?? queryTag,
    testnet: base.testnet,
  };

  if (amount) {
    result.amount = amount;
  }

  return result;
};

/** A transaction hash, compared and stored in upper case so lower-case input matches the ledger's own. */
export const txHash = v.pipe(v.string(), v.regex(/^[0-9A-F]{64}$/i), v.toUpperCase());

export const hex = (min: number, max: number) =>
  v.pipe(v.string(), v.regex(/^[0-9A-Fa-f]*$/), v.minLength(min), v.maxLength(max));

/** An XRP amount as the ledger writes it: a whole number of drops in a string. */
export const dropsString = v.pipe(v.string(), v.regex(/^\d+$/));
