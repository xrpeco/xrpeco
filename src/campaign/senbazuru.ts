import * as v from 'valibot';
import type { TxJson } from 'xrp-dev/codec';
import { CREDENTIALS, credentialAcceptTx, credentialCreateTx } from '../xrpl/credential.ts';
import { txHash } from '../xrpl/schemas.ts';

// 千羽鶴: the donation box receives it. xrpeco's verifier account reads the ledger again and, only when the box's spending
// report rests on a payout the ledger shows leaving the box, issues an ECO_SENBAZURU Credential to the box account. The
// box accepts it with its own passkey. The box's word alone never earns one. The donors' side of the same story is the
// 判子帳 (src/hanko): a stamp for a box that holds this credential is marked as reported.

/** What the ledger confirmed about a box when the credential was issued. */
export type SenbazuruReport = {
  /** How many different accounts gave to the box (the credential's 羽数: one crane per donor). */
  donors: number;
  /** A payout the box's report cites that the ledger shows leaving the box. */
  tx: string;
};

/**
 * The URI says which box the credential is for, which payout its report rests on and how many donors gave, so anyone
 * can follow it from the credential to the receipt. Credentials from before the report was named carry the box alone.
 */
export const senbazuruLink = (campaignId: string, report?: SenbazuruReport) =>
  report === undefined
    ? `xrp.eco/senbazuru/v1/${campaignId}`
    : `xrp.eco/senbazuru/v1/${campaignId}/${report.tx.toUpperCase()}/${report.donors}`;

/** The box, payout and donor count a credential's URI names; null for any other URI. */
export const parseSenbazuruLink = (
  link: string,
): { campaignId: string; donors: number | null; reportTx: string | null } | null => {
  const found =
    /^xrp\.eco\/senbazuru\/v1\/([\w-]{1,40})(?:\/([0-9A-Fa-f]{64})(?:\/(\d{1,9}))?)?$/.exec(link);

  return found
    ? {
        campaignId: found[1],
        donors: found[3] === undefined ? null : Number(found[3]),
        reportTx: found[2]?.toUpperCase() ?? null,
      }
    : null;
};

/**
 * The first payout a report cites that the ledger shows leaving the box (`paidOut`: hashes of the box's validated
 * outgoing flows, XRP or RLUSD). A report that cites none, or only payments that never left the box, is not verified:
 * its words alone do not earn a thank-you.
 */
export const verifiedReportTx = (
  reports: ReadonlyArray<{ txHashes: ReadonlyArray<string> }>,
  paidOut: ReadonlySet<string>,
): string | null =>
  reports
    .flatMap((report) => report.txHashes)
    .map((hash) => hash.toUpperCase())
    .find((hash) => v.is(txHash, hash) && paidOut.has(hash)) ?? null;

/** The verifier's CredentialCreate: issuer is xrpeco's verifier, subject the box's own account. */
export const senbazuruCreateTx = ({
  campaignId,
  report,
  subject,
  verifier,
}: {
  campaignId: string;
  report: SenbazuruReport;
  /** The box's account. */
  subject: string;
  verifier: string;
}): TxJson =>
  credentialCreateTx({
    issuer: verifier,
    kind: 'SENBAZURU',
    link: senbazuruLink(campaignId, report),
    subject,
  });

/** The box's side. The ledger holds the reserve on the box's account once this succeeds. */
export const senbazuruAcceptTx = ({
  subject,
  verifier,
}: {
  subject: string;
  verifier: string;
}): TxJson => credentialAcceptTx({ issuer: verifier, subject, type: CREDENTIALS.SENBAZURU });
