type Link = { donors: number | null; reportTx: string | null };
type Report = { donors: number; tx: string };

// A named credential link carries the donor count and payout; the stamp-book report is the fallback.
export const craneReport = (named: Link | null, report: Report | null) => ({
  donors: named?.donors ?? report?.donors ?? null,
  reportTx: named?.reportTx ?? report?.tx ?? null,
});

export type CraneStage = 'held' | 'accept' | 'awaiting' | 'receive' | 'eligible' | 'none';

// Order matters: an issued credential always wins over the report that led to it.
export const craneStage = ({
  credential,
  isBox,
  report,
}: {
  credential: { accepted: boolean } | null;
  isBox: boolean;
  report: Report | null;
}): CraneStage => {
  if (credential) {
    return credential.accepted ? 'held' : isBox ? 'accept' : 'awaiting';
  }
  if (!report) {
    return 'none';
  }
  return isBox ? 'receive' : 'eligible';
};

/**
 * Issue the crane, then immediately send CredentialAccept. If accept fails after issuance, `reload` still runs so the UI switches to "Accept the crane".
 */
export const receiveCrane = async ({
  accept,
  issue,
  reload,
}: {
  accept: () => Promise<void>;
  issue: () => Promise<void>;
  reload: () => void;
}) => {
  await issue();

  try {
    await accept();
  } finally {
    reload();
  }
};
