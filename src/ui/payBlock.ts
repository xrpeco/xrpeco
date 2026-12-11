type SignBlock = 'cap' | 'budget' | 'asset' | null;

// Which limit explains a disabled sign button. The per-payment cap is shown even before the amount parses,
// while the budget and asset messages only appear once the amount is valid.
export const signBlockReason = ({
  amountValid,
  overCap,
  overBudget,
  overAsset,
}: {
  amountValid: boolean;
  overCap: boolean;
  overBudget: boolean;
  overAsset: boolean;
}): SignBlock => {
  if (overCap) {
    return 'cap';
  }

  if (amountValid && overBudget) {
    return 'budget';
  }

  if (amountValid && overAsset) {
    return 'asset';
  }

  return null;
};
