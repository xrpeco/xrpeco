// Same geometry as `public/icon.svg`, in its viewBox 14..146.
export const ECO_PATH =
  'M26 14H134A12 12 0 0 1 146 26V134A12 12 0 0 1 134 146H26A12 12 0 0 1 14 134V26A12 12 0 0 1 26 14ZM64 26H77L68 41H55ZM26 41H134V134H107V126H125V50H35V134H26ZM46 60H114V120H46ZM55 69V111H105V69ZM63 77H97V103H63ZM71 85V95H89V85Z';

/**
 * 回向 (えこう) as a square hanko: 向 whose inner 口 is drawn as 回, cut out so the page shows through.
 * Drawn in `currentColor` (set `text-secondary` for the vermilion).
 */
export default function EcoMark({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden
      className={className}
      viewBox="14 14 132 132"
      xmlns="http://www.w3.org/2000/svg"
    >
      <path d={ECO_PATH} fill="currentColor" fillRule="evenodd" />
    </svg>
  );
}
