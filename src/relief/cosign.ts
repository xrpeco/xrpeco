import * as v from 'valibot';
import { and, db, eq, gt, isNull } from 'void/db';
import { autofill, type RpcClient } from 'xrp-dev/client';
import { encodeForSigning, type TxJson } from 'xrp-dev/codec';
import { sha512Half } from 'xrp-dev/crypto';
import { bytesToHex } from 'xrp-dev/crypto';
import { reliefCosign } from '../../db/schema.ts';
import { COSIGN_QUORUM, COSIGNERS, reliefKeypair } from '../demo/keys.ts';
import { RELIEF_ISSUER, RELIEF_SCENARIO } from '../demo/scenario.ts';
import { risaiEventOf } from '../xrpl/credential.ts';
import { signForMultisig, type SignerEntry } from '../xrpl/keys.ts';
import { withMeaning } from '../xrpl/meaning.ts';
import {
  combineSigners,
  multisignFee,
  type SignerList,
  signedWeight,
  verifySigner,
} from '../xrpl/multisig.ts';
import { type EligibilityResult, evaluateEligibility, findHousehold, findZone } from './engine.ts';
import { issueEligibility, revokeProxy } from './ledger.ts';
import { reserveResident } from './reservation.ts';

// Once the issuer has a SignerList (tools/demo/relief-accounts.ts --multisig), a credential needs two of its
// three signers: the server signs when staff asks (signer 1), a different staff member approves (signer 2), and the
// transaction is sent only then. docs/architecture.md「発行者の 2-of-3」has the whole design.

/** How long a request waits for its second signature. */
export const COSIGN_TTL_MS = 15 * 60_000;

// The ledger closes no faster than one every 3 s, so its own LastLedgerSequence comes after COSIGN_TTL_MS.
const COSIGN_LEDGERS = COSIGN_TTL_MS / 3000;

type CosignRow = typeof reliefCosign.$inferSelect;

type CosignRefusal =
  | 'cosign_busy'
  | 'cosign_expired'
  | 'cosign_pending'
  | 'cosign_submitted'
  | 'duplicate_signer'
  | 'bad_signature'
  | 'not_a_signer'
  | 'same_staff';

/** The hash of the signing fields: what every signer signed, shown so a signer on another device can compare. */
const cosignTxHash = (tx: TxJson) => bytesToHex(sha512Half(encodeForSigning(tx)));

/** Fee, Sequence and LastLedgerSequence fixed once, so every signer signs the same bytes. */
export const prepareCosign = async (client: RpcClient, tx: TxJson): Promise<TxJson> => {
  const filled = await autofill(client, withMeaning(tx));

  return {
    ...filled,
    Fee: multisignFee(String(filled.Fee), COSIGN_QUORUM),
    LastLedgerSequence: Number(filled.LastLedgerSequence) + COSIGN_LEDGERS,
    SigningPubKey: '',
  };
};

/** One cosigner's entry, signed with its server-held key (src/demo/keys.ts) and wiped right after. */
export const cosignAs = (master: string, role: string, tx: TxJson): SignerEntry => {
  const keypair = reliefKeypair(master, role);

  try {
    return signForMultisig(keypair, tx);
  } finally {
    keypair.privateKey.fill(0);
  }
};

const signerEntries = v.array(
  v.object({ Account: v.string(), SigningPubKey: v.string(), TxnSignature: v.string() }),
);

export const cosignSigners = (row: CosignRow): Array<SignerEntry> =>
  v.parse(signerEntries, JSON.parse(row.signers));

export const cosignTx = (row: CosignRow): TxJson =>
  v.parse(v.record(v.string(), v.unknown()), JSON.parse(row.txJson));

const open = () => and(isNull(reliefCosign.submittedHash), gt(reliefCosign.expiresAt, new Date()));

/** Requests still waiting for a signature, oldest first. */
export const openCosigns = () =>
  db.select().from(reliefCosign).where(open()).orderBy(reliefCosign.createdAt);

export const readCosign = async (id: string) =>
  (await db.select().from(reliefCosign).where(eq(reliefCosign.id, id)).limit(1))[0];

/**
 * Records the first signature. One request per account at a time: every request takes the account's next Sequence,
 * so a second one would be refused by the ledger once the first is sent.
 */
export const createCosign = async ({
  account,
  createdBy,
  householdId,
  proxy,
  signer,
  tx,
}: {
  account: string;
  createdBy: string;
  householdId: string;
  proxy?: string;
  signer: SignerEntry;
  tx: TxJson;
}): Promise<{ refused: CosignRefusal } | { expiresAt: number; id: string; txHash: string }> => {
  if (!verifySigner(tx, signer)) {
    return { refused: 'bad_signature' };
  }

  // The read and the insert below are two statements: the hold keeps a second request from passing the read in between.
  const release = await reserveResident(`cosign:${account}`);

  if (!release) {
    return { refused: 'cosign_pending' };
  }

  try {
    const [waiting] = await db
      .select({ id: reliefCosign.id })
      .from(reliefCosign)
      .where(and(eq(reliefCosign.account, account), open()))
      .limit(1);

    if (waiting) {
      return { refused: 'cosign_pending' };
    }

    const id = crypto.randomUUID();
    const now = Date.now();
    const expiresAt = now + COSIGN_TTL_MS;
    const txHash = cosignTxHash(tx);

    await db.insert(reliefCosign).values({
      account,
      createdAt: new Date(now),
      createdBy,
      expiresAt: new Date(expiresAt),
      householdId,
      id,
      proxy: proxy ?? null,
      signers: JSON.stringify([signer]),
      txHash,
      txJson: JSON.stringify(tx),
    });

    return { expiresAt, id, txHash };
  } finally {
    await release();
  }
};

/** Why this staff member may not add a signature now; null when they may. Checked before any key signs. */
export const cosignRefusal = (row: CosignRow, staffId: string): CosignRefusal | null =>
  row.submittedHash !== null
    ? 'cosign_submitted'
    : row.expiresAt.getTime() <= Date.now()
      ? 'cosign_expired'
      : row.createdBy === staffId
        ? 'same_staff'
        : null;

/**
 * Adds one signature, approved by staff member `approvedBy`. `blob` is the multisigned transaction once the signatures
 * reach the quorum, null while it still waits. Two approvals at once cannot both land: the row is updated only if
 * nobody signed in between.
 */
export const addCosignature = async (
  row: CosignRow,
  signer: SignerEntry,
  list: SignerList,
  approvedBy: string,
): Promise<{ refused: CosignRefusal } | { blob: string | null }> => {
  const signers = cosignSigners(row);
  const tx = cosignTx(row);

  const refused: CosignRefusal | null = signers.some((item) => item.Account === signer.Account)
    ? 'duplicate_signer'
    : !list.weights.has(signer.Account)
      ? 'not_a_signer'
      : !verifySigner(tx, signer)
        ? 'bad_signature'
        : null;

  if (refused) {
    return { refused };
  }

  const next = [...signers, signer];

  const updated = await db
    .update(reliefCosign)
    .set({ approvedBy, signers: JSON.stringify(next) })
    .where(and(eq(reliefCosign.id, row.id), eq(reliefCosign.signers, row.signers)))
    .returning({ id: reliefCosign.id });

  if (updated.length === 0) {
    return { refused: 'cosign_busy' };
  }

  return { blob: signedWeight(list, next) >= list.quorum ? combineSigners(tx, next) : null };
};

export const markCosignSubmitted = async (id: string, hash: string) => {
  await db.update(reliefCosign).set({ submittedHash: hash }).where(eq(reliefCosign.id, id));
};

/** Ends a request the ledger refused as signed: it leaves the list and the issuer takes a new one. */
export const expireCosign = async (id: string) => {
  await db.update(reliefCosign).set({ expiresAt: new Date() }).where(eq(reliefCosign.id, id));
};

type IssueOutcome =
  | { refused: CosignRefusal }
  | {
      alreadyIssued: boolean;
      hashes: Array<string>;
      /** The credential waits for a second staff member; nothing of it is on the ledger yet. */
      pending?: { expiresAt: number; id: string; txHash: string };
    };

/**
 * `issueEligibility`, with the issuer's part turned into a request signed by the server's key once the issuer has a
 * SignerList. Without one, this is exactly `issueEligibility`.
 */
export const issueOrRequestCosign = async (
  client: RpcClient,
  master: string,
  result: EligibilityResult,
  {
    createdBy,
    eventCode,
    origin,
    proxy,
  }: { createdBy: string; eventCode: string; origin: string; proxy: string | undefined },
): Promise<IssueOutcome> => {
  const { cosign, ...issued } = await issueEligibility(client, master, result, {
    eventCode,
    origin,
    proxy,
  });

  if (!cosign) {
    return issued;
  }

  const tx = await prepareCosign(client, cosign);

  const created = await createCosign({
    account: RELIEF_ISSUER,
    createdBy,
    householdId: result.household.id,
    proxy,
    signer: cosignAs(master, COSIGNERS.server, tx),
    tx,
  });

  return 'refused' in created ? created : { ...issued, pending: created };
};

/**
 * `revokeProxy`, sent as a request for two signers once the issuer has a SignerList. The request's `householdId` is the
 * proxy's account: no household step follows a revocation (continueAfterCosign finds no household by it). Null when
 * the account holds no ECO_DAIRI.
 */
export const revokeOrRequestCosign = async (
  client: RpcClient,
  master: string,
  proxy: string,
  createdBy: string,
): Promise<
  | { refused: CosignRefusal }
  | { hashes: Array<string>; pending?: { expiresAt: number; id: string; txHash: string } }
  | null
> => {
  const revoked = await revokeProxy(client, master, proxy);

  if (!revoked?.cosign) {
    return revoked;
  }

  const tx = await prepareCosign(client, revoked.cosign);

  const created = await createCosign({
    account: RELIEF_ISSUER,
    createdBy,
    householdId: proxy,
    signer: cosignAs(master, COSIGNERS.server, tx),
    tx,
  });

  return 'refused' in created ? created : { hashes: [], pending: created };
};

/**
 * After a co-signed credential is on the ledger: the household accepts it and the proxy steps run, as a plain issue
 * would have done. The household is evaluated again under the published rules (`evaluateEligibility`); one no longer
 * eligible stops here.
 */
export const continueAfterCosign = async (
  client: RpcClient,
  master: string,
  row: CosignRow,
  origin: string,
): Promise<IssueOutcome | null> => {
  const household = findHousehold(row.householdId);
  const zone = household ? findZone(household.zoneId) : undefined;
  // The request names its disaster in the credential it signed: an aftershock's continues as the aftershock, not as the
  // main event the scenario names.
  const credentialType = cosignTx(row).CredentialType;
  const eventCode =
    (typeof credentialType === 'string' ? risaiEventOf(credentialType) : null) ??
    RELIEF_SCENARIO.eventCode;

  const result = household && zone ? evaluateEligibility(household, zone) : null;

  return result?.eligible
    ? issueOrRequestCosign(client, master, result, {
        createdBy: row.createdBy,
        eventCode,
        origin,
        proxy: row.proxy ?? undefined,
      })
    : null;
};
