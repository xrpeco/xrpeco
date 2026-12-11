import { Link } from '@void/react';
import type { BookCampaign, Crane } from '../../hanko/hanko.ts';
import HankoStamp from '../../ui/HankoStamp.tsx';
import type { Flow } from '../../xrpl/ledger.ts';
import { stampOf } from '../donation.ts';

// The visitor's own gifts among the box's gifts fill the hanko stamp shown after a gift.
export default function DonateResult({
  campaign,
  donated,
  donor,
  gifts,
  rlusdReceipt,
}: {
  campaign: BookCampaign;
  donated: Crane | null;
  donor: string;
  gifts: ReadonlyArray<Flow>;
  rlusdReceipt: string | null;
}) {
  return (
    <>
      {donated ? (
        <div
          aria-live="polite"
          className="alert flex flex-wrap items-start gap-4 alert-soft alert-success"
        >
          <ul className="w-28 shrink-0">
            <HankoStamp
              stamp={stampOf(
                campaign,
                gifts.filter((gift) => gift.counterparty === donor),
                donated,
              )}
            />
          </ul>
          <div className="flex min-w-0 flex-1 basis-40 flex-col gap-2 text-sm">
            <p className="font-medium">
              <fbt desc="Donate: thank-you line after a gift; the crane is the thousand-cranes picture on the box">
                Thank you. Your gift arrived and is recorded on the ledger. (One crane was added to
                the thousand cranes.)
              </fbt>
            </p>
            <Link className="link" href={`/tx/${donated.hash}`}>
              <fbt desc="Donate: receipt link after a gift">View receipt</fbt>
            </Link>
            <Link className="link" href={`/c/${campaign.id}?tx=${donated.hash}#your-gift`}>
              <fbt desc="Donate: link after a gift to the money flow with this gift selected">
                See your gift in the money flow
              </fbt>
            </Link>
            <Link className="link" href="/hanko">
              <fbt desc="Donate: link to the hankocho stamp book after a gift stamped it">
                Stamped in your stamp book
              </fbt>
            </Link>
          </div>
        </div>
      ) : null}
      {rlusdReceipt ? (
        <div
          aria-live="polite"
          className="alert flex flex-col items-start gap-1 alert-soft text-sm alert-success"
        >
          <p className="font-medium">
            <fbt desc="Donate: thank-you line after an RLUSD gift">
              Thank you. Your RLUSD gift is on the ledger.
            </fbt>
          </p>
          <Link className="link" href={`/tx/${rlusdReceipt}`}>
            <fbt desc="Donate: receipt link after a gift">View receipt</fbt>
          </Link>
        </div>
      ) : null}
    </>
  );
}
