// Apart from release.ts so a box card does not load the signing code that issues a release.

/**
 * A box card's release badge: released only when the ledger names the box. When the ledger could not be read
 * (`released` null), the database's record shows as unconfirmed, never as released.
 */
export const cardRelease = ({
  account,
  released,
  releasedInDb,
}: {
  account: string;
  released: ReadonlyArray<string> | null;
  releasedInDb: boolean;
}) =>
  released
    ? released.includes(account)
      ? ('released' as const)
      : null
    : releasedInDb
      ? ('unconfirmed' as const)
      : null;
