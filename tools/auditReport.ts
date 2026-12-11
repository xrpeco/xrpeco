import * as v from 'valibot';
import { verifyMessage } from 'xrp-dev/auth';
import { bytesToHex, sha256 } from 'xrp-dev/crypto';
import type { Wallet } from 'xrp-dev/wallet';
import { reportSignature, type SpendingReport } from '../src/campaign/proofName.ts';
import { summarize } from '../src/index/flows.ts';
import type { LedgerGrant } from '../src/relief/engine.ts';
import { verifyGrant, type VerifyCheck } from '../src/relief/verify.ts';
import { utf8 } from '../src/xrpl/hex.ts';
import { toFlows, type AccountTxEntry } from '../src/xrpl/ledger.ts';
import { formatXrp } from '../src/xrpl/network.ts';
import { formatMicro, toMicro } from '../src/xrpl/rlusd.ts';

// The comparison half of tools/audit.ts, kept free of I/O so a fixture can prove what it flags.

type Mismatch = {
  api: string;
  field: string;
  id: string;
  ledger: string;
  scope: 'box' | 'relief';
};

/** One row of /api/agent-feed. `account`, `indexedLedger` and `openedAt` are absent from older deployments. */
export type FeedBox = {
  account?: string;
  donors: number | null;
  id: string;
  indexedLedger?: number | null;
  openedAt?: number;
  paidOutXrp: string | null;
  receivedXrp: string | null;
};

type BoxFigures = { donors: number; paidOutXrp: string; receivedXrp: string };

type BoxAudit = {
  account: string | null;
  api: BoxFigures | null;
  id: string;
  ledger: BoxFigures | null;
  /** checked: compared; history_cut: the ledger history read stopped before the box opened; not_indexed: the app has
   * no totals yet; unverifiable: the feed does not say which account or range it counted. */
  status: 'checked' | 'history_cut' | 'not_indexed' | 'unverifiable';
};

export type BoxHistory = { complete: boolean; entries: ReadonlyArray<AccountTxEntry> };

const NONE = '(none)';

// The same rule the app's index applies (src/index/flows.ts summarize), over the ledgers it says it has read.
const recount = (
  {
    account,
    indexedLedger,
    openedAt,
  }: { account: string; indexedLedger: number; openedAt: number },
  entries: ReadonlyArray<AccountTxEntry>,
): BoxFigures => {
  const totals = summarize(
    openedAt,
    toFlows(account, entries).filter(
      (flow) => flow.ledger !== undefined && flow.ledger <= indexedLedger,
    ),
  );

  return {
    donors: totals.donors,
    paidOutXrp: formatXrp(BigInt(totals.paidOutDrops)),
    receivedXrp: formatXrp(BigInt(totals.receivedDrops)),
  };
};

const auditBox = (feed: FeedBox, history: BoxHistory | null) => {
  const none: Array<Mismatch> = [];

  const api =
    feed.donors === null || feed.paidOutXrp === null || feed.receivedXrp === null
      ? null
      : { donors: feed.donors, paidOutXrp: feed.paidOutXrp, receivedXrp: feed.receivedXrp };

  const audit = (status: BoxAudit['status'], ledger: BoxFigures | null = null): BoxAudit => ({
    account: feed.account ?? null,
    api,
    id: feed.id,
    ledger,
    status,
  });

  if (
    feed.account === undefined ||
    feed.openedAt === undefined ||
    feed.indexedLedger === undefined
  ) {
    return { audit: audit('unverifiable'), mismatches: none };
  }

  if (!api || !feed.indexedLedger || !history) {
    return { audit: audit('not_indexed'), mismatches: none };
  }

  const ledger = recount(
    { account: feed.account, indexedLedger: feed.indexedLedger, openedAt: feed.openedAt },
    history.entries,
  );

  if (!history.complete) {
    return { audit: audit('history_cut', ledger), mismatches: none };
  }

  const fields = ['receivedXrp', 'paidOutXrp', 'donors'] as const;

  return {
    audit: audit('checked', ledger),
    mismatches: fields.flatMap((field): Array<Mismatch> =>
      String(api[field]) === String(ledger[field])
        ? []
        : [
            {
              api: String(api[field]),
              field,
              id: feed.id,
              ledger: String(ledger[field]),
              scope: 'box',
            },
          ],
    ),
  };
};

// What the ledger decides; the display names are the app's translations and are not compared.
const GRANT_FIELDS = [
  'lockedRlusd',
  'cancelAfterUnix',
  'condition',
  'createHash',
  'donorId',
  'householdId',
  'owner',
  'settleHash',
  'status',
] as const;

/** A grant as /api/relief-ledger reports it: only the fields the ledger decides, compared as text. */
export const apiGrant = v.object({
  lockedRlusd: v.number(),
  cancelAfterUnix: v.number(),
  condition: v.nullable(v.string()),
  createHash: v.string(),
  donorId: v.string(),
  householdId: v.string(),
  id: v.string(),
  owner: v.string(),
  settleHash: v.nullable(v.string()),
  status: v.string(),
});

type ApiGrant = v.InferOutput<typeof apiGrant>;

const fieldText = (field: (typeof GRANT_FIELDS)[number], value: ApiGrant[typeof field]): string => {
  if (field === 'lockedRlusd') {
    const micro = toMicro(String(value));

    return micro === null ? String(value) : formatMicro(micro);
  }

  return String(value);
};

const compareRelief = (
  api: ReadonlyArray<ApiGrant>,
  ledger: ReadonlyArray<LedgerGrant>,
): Array<Mismatch> => {
  const claimed = new Map(api.map((grant) => [grant.id, grant]));
  const onLedger = new Set(ledger.map((grant) => grant.id));

  const differences = ledger.flatMap((grant): Array<Mismatch> => {
    const reported = claimed.get(grant.id);

    if (!reported) {
      return [{ api: NONE, field: 'grant', id: grant.id, ledger: grant.id, scope: 'relief' }];
    }

    return GRANT_FIELDS.flatMap((field) => {
      const apiValue = fieldText(field, reported[field]);
      const ledgerValue = fieldText(field, grant[field]);

      return apiValue === ledgerValue
        ? []
        : [
            {
              api: apiValue,
              field,
              id: grant.id,
              ledger: ledgerValue,
              scope: 'relief' as const,
            },
          ];
    });
  });

  const unknown = api.flatMap((grant): Array<Mismatch> =>
    onLedger.has(grant.id)
      ? []
      : [{ api: grant.id, field: 'grant', id: grant.id, ledger: NONE, scope: 'relief' }],
  );

  return [...differences, ...unknown];
};

// What /fate keeps of the box key's signature over a report (src/campaign/proofName.ts ReportProof).
export const reportProof = v.object({
  app: v.string(),
  challenge: v.string(),
  origin: v.string(),
  publicKey: v.string(),
  signature: v.string(),
});

/** One spending report as /fate lists it, with its box's account. `proof` is null on reports posted before it was kept. */
export type AuditedReport = SpendingReport & {
  account: string;
  campaignId: string;
  id: string;
  proof: v.InferOutput<typeof reportProof> | null;
};

// A report with no proof kept is named `unsigned` and is no finding: nothing says it was altered.
const auditSpendingReport = ({ account, campaignId, id, ...report }: AuditedReport) => {
  const signature = reportSignature({ ...report, campaignId }, account);

  return { campaignId, id, signature: signature === 'missing' ? 'unsigned' : signature };
};

export const auditReport = ({
  boxes,
  generatedAt,
  network,
  relief,
  reports,
  url,
}: {
  boxes: ReadonlyArray<{ feed: FeedBox; history: BoxHistory | null }>;
  generatedAt: string;
  network: string;
  relief: {
    api: ReadonlyArray<ApiGrant>;
    /** The published damage-oracle attestation text: a tiered grant's amount is recomputed from it. Null: none read. */
    attestation: string | null;
    ledger: ReadonlyArray<LedgerGrant>;
  };
  reports: ReadonlyArray<AuditedReport>;
  url: string;
}) => {
  const boxResults = boxes.map(({ feed, history }) => auditBox(feed, history));
  const reportResults = reports.map(auditSpendingReport);
  // The public rules re-run on each escrow the ledger holds, as the relief page's "verify" does.
  const rules = relief.ledger.map((grant) => {
    const { checks, verdict } = verifyGrant(grant, relief.attestation);

    return {
      failed: checks.filter((check) => !check.ok) satisfies Array<VerifyCheck>,
      id: grant.id,
      verdict,
    };
  });

  const mismatches = [
    ...boxResults.flatMap(({ mismatches }) => mismatches),
    ...compareRelief(relief.api, relief.ledger),
  ];

  const diverged = rules.filter(({ verdict }) => verdict === 'DIVERGED').map(({ id }) => id);
  const audits = boxResults.map(({ audit }) => audit);
  const forged = reportResults.some(({ signature }) => signature === 'failed');

  // A box that could not be recounted is no evidence either way: the report says so instead of CLEAN.
  const unchecked = audits.some(
    ({ status }) =>
      status === 'history_cut' || status === 'unverifiable' || status === 'not_indexed',
  );

  return {
    boxes: audits,
    diverged,
    generatedAt,
    mismatches,
    network,
    relief: { grants: relief.ledger.length, rules },
    reports: reportResults,
    url,
    verdict:
      mismatches.length > 0 || diverged.length > 0 || forged
        ? 'FINDINGS'
        : unchecked
          ? 'PARTIAL'
          : 'CLEAN',
  };
};

export const auditSignatureSchema = v.object({
  address: v.string(),
  digest: v.string(),
  publicKey: v.string(),
  signature: v.string(),
});

type AuditSignature = v.InferOutput<typeof auditSignatureSchema>;

// Lowercase, as sha256sum and shasum print it, so `shasum -a 256 -c audit.json.sha256` checks the file too.
const digestOf = (text: string) => bytesToHex(sha256(utf8(text))).toLowerCase();

export const signAuditReport = (text: string, wallet: Wallet): AuditSignature => {
  const digest = digestOf(text);

  return {
    address: wallet.address,
    digest,
    publicKey: wallet.publicKey,
    signature: wallet.signMessage(utf8(digest)),
  };
};

export const verifyAuditReport = (
  text: string,
  signed: AuditSignature,
):
  | { digest: string; ok: true; signer: string }
  | { digest: string; ok: false; reason: 'changed' | 'signature' } => {
  const digest = digestOf(text);

  const signer = verifyMessage({
    message: signed.digest,
    publicKey: signed.publicKey,
    signature: signed.signature,
  });

  if (digest !== signed.digest) {
    return { digest, ok: false, reason: 'changed' };
  }

  if (signer !== signed.address) {
    return { digest, ok: false, reason: 'signature' };
  }

  return { digest, ok: true, signer };
};
