import { verifyLogin } from 'xrp-dev/auth';
import type { RpcClient } from 'xrp-dev/client';
import { isMissing } from '../xrpl/account.ts';
import { readControl } from '../xrpl/control.ts';

// The master key no longer speaks for an account that disabled it (a leaked key is the usual reason). An account the
// ledger has never seen has no flags yet, so its master key still counts.
const masterDisabled = async (client: RpcClient, account: string) =>
  readControl(client, account).then(
    (control) => !control.master,
    (error: unknown) => {
      if (error instanceof Error && isMissing(error)) {
        return false;
      }

      throw error;
    },
  );

/**
 * True when `account`'s own key signed this unused challenge; a valid signature by any other key is not enough. The
 * ledger must also still let that key act for the account.
 */
export const provesAccount = async (
  secret: string,
  { account, ...login }: Parameters<typeof verifyLogin>[1] & { account: string },
  client: RpcClient,
) => {
  const proof = await verifyLogin(secret, login);

  if ('code' in proof || proof.address !== account) {
    return false;
  }

  return !(await masterDisabled(client, account));
};
