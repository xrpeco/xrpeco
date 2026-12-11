import { Link } from '@void/react';
import { fbs } from 'fbtee';
import { useState } from 'react';
import useTask from '../../lib/useTask.ts';
import { parseXrp } from '../../xrpl/network.ts';
import { parseXrplAddress } from '../../xrpl/schemas.ts';
import { useSend } from '../../xrpl/send.ts';
import { fundVoucherIssuerTx } from '../../xrpl/voucher.ts';
import { Button, buttonClasses } from '../Button.tsx';
import ErrorText from '../ErrorText.tsx';
import Input from '../Input.tsx';

export const FundVoucherIssuer = ({
  account,
  campaignId,
}: {
  account: string;
  campaignId: string;
}) => {
  const { send } = useSend();
  const { error, pending, run } = useTask();
  const [issuer, setIssuer] = useState('');
  const [xrp, setXrp] = useState('');
  const [note, setNote] = useState('');
  const [fundedHash, setFundedHash] = useState<string | null>(null);
  const parsedIssuer = parseXrplAddress(issuer);
  const drops = parseXrp(xrp);
  const sameAccount = parsedIssuer?.address === account;

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();

        if (!parsedIssuer || !drops || sameAccount) {
          return;
        }

        run(async () => {
          setFundedHash(null);
          const { hash } = await send(
            fundVoucherIssuerTx({
              boxAccount: account,
              campaignId,
              drops,
              note,
              voucherIssuer: parsedIssuer.address,
            }),
          );
          setFundedHash(hash);
          setXrp('');
          setNote('');
        });
      }}
    >
      <h3 className="font-semibold">
        <fbt desc="Organizer: separated MPT voucher program heading">
          MPT Vouchers (Separate Account)
        </fbt>
      </h3>
      <p className="text-xs text-base-content/70">
        <fbt desc="Organizer: why MPT vouchers are issued on a separate account">
          MPT vouchers are issued from a dedicated voucher account so donation accounting, legal
          boundaries, and Clawback authority stay cleanly separated from this donation box.
        </fbt>
      </p>
      <div>
        <Link className={buttonClasses({ size: 'sm', variant: 'outline' })} href="/vouchers">
          <fbt desc="Organizer: open standalone voucher program page">Open Voucher Program</fbt>
        </Link>
      </div>
      <Input
        aria-label={fbs('Voucher issuer address', 'Organizer: separate voucher issuer address')}
        autoCapitalize="off"
        autoCorrect="off"
        className="font-mono"
        onChange={(e) => setIssuer(e.target.value)}
        placeholder="r…"
        spellCheck={false}
        value={issuer}
      />
      <Input
        aria-label={fbs('XRP to transfer for redemption reserve', 'Organizer: voucher funding XRP')}
        inputMode="decimal"
        onChange={(e) => setXrp(e.target.value)}
        placeholder="10"
        value={xrp}
      />
      <Input
        aria-label={fbs('Purpose note (optional)', 'Organizer: voucher funding note')}
        maxLength={120}
        onChange={(e) => setNote(e.target.value)}
        placeholder={fbs(
          'e.g. Meal voucher pool #1',
          'Organizer: voucher funding note placeholder',
        )}
        value={note}
      />
      {sameAccount ? (
        <p className="text-xs text-error" role="alert">
          <fbt desc="Organizer: voucher issuer cannot be the same account as the donation box">
            Choose a separate XRPL account from this donation box.
          </fbt>
        </p>
      ) : null}
      <Button
        disabled={pending || !parsedIssuer || !drops || sameAccount}
        size="sm"
        type="submit"
        variant="soft"
      >
        <fbt desc="Organizer: transfer XRP from box to separate voucher issuer">
          Fund voucher issuer (on-ledger memo)
        </fbt>
      </Button>
      {fundedHash ? (
        <div
          className="alert flex flex-col items-start alert-soft text-xs alert-success"
          role="status"
        >
          <p>
            <fbt desc="Organizer: funding transfer sent">
              Funding sent with a voucher-fund memo. Donors can trace it on the ledger.
            </fbt>
          </p>
          <p>
            <fbt desc="Organizer: when the issuer's voucher counts as this box's voucher">
              The issuer&apos;s voucher shows as this box&apos;s voucher once its issuance names
              this box (/c/<fbt:param name="box">{campaignId}</fbt:param>) as well.
            </fbt>
          </p>
          {parsedIssuer ? (
            <Link className="link" href={`/vouchers?issuer=${parsedIssuer.address}`}>
              <fbt desc="Organizer: open the funded issuer's voucher program page">
                Open the issuer&apos;s voucher page
              </fbt>
            </Link>
          ) : null}
        </div>
      ) : null}
      <ErrorText error={error} />
    </form>
  );
};

/** Full MPT voucher management for a dedicated voucher issuer account on `/vouchers`. */
