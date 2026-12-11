import { useMemo } from 'react';
import { qrSvg } from './qrSvg.ts';

// An image element keeps the SVG out of the DOM, so text from the ledger can never become markup.
// The white tile is fixed on purpose: scanners need dark modules on a light ground in every theme.
export default function QrCode({
  brand = false,
  label,
  text,
}: {
  /** Put the 回 mark on a white tile in the centre (a paper voucher); the code then uses error correction H. */
  brand?: boolean;
  label: string;
  text: string;
}) {
  const src = useMemo(
    () => `data:image/svg+xml,${encodeURIComponent(qrSvg(text, { brand }))}`,
    [brand, text],
  );

  return (
    <img
      alt={label}
      className="aspect-square w-full max-w-sm rounded-box bg-white object-contain p-2"
      height={384}
      src={src}
      width={384}
    />
  );
}
