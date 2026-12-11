import { fbs } from 'fbtee';
import * as v from 'valibot';
import { isValidClassicAddress } from 'xrp-dev/address';
import type { TxJson } from 'xrp-dev/codec';
import '../lib/localeSetup.ts';
import { messageMemo } from '../xrpl/ledger.ts';

// Public on the ledger, read by the recipient, so in English. It says where the payment was made, not that xrpeco
// carried the money: a direct gift never passes through xrpeco.
const DIRECT_GIVE_MEMO = 'Sent with the xrpeco app';

// A main-ledger account to give to directly, as its owner publishes it, with what account_info said on `checkedLedger`.
const xrpDestination = v.pipe(
  v.object({
    address: v.pipe(v.string(), v.check(isValidClassicAddress)),
    checkedLedger: v.pipe(v.number(), v.integer(), v.minValue(1)),
    requireTag: v.boolean(),
    tag: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(0xff_ff_ff_ff))),
  }),
  v.check(({ requireTag, tag }) => !requireTag || tag !== undefined, 'The tag is required.'),
);

export const curatedEntry = v.object({
  category: v.picklist(['donation', 'merchant', 'payment-service']),
  checkedAt: v.pipe(v.string(), v.isoDate()),
  country: v.pipe(v.string(), v.regex(/^[A-Z]{2}$|^GLOBAL$/)),
  description: v.pipe(v.string(), v.nonEmpty(), v.maxLength(160)),
  name: v.pipe(v.string(), v.nonEmpty()),
  source: v.pipe(v.string(), v.url(), v.startsWith('https://')),
  via: v.optional(v.pipe(v.string(), v.nonEmpty())),
  xrp: v.optional(xrpDestination),
});

export type CuratedEntry = v.InferOutput<typeof curatedEntry>;

export type XrpDestination = v.InferOutput<typeof xrpDestination>;

// Each source page itself names XRP as accepted. Entries are not re-checked automatically; `checkedAt` says
// when a person last read the source. Japan first, then global.
export const CURATED: ReadonlyArray<CuratedEntry> = [
  {
    category: 'payment-service',
    checkedAt: '2026-11-21',
    country: 'JP',
    get description() {
      return fbs(
        'Exchange that lists XRP; holdings can be charged to Rakuten Cash and spent in shops through Rakuten Pay.',
        'Curated directory description: Rakuten Wallet',
      );
    },
    name: '楽天ウォレット (Rakuten Wallet)',
    source: 'https://www.rakuten-wallet.co.jp/assets/news/2026/040701/pr260407.pdf',
    get via() {
      return fbs(
        'Shops receive yen via Rakuten Cash / Rakuten Pay, not XRP',
        'Curated directory note: Rakuten Wallet settlement method',
      );
    },
  },
  {
    category: 'donation',
    checkedAt: '2026-11-28',
    country: 'JP',
    get description() {
      return fbs(
        'XRP Ledger and Xahau developer from Japan; tequ.dev lists this account as its own (xrp-ledger.toml).',
        'Curated directory description: tequ',
      );
    },
    name: 'tequ',
    source: 'https://bithomp.com/account/rQQQrUdN1cLdNmxH4dHfKgmX5P4kf3ZrM',
    xrp: {
      address: 'rQQQrUdN1cLdNmxH4dHfKgmX5P4kf3ZrM',
      checkedLedger: 108_628_635,
      requireTag: false,
    },
  },
  {
    category: 'donation',
    checkedAt: '2026-11-21',
    country: 'GB',
    get description() {
      return fbs(
        'Funds malaria nets; its crypto donation page lists XRP among accepted coins.',
        'Curated directory description: Against Malaria Foundation',
      );
    },
    name: 'Against Malaria Foundation',
    source: 'https://www.againstmalaria.com/Donate_Crypto.aspx',
  },
  {
    category: 'donation',
    checkedAt: '2026-11-28',
    country: 'US',
    get description() {
      return fbs(
        'Nonprofit library behind the Wayback Machine. The address is an exchange account: only its tag routes a gift to the Archive.',
        'Curated directory description: Internet Archive',
      );
    },
    name: 'Internet Archive',
    source: 'https://archive.org/donate/cryptocurrency',
    xrp: {
      address: 'rw2ciyaNshpHe7bCHo4bRWq6pqqynnWKQg',
      checkedLedger: 108_628_635,
      requireTag: true,
      tag: 2_062_577_769,
    },
  },
  {
    category: 'donation',
    checkedAt: '2026-11-21',
    country: 'US',
    get description() {
      return fbs(
        'Lupus research charity; its crypto donation form lists XRP.',
        'Curated directory description: Lupus Research Alliance',
      );
    },
    name: 'Lupus Research Alliance',
    source: 'https://www.lupusresearch.org/make-a-donation-with-crypto-currency/',
    get via() {
      return fbs(
        'Donation form on the page; the processor is not named',
        'Curated directory note: Lupus Research Alliance processor',
      );
    },
  },
  {
    category: 'donation',
    checkedAt: '2026-11-21',
    country: 'NL',
    get description() {
      return fbs(
        'Xaman wallet gratuities go to an XRP account and are split yearly among three named charities.',
        'Curated directory description: Xaman gratuities',
      );
    },
    name: 'Xaman gratuities',
    source: 'https://help.xaman.app/app/learning-more-about-xaman/feeling-generous',
    get via() {
      return fbs(
        'Pooled by XRPL Labs, then donated once a year',
        'Curated directory note: Xaman gratuities payout cadence',
      );
    },
  },
  {
    category: 'donation',
    checkedAt: '2026-11-28',
    country: 'NL',
    get description() {
      return fbs(
        'Co-founder of XRPL Labs, the maker of the Xaman wallet; his own XRP account.',
        'Curated directory description: Wietse Wind',
      );
    },
    name: 'Wietse Wind',
    source: 'https://bithomp.com/account/rwietsevLFg8XSmG3bEZzFein1g8RBqWDZ',
    xrp: {
      address: 'rwietsevLFg8XSmG3bEZzFein1g8RBqWDZ',
      checkedLedger: 108_628_635,
      requireTag: false,
    },
  },
  {
    category: 'merchant',
    checkedAt: '2026-11-21',
    country: 'GLOBAL',
    get description() {
      return fbs(
        'Hotel and travel booking site that takes XRP at checkout.',
        'Curated directory description: Travala.com',
      );
    },
    name: 'Travala.com',
    source: 'https://www.travala.com/payment/crypto',
  },
  {
    category: 'payment-service',
    checkedAt: '2026-11-21',
    country: 'GLOBAL',
    get description() {
      return fbs(
        'Crypto payment processor for merchants and nonprofits; XRP is a supported asset.',
        'Curated directory description: BitPay',
      );
    },
    name: 'BitPay',
    source: 'https://www.bitpay.com/legal/crypto-assets-supported',
  },
  {
    category: 'payment-service',
    checkedAt: '2026-11-21',
    country: 'GLOBAL',
    get description() {
      return fbs(
        'Crypto donation platform for nonprofits; documents XRP as a donatable asset.',
        'Curated directory description: The Giving Block',
      );
    },
    name: 'The Giving Block',
    source: 'https://thegivingblock.com/resources/cryptocurrency/xrp',
  },
  {
    category: 'payment-service',
    checkedAt: '2026-11-21',
    country: 'GLOBAL',
    get description() {
      return fbs(
        'Crypto payment gateway; XRP is on its supported coins list.',
        'Curated directory description: NOWPayments',
      );
    },
    name: 'NOWPayments',
    source: 'https://nowpayments.io/supported-coins',
  },
  {
    category: 'payment-service',
    checkedAt: '2026-11-21',
    country: 'GLOBAL',
    get description() {
      return fbs(
        'Crypto payment gateway; XRP is on its supported currencies list.',
        'Curated directory description: CoinGate',
      );
    },
    name: 'CoinGate',
    source: 'https://coingate.com/supported-currencies',
  },
];

export const DIRECT_GIVE = CURATED.filter(
  (entry): entry is CuratedEntry & { xrp: XrpDestination } => entry.xrp !== undefined,
);

type Payable = Pick<XrpDestination, 'address' | 'requireTag' | 'tag'>;

// Refuses rather than builds anything that would reach the account without the tag its owner asks for.
const tagOf = ({ requireTag, tag }: Payable) => {
  if (requireTag && tag === undefined) {
    throw new Error('The tag is required.');
  }

  return tag;
};

/** The XRPL payment URI (`xrpl:<address>?dt=<tag>`) any wallet can open or scan. */
export const paymentUri = (xrp: Payable) => {
  const tag = tagOf(xrp);

  return tag === undefined ? `xrpl:${xrp.address}` : `xrpl:${xrp.address}?dt=${tag}`;
};

// https://docs.xaman.dev/simple-link-qr/payment-request-link: `network=XRPL` keeps Xaman on the main ledger. The link
// has no value for a test network, so a caller on one must not show it.
export const xamanLink = (xrp: Payable) => {
  const tag = tagOf(xrp);
  const params = new URLSearchParams({ network: 'XRPL' });

  if (tag !== undefined) {
    params.set('dt', String(tag));
  }

  return `https://xaman.app/detect/request:${xrp.address}?${params}`;
};

export const directPayment = ({
  account,
  drops,
  xrp,
}: {
  account: string;
  drops: bigint;
  xrp: XrpDestination;
}): TxJson => {
  const tag = tagOf(xrp);

  const tx: TxJson = {
    Account: account,
    Amount: String(drops),
    Destination: xrp.address,
    Memos: [messageMemo(DIRECT_GIVE_MEMO)],
    TransactionType: 'Payment',
  };

  if (tag !== undefined) {
    tx.DestinationTag = tag;
  }

  return tx;
};

/**
 * Why a payment to `address` must not go out from this app: a listed account lives on the main ledger, so nothing is
 * sent to it from the test network, and one that asks for a tag gets exactly that tag or nothing.
 */
export const listedRefusal = (
  address: string,
  tag: number | null,
  mainnet: boolean,
): 'needs_tag' | 'testnet' | null => {
  const listed = DIRECT_GIVE.find(({ xrp }) => xrp.address === address)?.xrp;

  if (!listed) {
    return null;
  }

  if (!mainnet) {
    return 'testnet';
  }

  return listed.tag !== undefined && tag !== listed.tag ? 'needs_tag' : null;
};
