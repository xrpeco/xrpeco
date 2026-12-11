import type { AppArt } from '../lib/art.ts';
import cx from '../lib/cx.tsx';

// Decorative: the text beside it says the same thing, so the alt is empty, which also keeps a missing file (a
// checkout that never ran `vp run art`) from showing a broken-image mark. The white tile keeps the black outlines
// readable on the dark theme.
export default function Illustration({ className, name }: { className?: string; name: AppArt }) {
  return (
    <img
      alt=""
      aria-hidden
      className={cx('size-20 shrink-0 rounded-box bg-white object-contain p-1.5', className)}
      decoding="async"
      height={240}
      loading="lazy"
      src={`/art/${name}.png`}
      width={240}
    />
  );
}
