import { loginMessage, verifyMessage } from 'xrp-dev/auth';
import { bytesToHex, sha256 } from 'xrp-dev/crypto';
import { ECO_APP } from '../xrpl/app.ts';
import { utf8 } from '../xrpl/hex.ts';

/**
 * What a box's wallet proof names (xrp-dev's login `name`): the mutation and the box. A signature for one action or
 * box is then refused for another, even within the challenge's lifetime.
 */
export const proofName = (
  action: 'create' | 'drill' | 'labelPayee' | 'postUpdate' | 'senbazuru',
  id = '',
) => `campaign.${action} ${id}`.trim();

/** A spending report's contents: what the box key signs, the server stores and anyone can check. */
export type SpendingReport = {
  body: string;
  photo: string | null;
  txHashes: ReadonlyArray<string>;
};

// The shape the server stores (trimmed body, uppercase unique hashes, uppercase photo), so the browser signs the same.
const normalized = ({ body, photo, txHashes }: SpendingReport) => [
  body.trim(),
  photo?.toUpperCase() ?? null,
  [...new Set(txHashes.map((hash) => hash.toUpperCase()))],
];

/** `campaign.postUpdate <box> <SHA-256 of the contents>`: the proof then covers the report, not only the box. */
export const reportProofName = (campaignId: string, report: SpendingReport) =>
  `${proofName('postUpdate', campaignId)} ${bytesToHex(sha256(utf8(JSON.stringify(normalized(report)))))}`;

export const signedReportMessage = ({
  app = ECO_APP,
  campaignId,
  challenge,
  origin,
  report,
}: {
  app?: string;
  campaignId: string;
  challenge: string;
  origin: string;
  report: SpendingReport;
}) => loginMessage({ app, challenge, name: reportProofName(campaignId, report), origin });

/** What is pinned for a report: its contents with the box's signature over them. */
export type SignedSpendingReport = SpendingReport & {
  app: string;
  campaignId: string;
  challenge: string;
  origin: string;
  publicKey: string;
  signature: string;
};

/** The address whose key signed these contents (compare it with the box's account), or undefined. */
export const verifySpendingReport = ({
  app,
  campaignId,
  challenge,
  origin,
  publicKey,
  signature,
  ...report
}: SignedSpendingReport) =>
  verifyMessage({
    message: signedReportMessage({ app, campaignId, challenge, origin, report }),
    publicKey,
    signature,
  });

/** What D1 keeps of a report's signature, so it can be checked and pinned again without the IPFS copy. */
export type ReportProof = Pick<
  SignedSpendingReport,
  'app' | 'challenge' | 'origin' | 'publicKey' | 'signature'
>;

// A mutable hash list, so the result is JSON that can be pinned.
export const signedReport = ({
  campaignId,
  proof,
  txHashes,
  ...report
}: SpendingReport & { campaignId: string; proof: ReportProof }): SignedSpendingReport & {
  txHashes: Array<string>;
} => ({ ...proof, ...report, campaignId, txHashes: [...txHashes] });

/** What a reader is told about one report: the box key signed it, something else did, or no proof was kept. */
export const reportSignature = (
  { proof, ...report }: SpendingReport & { campaignId: string; proof: ReportProof | null },
  box: string,
): 'checked' | 'failed' | 'missing' => {
  if (!proof) {
    return 'missing';
  }

  return verifySpendingReport(signedReport({ ...report, proof })) === box ? 'checked' : 'failed';
};
