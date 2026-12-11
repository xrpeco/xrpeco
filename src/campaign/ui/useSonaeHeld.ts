import { escrowDrops, readEscrows } from '../../xrpl/escrow.ts';
import { useClient, useNetwork } from '../../xrpl/network.ts';
import { escrowMicro, isFundAmount, rlusdIssuer } from '../../xrpl/rlusd.ts';
import useLedger from '../../xrpl/useLedger.ts';

/**
 * The pledges a 備え box holds in escrow, read from the ledger: escrows to the box under its condition. A pledge box
 * receives no gifts until it is released, so this, not the gift tally, is what it has collected. XRP and RLUSD stay
 * apart. No read without a condition.
 */
export default function useSonaeHeld(account: string, condition: string | null) {
  const client = useClient();
  const issuer = rlusdIssuer(useNetwork().key);

  const escrows = useLedger(
    condition
      ? () =>
          readEscrows(
            client,
            account,
            (escrow) => escrow.Condition === condition && isFundAmount(escrow.Amount, issuer),
          )
      : null,
    `${account}:${condition}:${issuer}`,
  );

  const held = escrows.status === 'ready' ? escrows.data : [];

  return {
    escrows,
    held,
    micro: issuer ? held.reduce((sum, escrow) => sum + escrowMicro(escrow.Amount, issuer), 0n) : 0n,
    xrp: held.reduce((sum, escrow) => sum + escrowDrops(escrow.Amount), 0n),
  };
}
