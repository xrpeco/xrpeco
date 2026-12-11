import type { GrantState } from './engine.ts';

type EscrowRowAction =
  | 'proxy-claim'
  | 'claim'
  | 'fetch-code'
  | 'return'
  | 'connect-wallet'
  | 'view-tx';

// Which button an escrow row shows. Order matters: a proxy-eligible household gets the proxy claim
// before the plain claim. Every closed escrow has the transaction that closed it, so it always links there.
export function escrowRowAction({
  elderlyOrLowSignal,
  grant,
  hasClaimCode,
  hasWallet,
}: {
  elderlyOrLowSignal: boolean;
  grant: GrantState;
  hasClaimCode: boolean;
  hasWallet: boolean;
}): EscrowRowAction {
  if (grant.status === 'escrowed') {
    if (!hasClaimCode) {
      return 'fetch-code';
    }

    return elderlyOrLowSignal ? 'proxy-claim' : 'claim';
  }

  if (grant.status === 'expired_ready') {
    return hasWallet ? 'return' : 'connect-wallet';
  }

  return 'view-tx';
}

export type ReturnFailure = 'already-returned' | 'too-early' | 'no-xrp' | 'other';

// The engine codes a visitor's EscrowCancel can meet: the escrow is gone (tecNO_TARGET), CancelAfter has not passed on
// the ledger's clock yet (tecNO_PERMISSION), or the account cannot pay the fee (terINSUF_FEE_B / tecINSUFF_FEE when its
// XRP is gone). A wallet never funded fails before anything is signed: autofill's account_info answers actNotFound
// ("Account not found."), or the ledger answers terNO_ACCOUNT. Checked against rippled's EscrowCancel.cpp, TER.h and
// ErrorCodes.cpp.
export function returnFailure(result: string): ReturnFailure {
  if (result === 'tecNO_TARGET') {
    return 'already-returned';
  }

  if (result === 'tecNO_PERMISSION') {
    return 'too-early';
  }

  if (
    result === 'terINSUF_FEE_B' ||
    result === 'tecINSUFF_FEE' ||
    result === 'terNO_ACCOUNT' ||
    /actNotFound|Account not found/.test(result)
  ) {
    return 'no-xrp';
  }

  return 'other';
}
