import type { TxJson } from 'xrp-dev/codec';
import { bytesToHex } from 'xrp-dev/crypto';
import { type Method, residenceLink } from '../identity/residence.ts';
import { credentialCreateTx } from '../xrpl/credential.ts';

/**
 * The identity authority and the municipality's resident register, mocked. In production both are outside xrpeco: the
 * phone talks to a licensed JPKI platform, the municipality issues ECO_JUMIN with its own key, and xrpeco only reads
 * the credential. Whatever the authority keeps (the person-to-wallet binding in `register_binding`) is its own record;
 * no product code reads it. What each evidence proves follows the real documents:
 *
 * - `mynumber`: the My Number card's 署名用電子証明書 (JPKI), read over NFC with its 6–16 character password. It carries
 *   the 基本4情報 (name, address, birth date, gender) and is revoked when the holder moves, so a certificate still in
 *   force means the holder has lived at that address at least since it was issued.
 * - `license`: a driver's licence IC chip, read with its PIN. It proves who the holder is, but the address on the chip
 *   is the one at issue (later moves are written on the back), so it says nothing about since when.
 * - `counter`: a 住民票の写し checked by staff at a municipal or shelter counter (`verifyJuminhyo`). It has no photo and
 *   no online check, so staff must see it with photo ID, and it shows the date the holder took up the address
 *   (住所を定めた日).
 *
 * The test documents are public on purpose: this runs on testnet, and anyone must be able to try the flow.
 */

/** A residence check holds for a year, as a 住民票 copy is taken as current only for a while. */
const RESIDENCE_TERM_MS = 365 * 86_400_000;

export const residenceCreateTx = ({
  checked,
  issuer,
  now,
  subject,
}: {
  checked: Pick<Checked, 'method' | 'municipality' | 'since'>;
  issuer: string;
  now: Date;
  subject: string;
}): TxJson =>
  credentialCreateTx({
    expiresAt: new Date(now.getTime() + RESIDENCE_TERM_MS),
    issuer,
    kind: 'JUMIN',
    link: residenceLink(checked),
    subject,
  });

type TestDocument = {
  /** 住所: the municipality code on the document. */
  municipality: string;
  /** Kana name and birth date: what makes two documents the same person. */
  person: { birth: string; name: string };
  secret: string;
} & (
  | { kind: 'license' }
  | { certIssued: string; kind: 'mynumber'; revoked: boolean; serial: string }
);

const SATO = { birth: '1948-03-02', name: 'サトウ ハナ' };
const TANAKA = { birth: '1991-07-14', name: 'タナカ ケンジ' };
const NGUYEN = { birth: '1996-11-30', name: 'グエン ティ ラン' };
const SUZUKI = { birth: '1985-01-21', name: 'スズキ ミホ' };

export const TEST_DOCUMENTS = {
  'LICENSE-13108-0002': { kind: 'license', municipality: '13108', person: TANAKA, secret: '1234' },
  'LICENSE-13123-0004': { kind: 'license', municipality: '13123', person: SUZUKI, secret: '1234' },
  'MYNUMBER-13106-0003': {
    certIssued: '2024-06-10',
    kind: 'mynumber',
    municipality: '13106',
    person: NGUYEN,
    revoked: false,
    secret: 'eco2026',
    serial: 'JPKI-0003',
  },
  'MYNUMBER-13107-0001': {
    certIssued: '2021-09-01',
    kind: 'mynumber',
    municipality: '13107',
    person: SATO,
    revoked: false,
    secret: 'eco2026',
    serial: 'JPKI-0001',
  },
  'MYNUMBER-13108-0002': {
    certIssued: '2023-04-01',
    kind: 'mynumber',
    municipality: '13108',
    person: TANAKA,
    revoked: false,
    secret: 'eco2026',
    serial: 'JPKI-0002',
  },
  // Moved to Osaka: the certificate for the old Tokyo address was revoked when the move was registered.
  'MYNUMBER-13123-0005': {
    certIssued: '2019-02-15',
    kind: 'mynumber',
    municipality: '13123',
    person: SUZUKI,
    revoked: true,
    secret: 'eco2026',
    serial: 'JPKI-0005',
  },
} satisfies Record<string, TestDocument>;

export type Refusal = 'juminhyo_old' | 'revoked' | 'unknown_document' | 'wrong_secret';

export type Checked = {
  /** A keyed hash of the certificate serial, for the revocation sweep; null where there is no certificate. */
  evidence: string | null;
  method: Method;
  municipality: string;
  person: string;
  /** YYYYMMDD from which the document shows the holder at this address; null when it cannot say. */
  since: string | null;
};

/** A 住民票の写し is taken as current for three months after it was issued, as most offices ask. */
const JUMINHYO_FRESH_DAYS = 90;

const encoder = new TextEncoder();

const mac = async (secret: string, scope: string, value: string) => {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(`xrp.eco/identity/${scope}\n${secret}`),
    { hash: 'SHA-256', name: 'HMAC' },
    false,
    ['sign'],
  );

  return bytesToHex(new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(value))));
};

const compact = (value: string) => value.normalize('NFKC').replaceAll(/\s+/g, '').toUpperCase();

/**
 * The person behind any of their documents, stable across documents and wallets and unreadable without the secret: an
 * HMAC of kana name and birth date, the parts of the 基本4情報 every document carries. It stops one person from
 * holding residence on two wallets; it is never written to the ledger. Two people with the same name and birth date
 * would collide, and the second would move the first's credential; a real register keys on its own resident number.
 */
const personKey = (secret: string, { birth, name }: { birth: string; name: string }) =>
  mac(secret, 'person', `${compact(name)}\n${birth}`);

export const evidenceKey = (secret: string, serial: string) => mac(secret, 'evidence', serial);

const ymd = (iso: string) => iso.replaceAll('-', '');

export const verifyDocument = async (
  secret: string,
  { document, pin }: { document: string; pin: string },
): Promise<Checked | { refused: Refusal }> => {
  const key = document.trim().toUpperCase();
  const found: TestDocument | undefined = Object.entries(TEST_DOCUMENTS).find(
    ([id]) => id === key,
  )?.[1];

  if (!found) {
    return { refused: 'unknown_document' };
  }

  if (found.secret !== pin.trim()) {
    return { refused: 'wrong_secret' };
  }

  if (found.kind === 'mynumber' && found.revoked) {
    return { refused: 'revoked' };
  }

  const person = await personKey(secret, found.person);

  return found.kind === 'mynumber'
    ? {
        evidence: await evidenceKey(secret, found.serial),
        method: 'mynumber',
        municipality: found.municipality,
        person,
        since: ymd(found.certIssued),
      }
    : { evidence: null, method: 'license', municipality: found.municipality, person, since: null };
};

/** What counter staff type in from the 住民票の写し they were shown, after checking it against photo ID. */
type Juminhyo = {
  birth: string;
  issuedOn: string;
  municipality: string;
  name: string;
  since: string;
};

const DAY_MS = 86_400_000;

export const verifyJuminhyo = async (
  secret: string,
  juminhyo: Juminhyo,
  now: Date,
): Promise<Checked | { refused: 'juminhyo_old' }> => {
  const age = now.getTime() - Date.parse(juminhyo.issuedOn);
  // `Number.isFinite` keeps an unparseable date (NaN, which skips every comparison) out of the fresh branch.
  const isFresh = Number.isFinite(age) && age >= 0 && age <= JUMINHYO_FRESH_DAYS * DAY_MS;

  if (!isFresh || juminhyo.since > juminhyo.issuedOn) {
    return { refused: 'juminhyo_old' };
  }

  return {
    evidence: null,
    method: 'counter',
    municipality: juminhyo.municipality,
    person: await personKey(secret, juminhyo),
    since: ymd(juminhyo.since),
  };
};

/**
 * Whether a certificate is still in force: what a JPKI platform's revocation check (CRL/OCSP) answers. The authority's
 * keys are worked out once, so a sweep over many holders costs one key per document, not one per holder and document.
 */
export const certificateRevoked = async (secret: string) => {
  const known = new Map(
    await Promise.all(
      Object.values(TEST_DOCUMENTS)
        .filter((found) => found.kind === 'mynumber')
        .map(async (found) => [await evidenceKey(secret, found.serial), found.revoked] as const),
    ),
  );

  // A certificate the authority does not know is treated as revoked: the credential it backed can no longer be vouched for.
  return (evidence: string) => known.get(evidence) ?? true;
};
