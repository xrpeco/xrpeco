import { Link, useRouter } from '@void/react';
import { fbs, useLocaleContext } from 'fbtee';
import { useState } from 'react';
import { kiganTx, type KiganRecord } from '../campaign/kigan.ts';
import cx from '../lib/cx.tsx';
import useHydrated from '../lib/useHydrated.ts';
import useTask from '../lib/useTask.ts';
import type { Flow } from '../xrpl/ledger.ts';
import { formatXrp } from '../xrpl/network.ts';
import { useSend } from '../xrpl/send.ts';
import { Button } from './Button.tsx';
import ErrorText from './ErrorText.tsx';

// 1000 cranes in gift order, row by row. The grid reflows to the frame's width, so no thread is ever cut off.
const TOTAL = 1000;

// The saved picture is a fixed 40 × 25.
const PICTURE_COLUMNS = 40;

// Each gift of 1 XRP or more (CRANE_MIN_DROPS) folds one crane; its colour comes from the transaction hash, so the pattern is the ledger's own.
const hue = (hash: string) => Math.round((Number.parseInt(hash.slice(0, 2), 16) / 256) * 360);

// Up and down move by a whole row, which depends on how many columns the frame fits right now.
const keyStep = (key: string, columns: number) =>
  new Map([
    ['ArrowDown', columns],
    ['ArrowLeft', -1],
    ['ArrowRight', 1],
    ['ArrowUp', -columns],
    ['End', TOTAL],
    ['Home', -TOTAL],
  ]).get(key);

// Solid body, wing, neck with head, and tail: thin strokes vanish at 12px and read as grass, not birds.
const CRANE_PATH =
  'M28 50 50 38 72 50 50 60ZM39 47 62 4 61 47ZM32 50 8 20 15 19 42 46ZM8 20 1 30 13 21ZM62 47 95 22 72 54Z';

const [VIEW_X, VIEW_Y, VIEW_W, VIEW_H] = [0, 3, 96, 58];

// The crane silhouette, cropped to its own bounds so it fills the tile.
export const Crane = ({
  className = 'h-3.5 w-5',
  color,
}: {
  className?: string;
  color: string;
}) => (
  <svg
    aria-hidden
    className={cx('block', className)}
    fill={color}
    viewBox={`${VIEW_X} ${VIEW_Y} ${VIEW_W} ${VIEW_H}`}
  >
    <path d={CRANE_PATH} />
  </svg>
);

export const craneColor = (hash: string) => `oklch(70% 0.16 ${hue(hash)})`;

// The same grid drawn on a canvas, so the cranes can be saved and shared as a picture; nothing leaves the browser.
const saveCranes = (folded: number, hueAt: (index: number) => number | undefined) => {
  const [scale, gap] = [0.25, 4];
  const [w, h] = [VIEW_W * scale, VIEW_H * scale];
  const canvas = document.createElement('canvas');
  canvas.width = PICTURE_COLUMNS * (w + gap) + gap;
  canvas.height = (TOTAL / PICTURE_COLUMNS) * (h + gap) + gap;
  const context = canvas.getContext('2d');

  if (!context) {
    return;
  }

  const crane = new Path2D(CRANE_PATH);
  context.fillStyle = '#fffdf7';
  context.fillRect(0, 0, canvas.width, canvas.height);

  for (let index = 0; index < TOTAL; index++) {
    const x = gap + (index % PICTURE_COLUMNS) * (w + gap);
    const y = gap + Math.floor(index / PICTURE_COLUMNS) * (h + gap);
    context.setTransform(scale, 0, 0, scale, x - VIEW_X * scale, y - VIEW_Y * scale);
    const giftHue = hueAt(index);
    // Canvas colours: plain hsl, since CSS variables and color-mix do not reach it.
    context.fillStyle =
      index >= folded
        ? '#e7e5e4'
        : giftHue === undefined
          ? 'hsl(220 45% 62%)'
          : `hsl(${giftHue} 70% 62%)`;
    // eslint-disable-next-line unicorn/no-array-fill-with-reference-type -- the canvas's fill, not Array#fill.
    context.fill(crane);
  }

  canvas.toBlob((blob) => {
    if (!blob) {
      return;
    }

    const link = document.createElement('a');
    link.download = `senbazuru-${folded}.png`;
    // Revoked by the setTimeout below.
    // react-doctor-disable-next-line react-doctor/no-create-object-url-without-revoke
    link.href = URL.createObjectURL(blob);
    link.click();
    // Revoking in the same task can cancel the download before it starts (older Safari).
    setTimeout(() => URL.revokeObjectURL(link.href), 0);
  }, 'image/png');
};

/** The 満願 mark: the box's own record on the ledger, linked to its receipt. */
export const KiganBadge = ({
  className = '',
  record,
}: {
  className?: string;
  record: KiganRecord;
}) => {
  const hydrated = useHydrated();
  const { locale } = useLocaleContext();
  const date = record.date === null ? null : new Date(record.date);

  return (
    <Link
      className={cx('badge w-fit badge-soft badge-success', className)}
      href={`/tx/${record.hash}`}
    >
      <fbt desc="Campaign: badge for the thousand-crane record the box wrote on the ledger (満願 in Japanese)">
        Fulfilled
      </fbt>
      {/* Same rule as `LedgerTime`: UTC on the server and during hydration, then the reader's local date. */}
      {date === null
        ? null
        : ` · ${hydrated ? date.toLocaleDateString(locale) : date.toISOString().slice(0, 10)}`}
    </Link>
  );
};

/** For the box's own wallet once the thousandth crane is on the ledger: one signature writes the record. */
export const KiganRecordButton = ({
  account,
  campaign,
  cranes,
  onRecorded,
}: {
  account: string;
  campaign: string;
  cranes: ReadonlyArray<Flow>;
  onRecorded: () => void;
}) => {
  const { send } = useSend();
  const { error, pending, run } = useTask();

  return (
    <div className="flex flex-col gap-2 rounded-box border border-success/40 bg-success/10 p-3">
      <p className="text-sm">
        <fbt desc="Campaign: owner prompt to record the thousand cranes on the ledger">
          The thousandth crane is folded. Write it on the ledger from this box: one transaction that
          moves no money and lets anyone check which gifts made the thousand.
        </fbt>
      </p>
      <Button
        className="w-fit"
        disabled={pending}
        onClick={() =>
          run(async () => {
            await send(kiganTx({ account, campaign, cranes }));
            onRecorded();
          })
        }
      >
        <fbt desc="Campaign: button to record the thousand cranes on the ledger (満願を台帳に記す)">
          Record the thousand cranes
        </fbt>
      </Button>
      <ErrorText error={error} />
    </div>
  );
};

const giftTip = (gift: Flow) => {
  const amount = `${formatXrp(gift.drops)} XRP`;

  return gift.message ? `${amount} · ${gift.message}` : amount;
};

// `count` is every crane, a gift of at least CRANE_MIN_DROPS (src/campaign/stats.ts); `donations` are the loaded cranes.
// `mine` is the visitor's wallet: its cranes stand out and lead to the hanko book.
export default function Senbazuru({
  count,
  donations,
  mine = null,
}: {
  count: number;
  donations: ReadonlyArray<Flow>;
  mine?: string | null;
}) {
  const router = useRouter();
  const folded = Math.min(count, TOTAL);
  const inOrder = donations.toSorted((a, b) => (a.closedAt ?? 0) - (b.closedAt ?? 0));
  // The loaded gifts are the newest, so they are the last cranes folded; older ones are drawn without a receipt.
  const firstLinked = count - inOrder.length;

  const giftAt = (index: number) =>
    index >= firstLinked ? inOrder[index - firstLinked] : undefined;

  const lastLinked = folded - 1;
  const hasLinks = lastLinked >= Math.max(firstLinked, 0);
  const [active, setActive] = useState<number | null>(null);
  const current = active ?? lastLinked;
  // Only the loaded gifts are known by sender, so an older crane of yours is not counted here.
  const myCount = mine ? donations.filter((gift) => gift.counterparty === mine).length : 0;

  const focusCrane = (container: HTMLElement, index: number) => {
    const next = Math.min(Math.max(index, Math.max(firstLinked, 0)), lastLinked);
    setActive(next);
    container.querySelector<HTMLElement>(`[data-crane="${next}"]`)?.focus();
  };

  return (
    <figure className="flex flex-col gap-3">
      {/* One handler set for all thousand cranes: focus, arrows and clicks are delegated from here. */}
      <div
        aria-label={fbs(
          ['Thousand cranes: ', fbs.param('count', folded), ' of 1000'],
          'Campaign: thousand cranes progress label',
        )}
        className="rounded-box border border-base-300 bg-base-200/60 p-3"
        onClick={(event) => {
          // SAFETY: clicks inside this div come from its element children, so the target is an Element.
          const link = (event.target as Element).closest<HTMLAnchorElement>('a[data-crane]');

          if (!link || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
            return;
          }

          event.preventDefault();
          void router.visit(`/tx/${link.pathname.slice('/tx/'.length)}`);
        }}
        onFocus={(event) => {
          // SAFETY: focus inside this div lands on its HTML children (the crane links).
          const index = (event.target as HTMLElement).dataset.crane;

          if (index !== undefined) {
            setActive(Number(index));
          }
        }}
        onKeyDown={(event) => {
          const grid = event.currentTarget.firstElementChild;

          if (!grid) {
            return;
          }

          const columns = getComputedStyle(grid).gridTemplateColumns.split(' ').length;

          const step = keyStep(event.key, columns);

          if (step === undefined || !hasLinks) {
            return;
          }

          event.preventDefault();
          focusCrane(event.currentTarget, current + step);
        }}
        role="group"
      >
        <ol className="grid grid-cols-25 gap-x-px gap-y-0.5 sm:grid-cols-40">
          {Array.from({ length: TOTAL }, (_, index) => {
            const gift = index < folded ? giftAt(index) : undefined;

            if (!gift) {
              return (
                <li
                  aria-hidden
                  className={index < folded ? 'text-primary/60' : 'text-base-content/15'}
                  key={index}
                >
                  <Crane className="w-full" color="currentColor" />
                </li>
              );
            }

            const tip = giftTip(gift);

            return (
              <li key={index}>
                <a
                  aria-label={fbs(
                    [
                      'Crane ',
                      fbs.param('number', index + 1),
                      ': ',
                      fbs.param('gift', tip),
                      '. Open the receipt.',
                    ],
                    'Campaign: one folded crane, links to its donation receipt',
                  )}
                  className={cx(
                    'block rounded-selector transition-transform hover:scale-150 focus-visible:scale-150 focus-visible:outline-2 focus-visible:outline-primary motion-reduce:transition-none motion-reduce:hover:scale-100 motion-reduce:focus-visible:scale-100',
                    gift.counterparty === mine && 'bg-primary/25 ring-1 ring-primary',
                  )}
                  data-crane={index}
                  data-mine={gift.counterparty === mine || undefined}
                  href={`/tx/${gift.hash}`}
                  tabIndex={index === current ? 0 : -1}
                  title={tip}
                >
                  <Crane className="w-full" color={craneColor(gift.hash)} />
                </a>
              </li>
            );
          })}
        </ol>
      </div>
      {/* A crane in the grid is about 10 px wide on a phone, too small to tap: there each one is also a list row. */}
      {hasLinks ? (
        <ol
          aria-label={fbs(
            'Folded cranes and their receipts',
            'Campaign: list of the folded cranes on a phone, newest first; each row opens its donation receipt',
          )}
          className="list max-h-72 overflow-y-auto rounded-box border border-base-300 bg-base-100 sm:hidden"
        >
          {Array.from({ length: lastLinked - Math.max(firstLinked, 0) + 1 }, (_, offset) => {
            const index = lastLinked - offset;
            const gift = giftAt(index);

            return gift ? (
              <li className="list-row p-0" key={gift.hash}>
                <Link
                  className={cx(
                    'col-span-full flex min-h-11 items-center gap-3 px-3 py-2 text-sm',
                    gift.counterparty === mine && 'bg-primary/10',
                  )}
                  href={`/tx/${gift.hash}`}
                >
                  <Crane className="h-3.5 w-5 shrink-0" color={craneColor(gift.hash)} />
                  <span className="min-w-0 flex-1 truncate">
                    <fbt desc="Campaign: one row of the folded-crane list on a phone; params are the crane number and its gift amount with any message">
                      Crane <fbt:param name="number">{index + 1}</fbt:param>:{' '}
                      <fbt:param name="gift">{giftTip(gift)}</fbt:param>
                    </fbt>
                  </span>
                </Link>
              </li>
            ) : null;
          })}
        </ol>
      ) : null}
      <figcaption className="flex flex-wrap items-center gap-2 text-sm text-base-content/70">
        <fbt desc="Campaign: thousand cranes caption">
          <fbt:param name="count">{folded}</fbt:param> of 1000 cranes folded, one per gift of 1 XRP
          or more.
        </fbt>
        {hasLinks ? (
          <span>
            <fbt desc="Campaign: thousand cranes keyboard hint">
              Each crane opens its receipt; use the arrow keys to move between them.
            </fbt>
          </span>
        ) : null}
        {count >= TOTAL ? (
          <span className="badge badge-soft badge-success">
            <fbt desc="Campaign: thousand cranes complete badge">Complete</fbt>
          </span>
        ) : null}
        {myCount > 0 ? (
          <Link className="link" href="/hanko">
            {myCount === 1 ? (
              <fbt desc="Campaign: one of the visitor's own cranes is highlighted; link to their stamp book">
                1 highlighted crane is yours: see your stamp book
              </fbt>
            ) : (
              <fbt desc="Campaign: the visitor's own cranes are highlighted; link to their stamp book">
                <fbt:param name="count">{myCount}</fbt:param> highlighted cranes are yours: see your
                stamp book
              </fbt>
            )}
          </Link>
        ) : null}
        <button
          className="btn btn-ghost btn-xs max-sm:min-h-11"
          onClick={() =>
            saveCranes(folded, (index) => {
              const gift = giftAt(index);

              return gift ? hue(gift.hash) : undefined;
            })
          }
          type="button"
        >
          <fbt desc="Campaign: button that saves the thousand cranes as a PNG picture">
            Save the cranes
          </fbt>
        </button>
      </figcaption>
    </figure>
  );
}
