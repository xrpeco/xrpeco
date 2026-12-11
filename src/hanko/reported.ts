import { parseSenbazuruLink } from '../campaign/senbazuru.ts';
import { CREDENTIALS, type Credential } from '../xrpl/credential.ts';

/** What a donor's stamp shows once the box they gave to holds its thank-you crane. */
export type Reported = { donors: number | null; reportTx: string | null };

/**
 * Whether `box` holds a verified thank-you crane: the credential xrpeco's `verifier` issued to the box's own account,
 * accepted by the box, not expired, and naming this same box in its URI. A credential from anyone else, to anyone else
 * (including the donor-held ones an earlier version issued) or for another box earns the stamp nothing.
 */
export const reportedBox = (
  box: { account: string; id: string },
  credential: Credential | null,
  verifier: string,
): Reported | null => {
  const named = credential?.link ? parseSenbazuruLink(credential.link) : null;

  return credential !== null &&
    named?.campaignId === box.id &&
    credential.CredentialType === CREDENTIALS.SENBAZURU &&
    credential.accepted &&
    !credential.expired &&
    credential.Issuer === verifier &&
    credential.Subject === box.account
    ? { donors: named.donors, reportTx: named.reportTx }
    : null;
};
