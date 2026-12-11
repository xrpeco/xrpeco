import * as v from 'valibot';
import type { RpcClient } from 'xrp-dev/client';
import type { TxJson } from 'xrp-dev/codec';
import { bytesToHex, sha256 } from 'xrp-dev/crypto';
import type { Wallet } from 'xrp-dev/wallet';
import { claimPreimage, reliefKeypair, reliefWallet } from '../demo/keys.ts';
import {
  DISASTER_ZONES,
  DONOR_LAYERS,
  MOCK_HOUSEHOLDS,
  RELIEF_ISSUER,
  RELIEF_KEEPER,
  RELIEF_PROXY,
  RELIEF_SCENARIO,
} from '../demo/scenario.ts';
import { isEntryMissing, readAccount, readObjects } from '../xrpl/account.ts';
import { type InnerResult, sendInBatches, submitBatch } from '../xrpl/batch.ts';
import { conditionOf } from '../xrpl/condition.ts';
import {
  credentialAcceptTx,
  credentialCreateTx,
  credentialDeleteTx,
  credentialDocumentUri,
  isCredentialExpired,
  CREDENTIALS,
  preauthorizeCredentialTx,
  readCredential,
  readMyCredentials,
  requireDepositAuthTx,
  risaiType,
  risaiEventOf,
} from '../xrpl/credential.ts';
import { SimulationError } from '../xrpl/destination.ts';
import { canCancelEscrow } from '../xrpl/escrow.ts';
import { utf8 } from '../xrpl/hex.ts';
import { signTransaction } from '../xrpl/keys.ts';
import { readAccountTx } from '../xrpl/ledger.ts';
import { memoText } from '../xrpl/meaning.ts';
import { readSignerList } from '../xrpl/multisig.ts';
import { RIPPLE_EPOCH } from '../xrpl/rippleTime.ts';
import { escrowMicro, formatMicro, readRlusdLine } from '../xrpl/rlusd.ts';
import { isSequenceContention } from '../xrpl/send.ts';
import { isLedgerRefused, signAndSubmitAll } from '../xrpl/send.ts';
import {
  buildClaimTx,
  budgetLeftMicro,
  buildDisbursementEscrows,
  claimKey,
  buildEligibilityCredentialTx,
  ELIGIBILITY_TYPE,
  buildReclaimTx,
  findHousehold,
  type EligibilityResult,
  type LedgerEscrow,
  type LedgerGrant,
  type SettledGrantState,
  buildTopUpEscrow,
  claimLayerOf,
  evaluateTopUp,
  internationalPool,
  topUpEventOf,
} from './engine.ts';
import type { Household } from './types.ts';

const rlusd = v.object({ currency: v.string(), issuer: v.string(), value: v.string() });

const escrowFields = v.object({
  Account: v.string(),
  Amount: v.union([v.string(), rlusd]),
  CancelAfter: v.optional(v.number()),
  Condition: v.optional(v.string()),
  Destination: v.string(),
});

const escrowNode = v.union([
  v.object({
    CreatedNode: v.object({
      LedgerEntryType: v.literal('Escrow'),
      LedgerIndex: v.string(),
      NewFields: escrowFields,
    }),
  }),
  v.object({
    DeletedNode: v.object({
      FinalFields: escrowFields,
      LedgerEntryType: v.literal('Escrow'),
      LedgerIndex: v.string(),
    }),
  }),
]);

const escrowTx = v.object({
  date: v.optional(v.number()),
  hash: v.optional(v.string()),
  Memos: v.optional(
    v.array(
      v.object({
        Memo: v.object({ MemoData: v.optional(v.string()), MemoType: v.optional(v.string()) }),
      }),
    ),
  ),
  Sequence: v.optional(v.number()),
  TicketSequence: v.optional(v.number()),
  TransactionType: v.string(),
});

const settledEntry = v.object({
  hash: v.optional(v.string()),
  meta: v.object({
    AffectedNodes: v.array(v.unknown()),
    TransactionResult: v.literal('tesSUCCESS'),
  }),
  tx: v.optional(escrowTx),
  tx_json: v.optional(escrowTx),
  validated: v.literal(true),
});

/**
 * Every relief escrow the donors' account_tx pages show, open or closed. Escrow ledger objects are matched across
 * EscrowCreate and the EscrowFinish/EscrowCancel that deletes them, so each row carries both hashes. Nothing here
 * needs display text, so command-line tools can use it without the UI's translation compiler.
 */
const escrowsFromAccountTx = (
  entries: ReadonlyArray<unknown>,
  nowUnix: number,
): Array<LedgerEscrow> => {
  const grants = new Map<string, LedgerEscrow>();

  const settled = entries.flatMap((raw) => {
    const parsed = v.safeParse(settledEntry, raw);
    const tx = parsed.success ? (parsed.output.tx_json ?? parsed.output.tx) : undefined;
    const hash = parsed.success ? (parsed.output.hash ?? tx?.hash) : undefined;

    return parsed.success && tx && hash
      ? [{ hash, nodes: parsed.output.meta.AffectedNodes, tx }]
      : [];
  });

  // Oldest first, so a deletion always finds its creation.
  for (const { hash, nodes, tx } of settled.toSorted(
    (a, b) => (a.tx.date ?? 0) - (b.tx.date ?? 0),
  )) {
    for (const raw of nodes) {
      const node = v.safeParse(escrowNode, raw);

      if (!node.success) {
        continue;
      }

      if ('DeletedNode' in node.output) {
        const key = node.output.DeletedNode.LedgerIndex;
        const grant = grants.get(key);

        if (!grant) {
          continue;
        }

        const settledState: SettledGrantState = {
          settleHash: hash,
          status: tx.TransactionType === 'EscrowFinish' ? 'claimed' : 'reclaimed',
        };

        grants.set(key, { ...grant, ...settledState });
        continue;
      }

      const { LedgerIndex, NewFields } = node.output.CreatedNode;
      const donor = DONOR_LAYERS.find((item) => item.wallet === NewFields.Account);
      const household = MOCK_HOUSEHOLDS.find((item) => item.wallet === NewFields.Destination);
      const lockedMicro = escrowMicro(NewFields.Amount, RELIEF_SCENARIO.rlusdIssuer);
      const sequence = tx.TicketSequence ?? tx.Sequence;

      if (
        !donor ||
        !household ||
        lockedMicro <= 0n ||
        NewFields.CancelAfter === undefined ||
        !sequence
      ) {
        continue;
      }

      const cancelAfterUnix = NewFields.CancelAfter + RIPPLE_EPOCH;

      const memo = memoText(tx, 'relief');

      grants.set(LedgerIndex, {
        lockedRlusd: Number(formatMicro(lockedMicro)),
        cancelAfterUnix,
        condition: NewFields.Condition ?? null,
        createHash: hash,
        createdAtUnix: (tx.date ?? 0) + RIPPLE_EPOCH,
        donorId: donor.id,
        householdId: household.id,
        id: LedgerIndex,
        memo,
        owner: donor.wallet,
        sequence,
        settleHash: null,
        status: nowUnix > cancelAfterUnix ? 'expired_ready' : 'escrowed',
      });
    }
  }

  return [...grants.values()].toSorted((a, b) => b.createdAtUnix - a.createdAtUnix);
};

/** The same escrows with the donor, household and zone names the dashboard shows. */
export const grantsFromAccountTx = (
  entries: ReadonlyArray<unknown>,
  nowUnix: number,
): Array<LedgerGrant> =>
  escrowsFromAccountTx(entries, nowUnix).flatMap((escrow) => {
    const donor = DONOR_LAYERS.find((item) => item.id === escrow.donorId);
    const household = findHousehold(escrow.householdId);

    return donor && household
      ? [
          {
            ...escrow,
            donorTitle: donor.title,
            householdName: household.name,
            useRestriction: donor.useRestriction,
            zoneName: DISASTER_ZONES.find((zone) => zone.id === household.zoneId)?.name ?? '',
          },
        ]
      : [];
  });

// Newest first, 200 a page. A donor's history grows with every cycle (and every refill), so an open grant can sit
// past the first page. Reading every donor's whole history (up to 50 pages each) would pass the Worker's subrequest
// limit on one dashboard read, so the read stops here and says so (`complete: false`).
const DONOR_PAGES = 5;

// The one-open-grant check reads much further, and refuses when even this is not the whole history (10,000 entries a
// donor): a grant it cannot see must not count as none.
const GRANT_CHECK_PAGES = 50;

const readDonorHistory = async (client: RpcClient, account: string, pages = DONOR_PAGES) => {
  let more = false;
  const entries = await readAccountTx(client, account, pages, (_, next) => {
    more = next;
  });

  return { entries, more };
};

// A cut-off history is no answer to "is a grant open?".
const readWholeDonorHistory = async (client: RpcClient, account: string) => {
  const { entries, more } = await readDonorHistory(client, account, GRANT_CHECK_PAGES);

  return more ? null : entries;
};

const readDonorTransactions = async (client: RpcClient) => {
  const histories = await Promise.all(
    DONOR_LAYERS.map((donor) => readDonorHistory(client, donor.wallet)),
  );

  return {
    complete: histories.every((history) => !history.more),
    entries: histories.flatMap((history) => history.entries),
  };
};

// Only the fields the callers read: the object id, the create that made it, and when it can be cancelled.
const donorEscrowObject = v.object({
  CancelAfter: v.optional(v.number()),
  PreviousTxnID: v.string(),
  index: v.string(),
});

export const readDonorEscrowObjects = (client: RpcClient) =>
  Promise.all(
    DONOR_LAYERS.map(async (donor) =>
      v.parse(v.array(donorEscrowObject), await readObjects(client, donor.wallet, 'escrow')),
    ),
  );

const flatTxAnswer = v.looseObject({
  hash: v.optional(v.string()),
  meta: v.unknown(),
  validated: v.unknown(),
});

// Nodes answer `tx` in API v1 unless asked for v2: the transaction's own fields with `meta` beside them, where an
// account_tx entry nests the transaction under `tx` or `tx_json`.
const asAccountTxEntry = (answer: unknown) => {
  const flat = v.safeParse(flatTxAnswer, answer);

  return flat.success && !('tx_json' in flat.output)
    ? {
        hash: flat.output.hash,
        meta: flat.output.meta,
        tx: flat.output,
        validated: flat.output.validated,
      }
    : answer;
};

// The history pages stop at DONOR_PAGES, but an open escrow stays a ledger object however old it is. An escrow is
// never modified after EscrowCreate, so its PreviousTxnID is the create: fetching that puts it back in view for both
// /api/relief-ledger and relief status checks. A node without that much history answers txnNotFound; the escrow then
// waits for a later run instead of stopping this one. Claimed and returned grants older than the pages stay out of
// view, so `complete` is false whenever a donor has older history.
const readDonorTransactionsWithOpen = async (client: RpcClient, nowUnix: number) => {
  const { complete, entries: history } = await readDonorTransactions(client);
  const seen = new Set(escrowsFromAccountTx(history, nowUnix).map((escrow) => escrow.id));
  const objects = await readDonorEscrowObjects(client);

  const creates = await Promise.all(
    objects
      .flat()
      .filter((object) => !seen.has(object.index))
      .map((object) =>
        client
          .request<unknown>('tx', { transaction: object.PreviousTxnID })
          .then(asAccountTxEntry)
          .catch(() => null),
      ),
  );

  return { complete, entries: [...history, ...creates] };
};

export const readReliefEscrows = async (client: RpcClient, nowUnix = Date.now() / 1000) =>
  escrowsFromAccountTx((await readDonorTransactionsWithOpen(client, nowUnix)).entries, nowUnix);

/** The ECO_RISAI events a household holds on the ledger: issued by the relief issuer, accepted, not ended. */
const heldEvents = async (client: RpcClient, wallet: string) =>
  (await readMyCredentials(client, wallet)).flatMap((credential) => {
    const event = risaiEventOf(credential.CredentialType);

    return event !== null &&
      credential.Issuer === RELIEF_ISSUER &&
      credential.accepted &&
      !credential.expired
      ? [event]
      : [];
  });

// A top-up's held credentials are read here, so every reader of the grants (the page, Verify, the audit) sees the same
// ledger facts.
const withHeldEvents = async (client: RpcClient, grant: LedgerGrant): Promise<LedgerGrant> => {
  if (topUpEventOf(grant.memo) === null) {
    return grant;
  }

  const household = findHousehold(grant.householdId);

  return { ...grant, heldEvents: household ? await heldEvents(client, household.wallet) : [] };
};

/**
 * Every grant the donors' recent history shows, plus every open escrow however old. `complete` is false when a donor
 * has older history, so older claimed or returned grants are missing from `grants`.
 */
export const readReliefGrants = async (client: RpcClient, nowUnix = Date.now() / 1000) => {
  const { complete, entries } = await readDonorTransactionsWithOpen(client, nowUnix);

  return {
    complete,
    grants: await Promise.all(
      grantsFromAccountTx(entries, nowUnix).map((grant) => withHeldEvents(client, grant)),
    ),
  };
};

const signedBy = (wallet: Wallet) => ({
  confirmMainnet: false,
  sign: async (filled: ReadonlyArray<TxJson>) => filled.map((tx) => wallet.sign(tx).tx_blob),
});

export const submitAs = async (client: RpcClient, wallet: Wallet, txs: ReadonlyArray<TxJson>) =>
  (await signAndSubmitAll(client, txs, signedBy(wallet))).map((result) => result.hash);

export const withRole = async <T>(
  master: string,
  role: string,
  run: (wallet: Wallet) => Promise<T>,
) => {
  const wallet = reliefWallet(master, role);

  try {
    return await run(wallet);
  } finally {
    wallet.destroy();
  }
};

/** Whether `owner` already preauthorized holders of the municipality's ECO_DAIRI credential. */
const proxyPreauthorized = async (client: RpcClient, owner: string) => {
  try {
    await client.request('ledger_entry', {
      deposit_preauth: {
        authorized_credentials: [{ credential_type: CREDENTIALS.DAIRI, issuer: RELIEF_ISSUER }],
        owner,
      },
      ledger_index: 'validated',
    });

    return true;
  } catch (error) {
    if (error instanceof Error && isEntryMissing(error)) {
      return false;
    }

    throw error;
  }
};

const accountFlags = v.object({ account_flags: v.object({ depositAuth: v.boolean() }) });

/** The household must send its own RLUSD TrustSet before a proxy can claim for it. */
export class NoTrustLineError extends Error {
  constructor() {
    super(
      'This household has no RLUSD trust line, so a proxy cannot claim for it. The household must first send its own TrustSet for RLUSD.',
    );
  }
}

/**
 * An older or low-signal household lets only an accredited proxy claim for it, and the ledger enforces that: Deposit
 * Authorization refuses an EscrowFinish from anyone but the household itself or a sender holding an accepted
 * ECO_DAIRI credential from the municipality (DepositPreauth with AuthorizeCredentials). The server accepts the
 * credential only for the scenario's proxy, whose key it holds; any other proxy accepts it from their own device.
 * Under a SignerList (`cosigned`) the ECO_DAIRI comes back as `cosign` instead of being sent, and the steps after it
 * wait for the next run.
 * The trade-off (xrpl.org Deposit Authorization, "Precise Semantics"): the household then refuses every other Payment
 * too, gifts, RLUSD, vouchers and offline payments from neighbours included, unless the sender is preauthorized. The
 * gate itself adds little: an EscrowFinish can only pay the escrow's fixed Destination. It stays because the demo shows
 * the ledger refusing an unaccredited claimer (tecNO_PERMISSION); docs/tx/escrow.md has the production alternatives.
 */
// The keeper also returns expired escrows (crons/relief.ts, a visitor's press) without a slot: a Sequence it took in
// between makes this delete stale, so it is filled and sent once more. One transaction, so a retry cannot send twice.
const deleteEndedCredential = async (
  client: RpcClient,
  master: string,
  tx: TxJson,
): Promise<Array<string>> => {
  const sendDelete = () => withRole(master, 'keeper', (wallet) => submitAs(client, wallet, [tx]));

  try {
    return await sendDelete();
  } catch (error) {
    if (error instanceof Error && isSequenceContention(error)) {
      return sendDelete();
    }

    throw error;
  }
};

const setUpProxyClaims = async (
  client: RpcClient,
  master: string,
  household: Household,
  { cosigned, origin, proxy }: { cosigned: boolean; origin: string; proxy: string },
): Promise<{ cosign?: TxJson; hashes: Array<string> }> => {
  // XLS-85 creates the trust line only when the destination itself finishes: a proxy's finish would fail tecNO_LINE.
  if (!(await readRlusdLine(client, household.wallet, RELIEF_SCENARIO.rlusdIssuer))) {
    throw new NoTrustLineError();
  }

  const hashes: Array<string> = [];
  const proxyCredential = { issuer: RELIEF_ISSUER, kind: 'DAIRI' as const, subject: proxy };
  const found = await readCredential(client, proxyCredential);
  // An ended credential cannot be created over (tecDUPLICATE): it is deleted and a new one issued.
  const issued = found?.expired ? null : found;

  if (!issued) {
    const create = credentialCreateTx({
      ...proxyCredential,
      // A helper's credential ends after a day so the places among MAX_PROXIES come back; the scenario's proxy keeps its own.
      expiresAt: proxy === RELIEF_PROXY ? undefined : new Date(Date.now() + PROXY_TERM_MS),
      link: credentialDocumentUri(origin, RELIEF_ISSUER, 'ECO_DAIRI'),
    });

    const ended = (sender: string) =>
      credentialDeleteTx({
        issuer: RELIEF_ISSUER,
        sender,
        subject: proxy,
        type: CREDENTIALS.DAIRI,
      });

    if (cosigned) {
      // Anyone may delete an ended credential, so the keeper does it alone; only the new one needs two signatures.
      if (found) {
        hashes.push(...(await deleteEndedCredential(client, master, ended(RELIEF_KEEPER))));
      }

      return { cosign: create, hashes };
    }

    const txs = found ? [ended(RELIEF_ISSUER), create] : [create];

    hashes.push(...(await withRole(master, 'issuer', (wallet) => submitAs(client, wallet, txs))));
  }

  if (!issued?.accepted && proxy === RELIEF_PROXY) {
    const tx = credentialAcceptTx({
      issuer: RELIEF_ISSUER,
      subject: RELIEF_PROXY,
      type: CREDENTIALS.DAIRI,
    });

    hashes.push(...(await withRole(master, 'proxy', (wallet) => submitAs(client, wallet, [tx]))));
  }

  const [info, preauthorized] = await Promise.all([
    client.request('account_info', { account: household.wallet, ledger_index: 'validated' }),
    proxyPreauthorized(client, household.wallet),
  ]);

  const txs = [
    ...(preauthorized
      ? []
      : [
          preauthorizeCredentialTx({
            account: household.wallet,
            issuer: RELIEF_ISSUER,
            kind: 'DAIRI',
          }),
        ]),
    ...(v.parse(accountFlags, info).account_flags.depositAuth
      ? []
      : [requireDepositAuthTx(household.wallet)]),
  ];

  if (txs.length > 0) {
    hashes.push(
      ...(await withRole(master, household.id, (wallet) => submitAs(client, wallet, txs))),
    );
  }

  return { hashes };
};

const isDuplicate = (error: Error) => /tecDUPLICATE/.test(error.message);

/**
 * The issuer issues this disaster's ECO_RISAI_<event> and the household accepts it; steps already on the
 * ledger are skipped. A credential already issued for this disaster, whether read first or refused by the ledger as
 * tecDUPLICATE (another request got there between the read and the submit), is `alreadyIssued`, not an error.
 * `proxy` is who may claim for an older household: the scenario's proxy, or the passkey account on a helper's device.
 * Once the issuer has a SignerList its own key no longer signs: the first credential still missing comes back as
 * `cosign`, unsent, for two of its signers (src/relief/cosign.ts); running this again after that finishes the rest.
 */
export const issueEligibility = async (
  client: RpcClient,
  master: string,
  result: EligibilityResult,
  {
    eventCode,
    origin,
    proxy = RELIEF_PROXY,
  }: { eventCode: string; origin: string; proxy?: string },
): Promise<{ alreadyIssued: boolean; cosign?: TxJson; hashes: Array<string> }> => {
  const subject = result.household.wallet;
  const type = risaiType(eventCode);

  const credential = {
    issuer: RELIEF_ISSUER,
    kind: 'RISAI' as const,
    subject,
    type,
  };

  const [found, signerList] = await Promise.all([
    readCredential(client, credential),
    readSignerList(client, RELIEF_ISSUER),
  ]);

  const cosigned = signerList !== null;
  let existing = found;
  let alreadyIssued = existing !== null;
  const hashes: Array<string> = [];

  if (!existing) {
    const tx = buildEligibilityCredentialTx({
      eventCode,
      issuer: RELIEF_ISSUER,
      origin,
      result,
    });

    if (cosigned) {
      return { alreadyIssued, cosign: tx, hashes };
    }

    try {
      hashes.push(
        ...(await withRole(master, 'issuer', (wallet) => submitAs(client, wallet, [tx]))),
      );
    } catch (error) {
      if (!(error instanceof Error && isDuplicate(error))) {
        throw error;
      }

      alreadyIssued = true;
      existing = await readCredential(client, credential);
    }
  }

  if (!existing?.accepted) {
    const tx = credentialAcceptTx({ issuer: RELIEF_ISSUER, subject, type });
    hashes.push(
      ...(await withRole(master, result.household.id, (wallet) => submitAs(client, wallet, [tx]))),
    );
  }

  // The proxy steps are the household's standing set-up for claims: the first disaster's credential does them.
  if (eventCode === RELIEF_SCENARIO.eventCode && result.household.elderlyOrLowSignal) {
    const proxied = await setUpProxyClaims(client, master, result.household, {
      cosigned,
      origin,
      proxy,
    });

    hashes.push(...proxied.hashes);

    return { alreadyIssued, cosign: proxied.cosign, hashes };
  }

  return { alreadyIssued, hashes };
};

/**
 * How many accounts the municipality may accredit as proxies at a time: a policy limit on who may claim for others. Each
 * ECO_DAIRI counts toward the issuer's owner reserve only until its subject accepts it, then toward the subject's
 * (xrpl.org Credential entry, "Credential Reserve").
 */
export const MAX_PROXIES = 3;

/** A helper's credential lasts this long, so the places in MAX_PROXIES come back by themselves; the scenario's proxy's never ends. */
const PROXY_TERM_MS = 24 * 60 * 60 * 1000;

const issuedCredential = v.object({
  CredentialType: v.string(),
  Expiration: v.optional(v.number()),
  Issuer: v.string(),
  Subject: v.string(),
});

/** Every ECO_DAIRI the municipality issued (accepted or not), read from the issuer's own objects, with whether it ended. */
const readProxyCredentials = async (client: RpcClient) =>
  (await readObjects(client, RELIEF_ISSUER, 'credential')).flatMap((entry) => {
    const parsed = v.safeParse(issuedCredential, entry);

    return parsed.success &&
      parsed.output.Issuer === RELIEF_ISSUER &&
      parsed.output.CredentialType.toUpperCase() === CREDENTIALS.DAIRI
      ? [{ expired: isCredentialExpired(parsed.output), subject: parsed.output.Subject }]
      : [];
  });

/** The accounts whose ECO_DAIRI is still in force. */
const readProxies = async (client: RpcClient): Promise<Array<string>> =>
  (await readProxyCredentials(client)).flatMap((item) => (item.expired ? [] : [item.subject]));

/** The accounts whose ECO_DAIRI has ended: anyone may delete these, and one never accepted still holds the issuer's reserve. */
export const readExpiredProxies = async (client: RpcClient): Promise<Array<string>> =>
  (await readProxyCredentials(client)).flatMap((item) => (item.expired ? [item.subject] : []));

/**
 * Ends a proxy's ECO_DAIRI before its term: a CredentialDelete from the issuer, which xrpl.org CredentialDelete allows
 * at any time. Claims naming the deleted credential then fail on the ledger, offline QRs signed earlier included. Under
 * a SignerList the delete comes back unsent as `cosign`, for two signers (src/relief/cosign.ts). Null when the account
 * holds no ECO_DAIRI from the issuer.
 */
export const revokeProxy = async (
  client: RpcClient,
  master: string,
  proxy: string,
): Promise<{ cosign?: TxJson; hashes: Array<string> } | null> => {
  const [found, signerList] = await Promise.all([
    readCredential(client, { issuer: RELIEF_ISSUER, kind: 'DAIRI', subject: proxy }),
    readSignerList(client, RELIEF_ISSUER),
  ]);

  if (!found) {
    return null;
  }

  const tx = credentialDeleteTx({
    issuer: RELIEF_ISSUER,
    sender: RELIEF_ISSUER,
    subject: proxy,
    type: CREDENTIALS.DAIRI,
  });

  if (signerList) {
    return { cosign: tx, hashes: [] };
  }

  return { hashes: await withRole(master, 'issuer', (wallet) => submitAs(client, wallet, [tx])) };
};

type ProxyRefusal = 'proxy_limit' | 'proxy_not_funded';

/**
 * Whether `proxy` may be accredited now. One whose credential is in force, and the scenario's proxy, always may (issuing is
 * then a no-op); a new one needs an account on the ledger (the credential is created for it) and a free place among
 * MAX_PROXIES, so a flood of requests cannot fill the issuer's reserve with credentials nobody accepts. Ended
 * credentials do not take a place.
 */
export const proxyRefusal = async (
  client: RpcClient,
  proxy: string,
): Promise<ProxyRefusal | null> => {
  if (proxy === RELIEF_PROXY) {
    return null;
  }

  const proxies = await readProxies(client);

  if (proxies.includes(proxy)) {
    return null;
  }

  if (proxies.length >= MAX_PROXIES) {
    return 'proxy_limit';
  }

  return (await readAccount(client, proxy)).status === 'active' ? null : 'proxy_not_funded';
};

type EscrowRefusal =
  | 'credential_required'
  | 'already_open'
  | 'already_paid'
  | 'history_unread'
  | 'both_credentials_required';

const memoResident = v.object({ govHash: v.optional(v.string()), person: v.optional(v.string()) });

/** How a relief memo names one resident in one event: `person` on grants made now, `govHash` on older ones. */
export type ResidentRefs = { govHash: string; person: string };

/**
 * The resident's names in relief memos. `person` is a hash of the server secret and the unkeyed resident hash: the
 * same for one person's grants in one event, so the one-grant rules still find them, but nobody without the secret can
 * test a guessed resident ID against it. `govHash` is the unkeyed prefix older grants carry.
 */
export const residentRefs = (master: string, govIdHash: string): ResidentRefs => ({
  govHash: govIdHash.slice(0, 16),
  person: bytesToHex(sha256(utf8(`xrp.eco/relief-person\n${master}\n${govIdHash}`))).slice(0, 32),
});

// The name the memo gives the resident, keyed or (on older grants) not; null when the memo names nobody.
const memoPerson = (grant: LedgerEscrow) => {
  try {
    const parsed = v.safeParse(memoResident, JSON.parse(grant.memo ?? ''));

    return parsed.success ? (parsed.output.person ?? parsed.output.govHash ?? null) : null;
  } catch {
    return null;
  }
};

// Per person, not per household record: the relief memo carries the resident ID commitment (made per event), so the
// same resident registered under a second household entry still finds the first grant.
const isFor = (grant: LedgerEscrow, refs: ResidentRefs) => {
  const named = memoPerson(grant);

  return named === refs.person || named === refs.govHash;
};

/** A grant of this person that is still locked or waiting to be returned. Top-ups are not counted: see createTopUpEscrow. */
export const hasOpenGrant = (grants: ReadonlyArray<LedgerEscrow>, refs: ResidentRefs) =>
  grants.some(
    (grant) =>
      (grant.status === 'escrowed' || grant.status === 'expired_ready') &&
      topUpEventOf(grant.memo) === null &&
      isFor(grant, refs),
  );

/**
 * The claim code of an open grant, worked out again from the server secret and the escrow on the ledger: the browser
 * that made it is not the only place it lives. Null for an escrow whose code was random (made before codes were
 * derived) or that is not this fund's.
 */
export const claimCodeFor = (master: string, grant: LedgerEscrow): string | null => {
  const person = memoPerson(grant);

  if (person === null || grant.condition === null) {
    return null;
  }

  const key = claimKey(claimLayerOf(grant), person, grant.cancelAfterUnix - RIPPLE_EPOCH);
  const { condition, fulfillment } = conditionOf(claimPreimage(master, key));

  return condition === grant.condition.toUpperCase() ? fulfillment : null;
};

/** A grant this person already received in this disaster. */
export const hasClaimedGrant = (grants: ReadonlyArray<LedgerEscrow>, refs: ResidentRefs) =>
  grants.some(
    (grant) =>
      grant.status === 'claimed' && topUpEventOf(grant.memo) === null && isFor(grant, refs),
  );

/** What creating escrows for one person did: refused before any donor signed, or the escrows its donors locked. */
type EscrowOutcome =
  | { ok: false; reason: EscrowRefusal }
  | {
      escrows: Array<{
        cancelAfterUnix: number;
        createHash: string;
        donorId: string;
        fulfillment: string;
      }>;
      failed: Array<{ donorId: string; error: string }>;
      ok: true;
    };

/**
 * Credentials do not stop an escrow on their own: the ledger has no rule tying EscrowCreate to a credential. This
 * check is the app's, done before any donor signs, together with the rules of one open grant per person and one
 * payout per person and disaster. `again` lifts the second: staff asked for another grant to someone already paid
 * (a drill run twice, a correction), which then stands on the ledger as a second claimed grant of the same person.
 */
export const createGrantEscrows = async ({
  again = false,
  client,
  master,
  oracle,
  result,
}: {
  again?: boolean;
  client: RpcClient;
  master: string;
  /** SHA-256 of the event's damage-oracle attestation, written into each relief memo; absent while none exists. */
  oracle?: string;
  result: EligibilityResult;
}): Promise<EscrowOutcome> => {
  const subject = result.household.wallet;

  const [credential, history] = await Promise.all([
    // Only this disaster's type: an event-less ECO_RISAI would qualify a household for every later disaster.
    readCredential(client, {
      issuer: RELIEF_ISSUER,
      kind: 'RISAI',
      subject,
      type: ELIGIBILITY_TYPE,
    }),
    Promise.all(DONOR_LAYERS.map((donor) => readWholeDonorHistory(client, donor.wallet))),
  ]);

  if (!credential?.accepted || credential.expired) {
    return { ok: false, reason: 'credential_required' };
  }

  if (history.includes(null)) {
    return { ok: false, reason: 'history_unread' };
  }

  const grants = grantsFromAccountTx(
    history.flatMap((entries) => entries ?? []),
    Date.now() / 1000,
  );
  const refs = residentRefs(master, result.govIdHash);

  if (hasOpenGrant(grants, refs)) {
    return { ok: false, reason: 'already_open' };
  }

  if (!again && hasClaimedGrant(grants, refs)) {
    return { ok: false, reason: 'already_paid' };
  }

  // Each donor's own short deadline (src/demo/scenario.ts), so the layers expire at different times. A donor signs only
  // while its budget covers the layer; first come, first served, so a spent budget leaves the later households without
  // that layer (reported in `failed`), never a donor over its word.
  const covered = (ruleMicro: bigint, donorId: string) => {
    const donor = DONOR_LAYERS.find((item) => item.id === donorId);

    return donor !== undefined && budgetLeftMicro(grants, donor) >= ruleMicro;
  };

  const plan = buildDisbursementEscrows({
    now: new Date(),
    oracle,
    person: refs.person,
    preimageOf: (key) => claimPreimage(master, key),
    result,
  });

  const planned = plan.filter(({ ruleMicro, donorId }) => covered(ruleMicro, donorId));

  const overBudget = plan.flatMap(({ ruleMicro, donorId }) =>
    covered(ruleMicro, donorId) ? [] : [{ donorId, error: 'budget_spent' }],
  );

  // Each donor signs from its own account, so an expired escrow returns to that donor and nobody else. Settled one
  // by one: a donor without RLUSD must not cost the others' claim codes.
  const settled = await Promise.allSettled(
    planned.map(({ createTx, donorId }) =>
      withRole(master, donorId, (wallet) => submitAs(client, wallet, [createTx])),
    ),
  );

  const escrows = planned.flatMap(({ createTx, donorId, fulfillment }, index) => {
    const outcome = settled[index];

    return outcome?.status === 'fulfilled' && outcome.value[0]
      ? [
          {
            cancelAfterUnix: Number(createTx.CancelAfter) + RIPPLE_EPOCH,
            createHash: outcome.value[0],
            donorId,
            fulfillment,
          },
        ]
      : [];
  });

  return {
    escrows,
    failed: [
      ...overBudget,
      ...planned.flatMap(({ donorId }, index) => {
        const outcome = settled[index];

        return outcome?.status === 'rejected'
          ? [
              {
                donorId,
                error: outcome.reason instanceof Error ? outcome.reason.message : 'failed',
              },
            ]
          : [];
      }),
    ],
    ok: true,
  };
};

/**
 * The repeat-disaster top-up (src/relief/engine.ts evaluateTopUp): the international pool's escrow to a household that
 * holds this disaster's and the aftershock's credential on the ledger. The credentials are read from the ledger, not D1.
 * Its own checks: one top-up per person and aftershock, and the pool's budget. The main grants' open and paid checks do
 * not apply to it, and it does not apply to them.
 */
export const createTopUpEscrow = async ({
  client,
  eventCode,
  master,
  result,
}: {
  client: RpcClient;
  /** The aftershock: the later event whose credential the household holds with this disaster's. */
  eventCode: string;
  master: string;
  result: EligibilityResult;
}): Promise<EscrowOutcome> => {
  const [held, history] = await Promise.all([
    heldEvents(client, result.household.wallet),
    Promise.all(DONOR_LAYERS.map((donor) => readWholeDonorHistory(client, donor.wallet))),
  ]);

  if (history.includes(null)) {
    return { ok: false, reason: 'history_unread' };
  }

  const grants = grantsFromAccountTx(
    history.flatMap((entries) => entries ?? []),
    Date.now() / 1000,
  );
  const refs = residentRefs(master, result.govIdHash);
  const plan = buildTopUpEscrow({
    decision: evaluateTopUp(result, new Set(held), eventCode),
    now: new Date(),
    person: refs.person,
    preimageOf: (key) => claimPreimage(master, key),
    result,
  });

  if (!plan) {
    return { ok: false, reason: 'both_credentials_required' };
  }

  const earlier = grants.filter(
    (grant) => topUpEventOf(grant.memo) === eventCode && isFor(grant, refs),
  );

  if (earlier.some((grant) => grant.status === 'escrowed' || grant.status === 'expired_ready')) {
    return { ok: false, reason: 'already_open' };
  }

  if (earlier.some((grant) => grant.status === 'claimed')) {
    return { ok: false, reason: 'already_paid' };
  }

  // The pool signs only while its budget covers the top-up, as the layers do in createGrantEscrows.
  if (budgetLeftMicro(grants, internationalPool()) < plan.ruleMicro) {
    return { escrows: [], failed: [{ donorId: plan.donorId, error: 'budget_spent' }], ok: true };
  }

  const submitted = await withRole(master, plan.donorId, (wallet) =>
    submitAs(client, wallet, [plan.createTx]),
  ).then(
    ([createHash]) => ({ createHash }),
    (error: unknown) => ({ error: error instanceof Error ? error.message : 'failed' }),
  );

  if ('error' in submitted) {
    return { escrows: [], failed: [{ donorId: plan.donorId, error: submitted.error }], ok: true };
  }

  const escrows = [
    {
      cancelAfterUnix: Number(plan.createTx.CancelAfter) + RIPPLE_EPOCH,
      createHash: submitted.createHash,
      donorId: plan.donorId,
      fulfillment: plan.fulfillment,
    },
  ];

  return { escrows, failed: [], ok: true };
};

/**
 * Finishes one escrow with its claim code; a wrong code fails on the ledger (tecCRYPTOCONDITION_ERROR). An older
 * household's escrow is finished by its accredited proxy, who names its ECO_DAIRI credential in CredentialIDs.
 * The server holds only the scenario's proxy key, so it always claims as that proxy; a helper accredited with their own
 * passkey account claims from their own device instead (/proxy, src/relief/offlineClaim.ts). The household's
 * DepositPreauth names the issuer's ECO_DAIRI, not one holder, so either may finish it.
 */
export const claimGrant = async (
  client: RpcClient,
  master: string,
  grant: LedgerGrant,
  fulfillment: string,
) => {
  const hashes = await (findHousehold(grant.householdId)?.elderlyOrLowSignal
    ? claimByProxy(client, master, grant, fulfillment)
    : withRole(master, grant.householdId, (wallet) =>
        submitAs(client, wallet, [buildClaimTx(grant, wallet.address, fulfillment)]),
      ));

  return hashes;
};

const claimByProxy = async (
  client: RpcClient,
  master: string,
  grant: LedgerGrant,
  fulfillment: string,
) => {
  const credential = await readCredential(client, {
    issuer: RELIEF_ISSUER,
    kind: 'DAIRI',
    subject: RELIEF_PROXY,
  });

  if (!credential?.accepted || credential.expired) {
    throw new Error(
      'The proxy has no active, accepted ECO_DAIRI credential; issue or renew eligibility first.',
    );
  }

  return withRole(master, 'proxy', (wallet) =>
    submitAs(client, wallet, [
      {
        ...buildClaimTx(grant, wallet.address, fulfillment, { byProxy: true }),
        CredentialIDs: [credential.index],
      },
    ]),
  );
};

/**
 * Whether a donor escrow on the ledger can be cancelled by now (see canCancelEscrow for `graceSeconds`). An Escrow
 * object carries its own CancelAfter, so the ledger's list of open escrows is the list of deadlines: the donors'
 * history is read only once this says yes.
 */
// ponytail: any expired escrow on a donor account counts, relief or not; filter by the create's memo if donors ever
// hold other escrows.
export const hasDueEscrow = async (
  client: RpcClient,
  nowUnix = Date.now() / 1000,
  graceSeconds?: number,
) =>
  (await readDonorEscrowObjects(client))
    .flat()
    .some(
      (escrow) =>
        escrow.CancelAfter !== undefined &&
        canCancelEscrow(escrow.CancelAfter + RIPPLE_EPOCH, nowUnix, graceSeconds),
    );

// One EscrowCancel per inner of an INDEPENDENT Batch, so each escrow keeps its own result. xrpl.org Batch: 2 to 8
// inners, each with Fee "0" and its own Sequence; the outer pays 2 base fees plus the inners' fees (buildBatch).
// A single cancel goes plainly, since a Batch needs two. A refusal on the ledger carries its result (LedgerRefused); one
// the node threw before a result (tef/tem) keeps the hash from signing; a dry run that refuses (no hash: nothing was
// sent) still reports its code.
/**
 * Signs the keeper's Batch with the app's signer (src/xrpl/keys.ts signTransaction): xrp-dev's Wallet refuses every
 * Batch, since it cannot review the inners, while signTransaction checks each inner. Proved on testnet: a Batch of two
 * expired grants signed by the Wallet threw "Batch は中の取引を個別に確認できないため、署名しません".
 */
export const keeperBatchSign = (master: string) => async (txs: ReadonlyArray<TxJson>) => {
  const keypair = reliefKeypair(master, 'keeper');

  try {
    return txs.map((tx) => signTransaction(keypair, tx).tx_blob);
  } finally {
    keypair.privateKey.fill(0);
  }
};

const sendCancels =
  (client: RpcClient, wallet: Wallet, master: string) =>
  async (txs: ReadonlyArray<TxJson>): Promise<Array<InnerResult>> => {
    if (txs.length > 1) {
      return submitBatch(client, {
        account: wallet.address,
        inner: txs,
        mode: 'INDEPENDENT',
        sign: keeperBatchSign(master),
      });
    }

    let hash = '';

    try {
      const [sent] = await signAndSubmitAll(client, txs, {
        confirmMainnet: false,
        sign: async (filled) =>
          filled.map((tx) => {
            const signed = wallet.sign(tx);
            hash = signed.hash;

            return signed.tx_blob;
          }),
      });

      return [{ hash: sent.hash, result: sent.transaction_result }];
    } catch (error) {
      if (error instanceof SimulationError) {
        return [{ hash, result: error.result }];
      }

      if (isLedgerRefused(error)) {
        return error.results.map((sent) => ({ hash: sent.hash, result: sent.transaction_result }));
      }

      if (hash && error instanceof Error && /^te[cfm]/.test(error.message)) {
        return [{ hash, result: error.message }];
      }

      throw error;
    }
  };

// tecNO_TARGET: the escrow is gone, so someone (a visitor's own wallet) already returned it.
const RETURNED = new Set(['tesSUCCESS', 'tecNO_TARGET']);

/**
 * Returns every expired escrow to its donor (up to 20 a call) that has been expired for more than `graceSeconds`.
 * Anyone may send EscrowCancel; the keeper account only pays the fee. `results` has one entry per escrow sent;
 * `hashes` are the cancels that landed; `failed` names each escrow still open.
 */
export const cancelExpiredGrants = async (
  client: RpcClient,
  master: string,
  graceSeconds?: number,
) => {
  const nowUnix = Date.now() / 1000;
  const { grants } = await readReliefGrants(client, nowUnix);

  const expired = grants
    .filter(
      (grant) =>
        grant.status === 'expired_ready' &&
        canCancelEscrow(grant.cancelAfterUnix, nowUnix, graceSeconds),
    )
    .slice(0, 20);

  if (expired.length === 0) {
    return { failed: [], hashes: [], results: [] };
  }

  const { error, results } = await withRole(master, 'keeper', (wallet) =>
    sendInBatches(
      sendCancels(client, wallet, master),
      expired.map((grant) => buildReclaimTx(grant, wallet.address)),
    ),
  );

  if (error !== null && results.length === 0) {
    throw error;
  }

  return {
    failed: expired.flatMap((grant, index) => {
      const result = results[index];

      return result && RETURNED.has(result.result ?? '')
        ? []
        : [
            {
              donorId: grant.donorId,
              error: result ? (result.result ?? 'skipped') : String(error),
            },
          ];
    }),
    hashes: results.flatMap((result) => (result.result === 'tesSUCCESS' ? [result.hash] : [])),
    results,
  };
};
