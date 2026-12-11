import { voucherMetadataHex } from '../voucher.ts';

/** XLS-89 metadata for a box's voucher. The link is what `campaignVoucher` finds it by. */
export const voucherMetadata = ({
  expiresAtRipple,
  link,
  title,
}: {
  expiresAtRipple?: number;
  link: string;
  title: string;
}) =>
  voucherMetadataHex({
    description: 'Disaster relief voucher, handed out by the box to the recipients it chose.',
    expiresAtRipple,
    link,
    linkLabel: 'Donation box',
    title,
  });
