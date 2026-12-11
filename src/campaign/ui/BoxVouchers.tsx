import { Link } from '@void/react';
import { useLocaleContext } from 'fbtee';
import Card from '../../ui/Card.tsx';
import { formatXrp, useClient } from '../../xrpl/network.ts';
import useLedger from '../../xrpl/useLedger.ts';
import { readBoxVouchers } from '../../xrpl/voucher.ts';

/** Program vouchers that count as this box's: the issuance names the box and the box itself funded the issuer (E). */
export default function BoxVouchers({ account, id }: { account: string; id: string }) {
  const client = useClient();
  const { locale } = useLocaleContext();
  const read = useLedger(() => readBoxVouchers(client, { account, id }), `${account}:${id}`);

  if (read.status !== 'ready' || read.data.vouchers.length === 0) {
    return null;
  }

  return (
    <Card
      title={
        <fbt desc="Campaign: heading of the vouchers this box funded">This box&apos;s vouchers</fbt>
      }
    >
      <ul className="flex flex-col gap-3">
        {read.data.vouchers.map((voucher) => (
          <li className="flex flex-col gap-1" key={voucher.id}>
            <Link className="link font-medium" href={`/vouchers?issuer=${voucher.issuer}`}>
              {voucher.name ?? voucher.issuer}
            </Link>
            {voucher.faceDrops === null ? null : (
              <p className="text-sm text-base-content/70">
                <fbt desc="Campaign: a voucher's face value and how many are still out">
                  <fbt:param name="face">{formatXrp(voucher.faceDrops)}</fbt:param> XRP each,{' '}
                  <fbt:param name="count">{voucher.outstanding.toLocaleString(locale)}</fbt:param>{' '}
                  still out
                </fbt>
              </p>
            )}
            {voucher.share === null ? null : (
              <p className="text-sm">
                <fbt desc="Campaign: share of outstanding vouchers the issuer can pay at face value now">
                  The issuer can pay <fbt:param name="share">{voucher.share}</fbt:param>% of them at
                  face value now (<fbt:param name="xrp">
                    {formatXrp(voucher.availableDrops)}
                  </fbt:param>{' '}
                  XRP free).
                </fbt>
              </p>
            )}
          </li>
        ))}
      </ul>
      {read.data.partial ? (
        <p className="text-xs text-base-content/70" role="status">
          <fbt desc="Campaign: the box's voucher list comes from part of its history">
            Read from part of this box&apos;s history, so an older voucher may be missing.
          </fbt>
        </p>
      ) : null}
    </Card>
  );
}
