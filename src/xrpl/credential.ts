import * as v from 'valibot';
import type { RpcClient } from 'xrp-dev/client';
import type { TxJson } from 'xrp-dev/codec';
import { isEntryMissing, readObjects } from './account.ts';
import { hexUtf8, utf8FromHex } from './hex.ts';
import { rippleTime } from './rippleTime.ts';

// XLS-70: lsfAccepted on a Credential ledger object; URI and CredentialType caps are the same specification's.
export const LSF_ACCEPTED = 0x00_01_00_00;
const CREDENTIAL_URI_MAX_BYTES = 256;
const CREDENTIAL_TYPE_MAX_BYTES = 64;

export const CREDENTIALS = {
  // Issued by a municipality to a volunteer or relative who may claim aid on someone's behalf.
  DAIRI: hexUtf8('ECO_DAIRI'),
  // Issued by a municipality's resident register: the holder lives there (src/identity/residence.ts).
  JUMIN: hexUtf8('ECO_JUMIN'),
  // xrpeco's verifier states that a 備え box's pledges were released (src/campaign/release.ts). Read accepted or not.
  KAIHO: hexUtf8('ECO_KAIHO'),
  // A donation box's own record that its thousand cranes are folded (src/campaign/kigan.ts); issued to itself.
  KIGAN: hexUtf8('ECO_KIGAN'),
  RISAI: hexUtf8('ECO_RISAI'),
  // xrpeco's verifier thanks a box once its spending report checks out on the ledger (src/campaign/senbazuru.ts).
  SENBAZURU: hexUtf8('ECO_SENBAZURU'),
  SHOP: hexUtf8('ECO_SHOP'),
  // Issued by a box to someone it chose as a voucher recipient. Not a disaster certificate: a box cannot vouch for that.
  UKETORI: hexUtf8('ECO_UKETORI'),
} as const;

export type CredentialKind = keyof typeof CREDENTIALS;

const RISAI_EVENT_PREFIX = hexUtf8('ECO_RISAI_');

/**
 * The eligibility credential of one disaster, ECO_RISAI_<event>: while one exists, the ledger refuses a second
 * CredentialCreate of the same type for the same subject from the same issuer (tecDUPLICATE). The holder or issuer may
 * delete it, so one grant per resident is the app's resident-ID check, not this.
 */
export const risaiType = (event: string) => {
  const type = hexUtf8(`ECO_RISAI_${event}`);

  if (type.length / 2 > CREDENTIAL_TYPE_MAX_BYTES) {
    throw new Error(`The credential type for ${event} is over 64 bytes.`);
  }

  return type;
};

/** The event of an ECO_RISAI_<event> credential type (hex), null for any other type. */
export const risaiEventOf = (hex: string): string | null => {
  const type = hex.toUpperCase();

  return type.startsWith(RISAI_EVENT_PREFIX)
    ? utf8FromHex(type.slice(RISAI_EVENT_PREFIX.length))
    : null;
};

/** The kind of a credential type; a per-event ECO_RISAI_<event> is RISAI like the plain ECO_RISAI issued before it. */
export const credentialKind = (hex: string): CredentialKind | null => {
  const type = hex.toUpperCase();
  // SAFETY: Object.keys of CREDENTIALS yields exactly its keys, which are CredentialKind.
  const kinds = Object.keys(CREDENTIALS) as Array<CredentialKind>;

  return (
    kinds.find((kind) => CREDENTIALS[kind] === type) ??
    (type.startsWith(RISAI_EVENT_PREFIX) ? 'RISAI' : null)
  );
};

// rippled AccountSet flag asfDepositAuth (9), not an xrpeco constant.
const ASF_DEPOSIT_AUTH = 9;

/** Turns on Deposit Authorization: only the account itself or senders it preauthorized can pay it or finish its escrows. */
export const requireDepositAuthTx = (account: string): TxJson => ({
  Account: account,
  SetFlag: ASF_DEPOSIT_AUTH,
  TransactionType: 'AccountSet',
});

/** Preauthorizes whoever holds an accepted credential of this kind from this issuer (XLS-70 + DepositAuth). */
export const preauthorizeCredentialTx = ({
  account,
  issuer,
  kind,
}: {
  account: string;
  issuer: string;
  kind: CredentialKind;
}): TxJson => ({
  Account: account,
  AuthorizeCredentials: [{ Credential: { CredentialType: CREDENTIALS[kind], Issuer: issuer } }],
  TransactionType: 'DepositPreauth',
});

/** The VC document a CredentialCreate URI should name: the issuer's signed meaning of the type (routes/did). */
export const credentialDocumentUri = (origin: string, issuer: string, type: string) =>
  `${origin}/did/${issuer}/credentials/${encodeURIComponent(type)}`;

// XLS-70: the URI (max 256 UTF-8 bytes) is "the URL where users can look up an associated Verifiable Credential
// document"; issuers this deployment runs point it at credentialDocumentUri.
export const credentialCreateTx = ({
  expiresAt,
  issuer,
  kind,
  link,
  subject,
  type = CREDENTIALS[kind],
}: {
  /** When the credential ends (the ledger refuses a deposit preauthorization once it has); never, if absent. */
  expiresAt?: Date;
  issuer: string;
  kind: CredentialKind;
  link: string;
  subject: string;
  /** The CredentialType when it is not the kind's own, such as risaiType(event). */
  type?: string;
}): TxJson => {
  const uri = hexUtf8(link);

  if (uri.length / 2 > CREDENTIAL_URI_MAX_BYTES) {
    throw new Error('The credential URI is over 256 bytes.');
  }

  const tx: TxJson = {
    Account: issuer,
    CredentialType: type,
    Subject: subject,
    TransactionType: 'CredentialCreate',
    URI: uri,
  };

  if (expiresAt) {
    tx.Expiration = rippleTime(expiresAt);
  }

  return tx;
};

export const credentialAcceptTx = ({
  issuer,
  subject,
  type,
}: {
  issuer: string;
  subject: string;
  type: string;
}): TxJson => ({
  Account: subject,
  CredentialType: type,
  Issuer: issuer,
  TransactionType: 'CredentialAccept',
});

export const credentialDeleteTx = ({
  issuer,
  sender,
  subject,
  type,
}: {
  issuer: string;
  sender: string;
  subject: string;
  type: string;
}): TxJson => ({
  Account: sender,
  CredentialType: type,
  Issuer: issuer,
  Subject: subject,
  TransactionType: 'CredentialDelete',
});

export const credentialEntry = v.object({
  CredentialType: v.string(),
  Expiration: v.optional(v.number()),
  Flags: v.number(),
  Issuer: v.string(),
  Subject: v.string(),
  URI: v.optional(v.string()),
});

export const isCredentialExpired = (entry: { Expiration?: number }, now = new Date()) =>
  entry.Expiration !== undefined && entry.Expiration <= rippleTime(now);

export type Credential = Omit<v.InferOutput<typeof credentialEntry>, 'URI'> & {
  accepted: boolean;
  expired: boolean;
  /** What the issuer wrote in the URI (a link such as xrp.eco/senbazuru/v1/<box>/<payout>); null if none. */
  link: string | null;
};

export type LedgerCredential = Credential & {
  /** The Credential entry's ledger index: what a transaction's CredentialIDs names. */
  index: string;
};

const toCredential = ({ URI, ...entry }: v.InferOutput<typeof credentialEntry>): Credential => ({
  ...entry,
  accepted: (entry.Flags & LSF_ACCEPTED) !== 0,
  expired: isCredentialExpired(entry),
  link: URI === undefined ? null : utf8FromHex(URI),
});

export const readCredential = async (
  client: RpcClient,
  {
    issuer,
    kind,
    subject,
    type = CREDENTIALS[kind],
  }: { issuer: string; kind: CredentialKind; subject: string; type?: string },
): Promise<LedgerCredential | null> => {
  try {
    const { index, node } = await client.request<{ index: string; node: unknown }>('ledger_entry', {
      credential: { credential_type: type, issuer, subject },
      ledger_index: 'validated',
    });

    return { ...toCredential(v.parse(credentialEntry, node)), index };
  } catch (error) {
    if (error instanceof Error && isEntryMissing(error)) {
      return null;
    }

    throw error;
  }
};

export const readMyCredentials = async (client: RpcClient, subject: string) =>
  (await readObjects(client, subject, 'credential')).flatMap((entry) => {
    const parsed = v.safeParse(credentialEntry, entry);

    return parsed.success && parsed.output.Subject === subject ? [toCredential(parsed.output)] : [];
  });

/** Every credential of `type` that `issuer` has issued, accepted or not. */
export const readIssuedCredentials = async (client: RpcClient, issuer: string, type: string) =>
  (await readObjects(client, issuer, 'credential')).flatMap((entry) => {
    const parsed = v.safeParse(credentialEntry, entry);

    return parsed.success &&
      parsed.output.Issuer === issuer &&
      parsed.output.CredentialType === type
      ? [toCredential(parsed.output)]
      : [];
  });
