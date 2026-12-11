import { Link } from '@void/react';
import { fbs, useLocaleContext } from 'fbtee';
import { Download, ExternalLink, RefreshCw, Sparkles } from 'lucide-react';
import { type SVGProps, useRef, useState } from 'react';
import { fetch } from 'void/client';
import type { KiganRecord } from '../campaign/kigan.ts';
import { type Crane as HankoCrane, type Stamp, stampStatesOf } from '../hanko/hanko.ts';
import type { Reported } from '../hanko/reported.ts';
import { bookDate, type Seal, sealOf } from '../hanko/seal.ts';
import { prefectureName } from '../lib/prefectures.ts';
import useTask from '../lib/useTask.ts';
import {
  awaitStampUri,
  type HankoStampNft,
  mintHankoStampTx,
  modifyHankoStampTx,
  type StampAction,
} from '../xrpl/hankoNft.ts';
import { formatXrp } from '../xrpl/network.ts';
import { formatMicro } from '../xrpl/rlusd.ts';
import { useSend } from '../xrpl/send.ts';
import { AsyncButton } from './Button.tsx';
import { ECO_PATH } from './EcoMark.tsx';
import ErrorText from './ErrorText.tsx';
import { Crane, craneColor, KiganBadge } from './Senbazuru.tsx';

// Literal colours, not theme variables: the page is paper in both themes, and a saved PNG cannot read CSS.
export const PAPER = '#fbf5e6';
const PAPER_EDGE = '#f3e9d2';
const INK = '#1c1917';
export const SHU = '#b91c1c';
const GOLD = '#c9a23f';
const BRUSH = "'Hiragino Mincho ProN', 'Yu Mincho', 'Noto Serif JP', serif";

// A page has room for a short row; the count above still says how many there are.
const CRANES_SHOWN = 12;

// Two vertical columns of ten fit the page; longer titles end in an ellipsis.
const COLUMN = 10;

const graphemes = new Intl.Segmenter();

const columns = (title: string) => {
  const chars = Array.from(graphemes.segment(title), ({ segment }) => segment);
  const kept = chars.length > COLUMN * 2 ? [...chars.slice(0, COLUMN * 2 - 1), '…'] : chars;

  return kept.length > COLUMN
    ? [kept.slice(0, COLUMN), kept.slice(COLUMN)].map((column) => column.join(''))
    : [kept.join('')];
};

type Stroke = Pick<
  SVGProps<SVGCircleElement>,
  'fill' | 'stroke' | 'strokeDasharray' | 'strokeWidth'
>;

const Rim = ({ outline, size, ...stroke }: Stroke & { outline: Seal['outline']; size: number }) =>
  outline === 'round' ? (
    <circle r={size} {...stroke} />
  ) : (
    <rect
      height={size * 2}
      rx={outline === 'rounded' ? size * 0.35 : size * 0.06}
      width={size * 2}
      x={-size}
      y={-size}
      {...stroke}
    />
  );

/** A vermilion seal drawn at the origin, about 120 units across. */
const SealMark = ({ seal }: { seal: Seal }) => {
  const { border, glyph, inverse, outline, pattern } = seal;
  const [ink, ground] = inverse ? [PAPER, SHU] : [SHU, 'none'];
  const outer = border === 'thick' ? 9 : 5;

  return (
    <g>
      <Rim fill={ground} outline={outline} size={58} stroke={SHU} strokeWidth={outer} />
      {border === 'double' ? (
        <Rim fill="none" outline={outline} size={49} stroke={ink} strokeWidth={2} />
      ) : null}
      {pattern === 'ring' ? (
        <Rim
          fill="none"
          outline={outline}
          size={40}
          stroke={ink}
          strokeDasharray="3 4"
          strokeWidth={1.5}
        />
      ) : null}
      {pattern === 'dots'
        ? [-1, 1].flatMap((x) =>
            [-1, 1].map((y) => (
              <circle cx={x * 34} cy={y * 34} fill={ink} key={`${x}${y}`} r={3.5} />
            )),
          )
        : null}
      {pattern === 'eco' ? (
        <path
          d={ECO_PATH}
          fill={ink}
          fillRule="evenodd"
          opacity={0.2}
          transform="scale(0.55) translate(-80 -80)"
        />
      ) : null}
      <text
        dominantBaseline="central"
        fill={ink}
        fontFamily={BRUSH}
        fontSize={62}
        fontWeight={700}
        textAnchor="middle"
      >
        {glyph}
      </text>
    </g>
  );
};

const save = (svg: SVGSVGElement, name: string) => {
  const image = new Image();

  // Revoked on the image's load or error.
  // react-doctor-disable-next-line react-doctor/no-create-object-url-without-revoke
  const url = URL.createObjectURL(
    new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml' }),
  );

  image.addEventListener('error', () => URL.revokeObjectURL(url));
  image.addEventListener('load', () => {
    const canvas = document.createElement('canvas');
    canvas.width = 600;
    canvas.height = 900;
    const context = canvas.getContext('2d');
    URL.revokeObjectURL(url);

    if (!context) {
      return;
    }

    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    canvas.toBlob((blob) => {
      if (!blob) {
        return;
      }

      const link = document.createElement('a');
      link.download = `hanko-${name}.png`;
      // Revoked by the setTimeout below.
      // react-doctor-disable-next-line react-doctor/no-create-object-url-without-revoke
      link.href = URL.createObjectURL(blob);
      link.click();
      // Revoking in the same task can cancel the download before it starts (older Safari).
      setTimeout(() => URL.revokeObjectURL(link.href), 0);
    }, 'image/png');
  });
  image.src = url;
};

/** Separate currency formatter: XRP and RLUSD are never added together. */
const formatAmounts = (drops: bigint, micro: bigint) => {
  const parts: Array<string> = [];

  if (drops > 0n) {
    parts.push(`${formatXrp(drops)} XRP`);
  }

  if (micro > 0n) {
    parts.push(`${formatMicro(micro)} RLUSD`);
  }

  return parts.length > 0 ? parts.join(' · ') : '0 XRP';
};

const craneAmount = (crane: HankoCrane) =>
  crane.currency === 'RLUSD' || (crane.micro ?? 0n) > 0n
    ? `${formatMicro(crane.micro ?? 0n)} RLUSD`
    : `${formatXrp(crane.drops)} XRP`;

export type StampNftControl = {
  action: StampAction;
  address: string;
  boxId: string;
  metadataUrl: string | null;
  nft: HankoStampNft | null;
  onUpdated: () => void;
};

export const StampNftActions = ({ control }: { control: StampNftControl }) => {
  const { action, address, boxId, metadataUrl, nft, onUpdated } = control;
  const { client, send } = useSend();
  const task = useTask();
  const [lastHash, setLastHash] = useState<string | null>(null);

  // The server pins the stamp it counts from the ledger; its CID is known only after the pin, so it comes before the
  // transaction that writes it.
  const mintOrModify = () =>
    task.run(async () => {
      const { uri } = await fetch('/api/hanko-nft', {
        body: { address, box: boxId },
        method: 'POST',
      });
      const tx = nft
        ? modifyHankoStampTx({ account: address, tokenId: nft.tokenId, uri })
        : mintHankoStampTx({ account: address, uri });

      const result = await send(tx);

      setLastHash(result.hash);
      await awaitStampUri(client, { account: address, tokenId: nft?.tokenId ?? null, uri });
      onUpdated();
    });

  if (!nft && action === 'none' && !lastHash) {
    return null;
  }

  return (
    <div className="flex flex-col gap-1.5 border-t border-base-300/70 pt-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        {nft ? (
          <>
            <span className="badge badge-soft badge-sm badge-secondary">
              <fbt desc="Hanko: stamp already minted as an NFT (受領済 in Japanese)">Collected</fbt>
            </span>
            <a
              className="inline-flex link items-center gap-0.5 text-base-content/70 link-hover"
              href={metadataUrl ?? undefined}
              rel="noopener noreferrer"
              target="_blank"
            >
              JSON
              <ExternalLink aria-hidden className="size-3" />
            </a>
            {action === 'update' ? (
              <AsyncButton action={mintOrModify} className="ml-auto gap-1" size="xs">
                <RefreshCw aria-hidden className="size-3" />
                <fbt desc="Hanko: update a collected stamp NFT after its on-ledger state changed (ハンコを更新 in Japanese)">
                  Update stamp
                </fbt>
              </AsyncButton>
            ) : null}
          </>
        ) : action === 'mint' && !lastHash ? (
          // Minted: the ledger read that turns this into "Collected" can lag, and a second press would mint a duplicate.
          <AsyncButton action={mintOrModify} className="gap-1" size="xs" variant="soft">
            <Sparkles aria-hidden className="size-3" />
            <fbt desc="Hanko: button to mint one donation-box stamp as an NFT (ハンコをもらう in Japanese)">
              Get this stamp
            </fbt>
          </AsyncButton>
        ) : null}
      </div>
      {lastHash ? (
        <p className="text-[0.7rem] text-success" role="status">
          <fbt desc="Hanko: NFT transaction recorded, followed by its hash">Recorded on-chain:</fbt>{' '}
          <Link className="link font-mono" href={`/tx/${lastHash}`}>
            {`${lastHash.slice(0, 10)}…`}
          </Link>
        </p>
      ) : null}
      <ErrorText error={task.error} />
    </div>
  );
};

export default function HankoStamp({
  className = 'flex min-w-0 flex-col gap-2',
  kigan = null,
  nftControl = null,
  stamp,
  reported = null,
}: {
  className?: string;
  kigan?: KiganRecord | null;
  nftControl?: StampNftControl | null;
  stamp: Stamp;
  reported?: Reported | null;
}) {
  const { locale } = useLocaleContext();
  const page = useRef<SVGSVGElement>(null);
  const { campaign, cranes, first } = stamp;
  const seal = sealOf(campaign.id, campaign.title);
  const title = columns(campaign.title);
  const ja = locale.startsWith('ja');
  const states = stampStatesOf(stamp);
  const activeMicro = stamp.rlusdMicro ?? 0n;
  const hasActiveTotal = stamp.drops > 0n || activeMicro > 0n;

  return (
    <li className={className}>
      <Link
        className="block overflow-hidden rounded-sm shadow-md ring-1 ring-base-300/80 transition duration-200 hover:-translate-y-0.5 hover:shadow-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary motion-reduce:transition-none motion-reduce:hover:translate-y-0"
        href={`/c/${campaign.id}`}
      >
        <svg
          aria-label={campaign.title}
          className="block h-auto w-full"
          ref={page}
          role="img"
          viewBox="0 0 300 450"
          xmlns="http://www.w3.org/2000/svg"
        >
          <defs>
            <linearGradient id={`washi-${campaign.id}`} x1="0" x2="1" y1="0" y2="1">
              <stop offset="0%" stopColor={PAPER} />
              <stop offset="100%" stopColor={PAPER_EDGE} />
            </linearGradient>
          </defs>
          <rect fill={`url(#washi-${campaign.id})`} height={450} width={300} />
          {[
            [48, 52, 2.2, 0.32],
            [244, 96, 1.8, 0.28],
            [72, 168, 1.5, 0.25],
            [232, 310, 2.4, 0.3],
            [86, 384, 1.8, 0.26],
            [256, 398, 1.4, 0.24],
            [184, 42, 1.6, 0.28],
          ].map(([cx, cy, r, op]) => (
            <circle cx={cx} cy={cy} fill={GOLD} key={`${cx}-${cy}`} opacity={op} r={r} />
          ))}
          <rect
            fill="none"
            height={422}
            opacity={0.22}
            rx={2}
            stroke={SHU}
            strokeWidth={1}
            width={268}
            x={20}
            y={14}
          />
          <rect
            fill="none"
            height={414}
            opacity={0.14}
            rx={1}
            stroke={GOLD}
            strokeWidth={0.8}
            width={260}
            x={24}
            y={18}
          />
          {/* The fold of the 蛇腹 book on each page's left edge. */}
          {[0.12, 0.06, 0.025].map((opacity, index) => (
            <rect fill={INK} height={450} key={opacity} opacity={opacity} width={5} x={index * 5} />
          ))}
          <rect fill={INK} height={450} opacity={0.04} width={2} x={298} />
          <text
            fill={INK}
            fontFamily={BRUSH}
            fontSize={14}
            letterSpacing={4}
            style={{ writingMode: 'vertical-rl' }}
            x={264}
            y={30}
          >
            {fbs(
              'Offered',
              'Hanko: label written at the top right of a stamp page (奉納 in Japanese)',
            )}
            {campaign.prefecture ? `　${prefectureName(campaign.prefecture, locale)}` : null}
          </text>
          <g opacity={0.88} transform={`translate(154 242) rotate(${seal.rotate})`}>
            <SealMark seal={seal} />
          </g>
          {title.map((column, index) => (
            <text
              fill={INK}
              fontFamily={BRUSH}
              fontSize={32}
              fontWeight={700}
              key={column}
              letterSpacing={2}
              style={{ writingMode: 'vertical-rl' }}
              x={title.length === 1 ? 154 : 176 - index * 44}
              y={54}
            >
              {column}
            </text>
          ))}
          {first.date === null ? null : (
            <text
              fill={INK}
              fontFamily={BRUSH}
              fontSize={14}
              letterSpacing={2}
              style={{ textOrientation: ja ? 'upright' : 'mixed', writingMode: 'vertical-rl' }}
              textAnchor="end"
              x={40}
              y={422}
            >
              {bookDate(first.date, locale)}
            </text>
          )}
        </svg>
      </Link>
      <div className="card border-base-300 bg-base-100 card-xs card-border">
        <div className="card-body gap-1.5 text-xs text-base-content/75">
          <div className="flex flex-wrap items-center justify-between gap-1 tabular-nums">
            <span>
              {hasActiveTotal ? (
                <fbt desc="Hanko: number of gifts and per-currency total given to one box">
                  Gifts: <fbt:param name="count">{stamp.count}</fbt:param> · Total:{' '}
                  <fbt:param name="amount">{formatAmounts(stamp.drops, activeMicro)}</fbt:param>
                </fbt>
              ) : (
                <fbt desc="Hanko: number of gifts to one box when no active amount remains">
                  Gifts: <fbt:param name="count">{stamp.count}</fbt:param>
                </fbt>
              )}
            </span>
            {kigan ? <KiganBadge className="badge-sm" record={kigan} /> : null}
            {reported ? (
              <Link
                className="badge badge-soft badge-sm badge-success"
                href={reported.reportTx ? `/tx/${reported.reportTx}` : `/c/${campaign.id}`}
              >
                <fbt desc="Hanko: the box this stamp is for reported how the money was used and the ledger confirmed it; links to the payout">
                  Report verified
                </fbt>
              </Link>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-1 tabular-nums">
            {states.arrived.count > 0 ? (
              <span className="badge badge-soft badge-sm badge-info">
                <fbt desc="Hanko stamp state: Payment gift arrived at the box (到着済 in Japanese)">
                  Arrived:{' '}
                  <fbt:param name="amount">
                    {formatAmounts(states.arrived.drops, states.arrived.micro)}
                  </fbt:param>
                </fbt>
              </span>
            ) : null}
            {states.held.count > 0 ? (
              <span className="badge badge-soft badge-sm badge-warning">
                <fbt desc="Hanko stamp state: SONAE pledge held in escrow (預かり中 in Japanese)">
                  Held:{' '}
                  <fbt:param name="amount">
                    {formatAmounts(states.held.drops, states.held.micro)}
                  </fbt:param>
                </fbt>
              </span>
            ) : null}
            {states.released.count > 0 ? (
              <span className="badge badge-soft badge-sm badge-success">
                <fbt desc="Hanko stamp state: SONAE pledge released to the box via EscrowFinish (箱へ送金済 in Japanese)">
                  Released to box:{' '}
                  <fbt:param name="amount">
                    {formatAmounts(states.released.drops, states.released.micro)}
                  </fbt:param>
                </fbt>
              </span>
            ) : null}
            {states.returned.count > 0 ? (
              <span className="badge badge-soft badge-sm badge-neutral">
                <fbt desc="Hanko stamp state: SONAE pledge returned to the donor via EscrowCancel (返還済 in Japanese)">
                  Returned:{' '}
                  <fbt:param name="amount">
                    {formatAmounts(states.returned.drops, states.returned.micro)}
                  </fbt:param>
                </fbt>
              </span>
            ) : null}
          </div>
          {nftControl ? <StampNftActions control={nftControl} /> : null}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Link className="link link-hover" href={`/c/${campaign.id}`}>
              <fbt desc="Hanko: link from a stamp page to its donation box">Open the box</fbt>
            </Link>
            <Link className="link link-hover" href={`/tx/${first.hash}`}>
              <fbt desc="Hanko: link to the receipt of the first gift to this box">
                First receipt
              </fbt>
            </Link>
            <button
              className="btn ml-auto btn-ghost btn-xs"
              onClick={() => page.current && save(page.current, campaign.id)}
              type="button"
            >
              <Download aria-hidden className="size-3.5" />
              <fbt desc="Hanko: button that saves one stamp page as a picture">Save image</fbt>
            </button>
          </div>
          <ol
            tabIndex={0}
            aria-label={fbs(
              ['Your cranes for this box: ', fbs.param('count', cranes.length)],
              'Hanko: list of the donor’s own cranes for one box',
            )}
            className="flex flex-wrap items-center gap-0.5"
          >
            {cranes.slice(0, CRANES_SHOWN).map((crane) => {
              const tip = `${craneAmount(crane)}${crane.date === null ? '' : ` · ${bookDate(crane.date, locale)}`}`;

              return (
                <li className="tooltip" data-tip={tip} key={crane.hash}>
                  <Link
                    aria-label={tip}
                    className="block rounded-selector p-0.5 hover:bg-base-200 focus-visible:outline-2 focus-visible:outline-primary"
                    href={`/tx/${crane.hash}`}
                  >
                    <Crane className="h-3 w-4" color={craneColor(crane.hash)} />
                  </Link>
                </li>
              );
            })}
            {cranes.length > CRANES_SHOWN ? (
              <li className="tabular-nums">+{cranes.length - CRANES_SHOWN}</li>
            ) : null}
          </ol>
        </div>
      </div>
    </li>
  );
}
