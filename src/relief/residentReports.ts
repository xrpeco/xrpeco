import { residenceOf } from '../identity/residence.ts';
import type { Credential } from '../xrpl/credential.ts';

/**
 * The reports a ward's tally may count: one per account, and only from an account whose residence credential
 * (ECO_JUMIN, issued by the municipality's register and accepted by the holder) names this ward. Anyone can sign a post
 * with a fresh key; only the register can say who lives where. What a report says is not judged: someone who reports
 * being safe may still have lost their home.
 */
export const residentReports = <T extends { address: string }>(
  posts: ReadonlyArray<T>,
  residence: ReadonlyArray<Pick<Credential, 'Subject' | 'accepted' | 'expired' | 'link'>>,
  wardCode: string,
): Array<T> => {
  const residents = new Set(
    residence.flatMap((credential) =>
      residenceOf(credential)?.municipality === wardCode ? [credential.Subject] : [],
    ),
  );
  const seen = new Set<string>();

  return posts.filter(
    ({ address }) => residents.has(address) && !seen.has(address) && Boolean(seen.add(address)),
  );
};
