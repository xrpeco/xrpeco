import * as v from 'valibot';
import type { RpcClient } from 'xrp-dev/client';
import { type Decimal, parseDecimal } from './decimal.ts';

// What a donor pays with: XRP, or an issued token named by its currency code and issuer.
export type Asset = { currency: 'XRP' } | { currency: string; issuer: string };

export type HeldToken = { currency: string; issuer: string; balance: Decimal };

const Line = v.object({ account: v.string(), balance: v.string(), currency: v.string() });

const LinesAnswer = v.object({ lines: v.array(Line), marker: v.optional(v.unknown()) });

// Ledger currency codes are 3 characters, or 40 hex digits holding ASCII at bytes 0 onward (unverified for every case).
export const tokenName = (currency: string): string => {
  if (!/^[0-9A-F]{40}$/.test(currency)) {
    return currency;
  }

  const bytes = Uint8Array.from(currency.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));

  return new TextDecoder().decode(bytes).replaceAll('\0', '') || currency;
};

// Stable identity of an asset, for comparing and keying: two tokens with one currency code differ by issuer.
export const assetKey = (asset: Asset): string =>
  'issuer' in asset ? `${asset.currency}:${asset.issuer}` : 'XRP';

export const assetName = (asset: Asset): string =>
  'issuer' in asset ? tokenName(asset.currency) : 'XRP';

// Only positive balances are held; a negative line means the donor owes the issuer.
export const heldTokens = async (
  client: Pick<RpcClient, 'request'>,
  account: string,
): Promise<Array<HeldToken>> => {
  const tokens: Array<HeldToken> = [];
  let marker: unknown;

  do {
    const answer = v.parse(
      LinesAnswer,
      await client.request(
        'account_lines',
        marker === undefined ? { account } : { account, marker },
      ),
    );

    for (const line of answer.lines) {
      const balance = parseDecimal(line.balance);

      if (balance !== null && balance.digits > 0n) {
        tokens.push({ balance, currency: line.currency, issuer: line.account });
      }
    }

    marker = answer.marker;
  } while (marker);

  return tokens;
};
