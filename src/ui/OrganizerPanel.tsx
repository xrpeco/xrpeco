import type { Campaign } from '../fate/server.ts';
import { siteHost } from '../xrpl/issuerDid.ts';
import type { LedgerRead } from '../xrpl/useLedger.ts';
import { voucherProgramLink } from '../xrpl/voucher.ts';
import { DelegatesEditor } from './Delegation.tsx';
import LedgerState from './LedgerState.tsx';
import { FundVoucherIssuer } from './organizer/FundVoucherIssuer.tsx';
import {
  AllowHolder,
  Distribute,
  IssueCredential,
  IssueProgramVoucher,
} from './organizer/OrganizerIssue.tsx';
import {
  ApproveRedemption,
  ClawbackVoucher,
  Redeem,
  ReturnExpired,
  WithdrawEndedHolders,
} from './organizer/OrganizerManage.tsx';

export function VoucherProgramControls({
  account,
  redeem,
  siteHosts,
  voucher,
}: {
  account: string;
  /** A shop's signed redemption request from `/vouchers/redeem`, waiting for this issuer's approval. */
  redeem: string | null;
  /** `siteHostsOf(AUTH_ORIGINS)` from the page loader: the link written to the ledger names the first. */
  siteHosts: ReadonlyArray<string>;
  voucher: LedgerRead<string | null> & { reload: () => void };
}) {
  const link =
    typeof window === 'undefined'
      ? ''
      : voucherProgramLink(siteHost(siteHosts, window.location.host), account);

  return (
    <div className="grid gap-6 md:grid-cols-2">
      <LedgerState read={voucher} rows={2}>
        {(voucherId) =>
          voucherId ? (
            <>
              {redeem ? (
                <div className="md:col-span-2">
                  <ApproveRedemption account={account} blob={redeem} voucherId={voucherId} />
                </div>
              ) : null}
              <AllowHolder account={account} voucherId={voucherId} />
              <Distribute account={account} voucherId={voucherId} />
              <Redeem account={account} voucherId={voucherId} />
              <ClawbackVoucher account={account} voucherId={voucherId} />
              <ReturnExpired account={account} voucherId={voucherId} />
              <WithdrawEndedHolders account={account} voucherId={voucherId} />
            </>
          ) : (
            <IssueProgramVoucher
              account={account}
              onIssued={voucher.reload}
              siteHosts={siteHosts}
            />
          )
        }
      </LedgerState>
      <IssueCredential account={account} link={link} />
    </div>
  );
}

export default function OrganizerPanel({
  campaign,
  siteHosts,
  voucher,
}: {
  campaign: Pick<Campaign, 'account' | 'id' | 'title'>;
  /** `siteHostsOf(AUTH_ORIGINS)` from the page loader: links written to the ledger name the first. */
  siteHosts: ReadonlyArray<string>;
  voucher: LedgerRead<string | null> & { reload: () => void };
}) {
  return (
    <div className="grid gap-6 md:grid-cols-2">
      <LedgerState read={voucher} rows={2}>
        {(voucherId) =>
          voucherId ? (
            <>
              <div className="md:col-span-2">
                <p className="alert alert-soft text-xs alert-info">
                  <fbt desc="Organizer: legacy box-coupled voucher notice">
                    This box holds an existing MPT voucher issuance. New voucher programs are issued
                    from a dedicated account on /vouchers.
                  </fbt>
                </p>
              </div>
              <Distribute account={campaign.account} voucherId={voucherId} />
              <Redeem account={campaign.account} voucherId={voucherId} />
              <ClawbackVoucher account={campaign.account} voucherId={voucherId} />
              <ReturnExpired account={campaign.account} voucherId={voucherId} />
              <WithdrawEndedHolders account={campaign.account} voucherId={voucherId} />
              <IssueCredential
                account={campaign.account}
                link={
                  typeof window === 'undefined'
                    ? ''
                    : `${siteHost(siteHosts, window.location.host)}/c/${campaign.id}`
                }
              />
            </>
          ) : (
            <FundVoucherIssuer account={campaign.account} campaignId={campaign.id} />
          )
        }
      </LedgerState>
      <DelegatesEditor
        account={campaign.account}
        title={
          <fbt desc="Organizer: staff delegation heading">Staff who may pay from this box</fbt>
        }
      />
    </div>
  );
}
