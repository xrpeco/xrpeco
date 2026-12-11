import type { Credential } from '../xrpl/credential.ts';

/**
 * What xrpeco reads of a residence credential. The app keeps nothing about the person: it trusts the credential on the
 * ledger and the authority that issued it (src/demo/authority.ts stands in for the municipality and the JPKI platform).
 */

export const RESIDENCE_METHODS = ['counter', 'license', 'mynumber'] as const;

export type Method = (typeof RESIDENCE_METHODS)[number];

/** What the wallet's signature names (xrp-dev's login `name`), so a proof for one cannot be spent on the other. */
export const VERIFY_ACTION = 'verify residence';
export const FORGET_ACTION = 'forget residence';

export const MUNICIPALITY_NAMES: ReadonlyMap<string, string> = new Map([
  ['13101', '千代田区'],
  ['13106', '台東区'],
  ['13107', '墨田区'],
  ['13108', '江東区'],
  ['13123', '江戸川区'],
  ['27127', '大阪市北区'],
]);

export type Residence = { method: Method; municipality: string; since: string | null };

/**
 * ECO_JUMIN's URI: "this account's holder lives in <municipality>, shown by <method>, at that address since <since>".
 * It carries no fact about the person, so the ledger shows only an address, a ward, the kind of document and a date.
 */
export const residenceLink = ({ method, municipality, since }: Residence) =>
  `xrp.eco/jumin/v2/${municipality}/${method}/${since ?? '-'}`;

const LINK = new RegExp(
  String.raw`^xrp\.eco/jumin/v2/(\d{5})/(${RESIDENCE_METHODS.join('|')})/(\d{8}|-)$`,
);

/** What a residence credential says, when it is in force. */
export const residenceOf = (
  credential: Pick<Credential, 'accepted' | 'expired' | 'link'>,
): Residence | null => {
  const match = credential.link?.match(LINK);

  if (!match || !credential.accepted || credential.expired) {
    return null;
  }

  const [, municipality, method, since] = match;

  // SAFETY: the pattern admits only the three methods.
  return {
    method: method as Method,
    municipality: municipality!,
    since: since === '-' ? null : since!,
  };
};
