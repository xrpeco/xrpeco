// Returns the drops to send, or null when the pay-on-behalf form must not submit: no valid amount,
// more than the account can cover, no destination, or a destination the rules reject.
export const payableDrops = ({
  available,
  drops,
  hasProblem,
  to,
}: {
  available: bigint;
  drops: bigint | null;
  hasProblem: boolean;
  to: string;
}): bigint | null => {
  // Zero is rejected too: the form treats an empty or zero amount the same way.
  if (drops === null || drops === 0n || drops > available || !to || hasProblem) {
    return null;
  }

  return drops;
};
