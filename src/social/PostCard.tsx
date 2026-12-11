import { fbs, useLocaleContext } from 'fbtee';
import { AlertTriangle, CheckCircle2, ShieldAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { LatLng } from '../geo/geo.ts';
import { placeOf, type Place } from '../geo/place.ts';
import cx from '../lib/cx.tsx';
import { OfflineLink } from '../ui/nav.tsx';
import { PrefectureName } from '../ui/PrefectureSelect.tsx';
import { shortAddress } from '../xrpl/network.ts';
import { isAlertLevel } from './boardFeed.ts';
import DeleteItem from './DeleteItem.tsx';
import { evaluatePostTrust, type PostTrust } from './moderation.ts';
import { photoUrl } from './photo.ts';
import { postSignatureOk, type PostKind, type PostView } from './post.ts';
import {
  absoluteTime,
  contentBadge,
  placeLabel,
  signatureBadge,
  trustAlertTone,
  trustCardBorder,
} from './postCardView.ts';
import { applyReports } from './report.ts';
import ReportItem from './ReportItem.tsx';

export const kindLabels: Record<PostKind, () => string> = {
  INFO: () => fbs('Info', 'Board kind: information'),
  NEED: () => fbs('Need', 'Board kind: needs help or supplies'),
  OFFER: () => fbs('Offer', 'Board kind: can give'),
  SAFE: () => fbs('Safe', 'Board kind: I am safe'),
};

const kindBadges: Record<PostKind, string> = {
  INFO: 'badge badge-soft badge-info',
  NEED: 'badge badge-soft badge-error',
  OFFER: 'badge badge-soft badge-accent',
  SAFE: 'badge badge-soft badge-success',
};

// Posts carry 0.01° cells, the same rounding /api/geo/reverse uses, so each cell is looked up once.
const NearLabel = ({ lat, lng, prefecture }: LatLng & { prefecture: string | null }) => {
  const { locale } = useLocaleContext();
  const [place, setPlace] = useState<Place | null>(null);

  useEffect(() => {
    let live = true;
    void placeOf({ lat, lng }).then((next) => live && setPlace(next));

    return () => {
      live = false;
    };
  }, [lat, lng]);

  return place ? (
    <fbt desc="Board: a post's town, e.g. 'Near 熊本県球磨村'">
      Near <fbt:param name="place">{placeLabel(place, prefecture, locale)}</fbt:param>
    </fbt>
  ) : (
    <fbt desc="Board: link to the post's area on the map">Area</fbt>
  );
};

const UNITS: Array<[Intl.RelativeTimeFormatUnit, number]> = [
  ['day', 86_400],
  ['hour', 3600],
  ['minute', 60],
];

const relative = (at: number, locale: string) => {
  const seconds = at - Math.floor(Date.now() / 1000);
  const [unit, size] = UNITS.find(([, size]) => Math.abs(seconds) >= size) ?? ['second', 1];

  return new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(
    Math.round(seconds / size),
    unit,
  );
};

// Worked out here from the same rules the server uses, not read from `post.trust`: the server writes its text in
// its own language, and this renders in the reader's.
export const trustOf = (post: PostView): PostTrust =>
  applyReports(
    evaluatePostTrust({
      body: post.body,
      hasLocation: post.lat !== null && post.lng !== null,
      hasPhoto: post.photo !== null,
    }),
    { reports: post.reports, verdict: post.verdict },
  );

function TrustAlert({ trust }: { trust: PostTrust }) {
  return (
    <div
      className={cx('rounded-field border px-3 py-2 text-xs', trustAlertTone(trust.level))}
      role="alert"
    >
      <p className="font-semibold">
        <fbt desc="Board: misinformation alert on a post, followed by the reasons">
          Misinformation alert: <fbt:param name="flags">{trust.flags.join(' / ')}</fbt:param>
        </fbt>
      </p>
      <p className="mt-0.5 opacity-90">
        {trust.guidance}{' '}
        <OfflineLink className="link font-semibold" href="/news">
          <fbt desc="Board: link to official news from a flagged post">
            Check official sources (/news)
          </fbt>
        </OfflineLink>
      </p>
    </div>
  );
}

function PostMeta({
  post,
  author,
  trust,
  signed,
}: {
  post: PostView;
  author?: string;
  trust: PostTrust;
  signed: boolean;
}) {
  const { locale } = useLocaleContext();
  const signature = signatureBadge(signed);
  const content = contentBadge(trust.level);
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className={kindBadges[post.kind]}>{kindLabels[post.kind]()}</span>
        <OfflineLink
          className="link text-base-content/70 link-hover"
          href={`/board/${post.id}`}
          title={fbs('Verify and share this post', 'Board: link from a post time to its page')}
        >
          <time dateTime={new Date(post.at * 1000).toISOString()}>
            {relative(post.at, locale)} · {absoluteTime(post.at, locale)}
          </time>{' '}
          <fbt desc="Board: link text after a post's time, to its own page">(verify and share)</fbt>
        </OfflineLink>
        {post.authorPublic ? (
          <OfflineLink
            className="link font-mono text-xs text-base-content/70"
            href={`/board/author/${post.address}`}
            title={post.address}
          >
            {author || shortAddress(post.address)}
          </OfflineLink>
        ) : (
          <span className="font-mono text-xs text-base-content/70" title={post.address}>
            {author || shortAddress(post.address)}
          </span>
        )}
        {post.prefecture ? (
          <OfflineLink
            className="badge badge-outline badge-xs"
            href={`/board?pref=${encodeURIComponent(post.prefecture)}`}
          >
            <PrefectureName name={post.prefecture} />
          </OfflineLink>
        ) : null}
        {post.lat !== null && post.lng !== null ? (
          <OfflineLink className="link text-xs" href={`/map?lat=${post.lat}&lng=${post.lng}`}>
            <NearLabel lat={post.lat} lng={post.lng} prefecture={post.prefecture} />
          </OfflineLink>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-1">
        <span className={signature.badge}>
          {signed ? (
            <CheckCircle2 aria-hidden className="size-3.5" />
          ) : (
            <ShieldAlert aria-hidden className="size-3.5" />
          )}
          {signature.label()}
        </span>
        {content ? (
          <span className={content.badge}>
            {trust.level === 'flagged' ? (
              <ShieldAlert aria-hidden className="size-3.5" />
            ) : (
              <AlertTriangle aria-hidden className="size-3.5" />
            )}
            {content.label()}
          </span>
        ) : null}
      </div>
    </div>
  );
}

function PostVerify({ post }: { post: PostView }) {
  return (
    <details>
      <summary className="cursor-pointer opacity-80">
        <fbt desc="Board: verification details">Verify</fbt>
      </summary>
      <dl className="mt-2 grid gap-1 font-mono break-all">
        <dt className="font-semibold">
          <fbt desc="Board: verification details, the content heuristic score (not the signature)">
            content score (heuristic, not the signature)
          </fbt>
        </dt>
        <dd>{trustOf(post).score}</dd>
        <dt className="font-semibold">message</dt>
        <dd className="whitespace-pre-wrap">{post.message}</dd>
        <dt className="font-semibold">signature</dt>
        <dd>{post.signature}</dd>
        <dt className="font-semibold">publicKey</dt>
        <dd>{post.publicKey}</dd>
      </dl>
    </details>
  );
}

function PostFooter({ post, onChanged }: { post: PostView; onChanged: () => void }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-current/10 pt-2 text-xs">
      <PostVerify post={post} />
      <div className="flex flex-wrap items-center gap-2">
        {post.reports > 0 ? (
          <span className="text-base-content/70">
            <fbt desc="Board: how many wallets reported a post">
              Reports: <fbt:param name="count">{post.reports}</fbt:param>
            </fbt>
            {post.verdict === 'dismissed' ? (
              <>
                {' · '}
                <fbt desc="Board: staff reviewed the reports on a post and took no action">
                  Reviewed by staff, no action
                </fbt>
              </>
            ) : null}
          </span>
        ) : null}
        <ReportItem author={post.address} onReported={onChanged} postId={post.id} />
        <DeleteItem id={post.id} kind="post" onDeleted={onChanged} owner={post.address} />
      </div>
    </div>
  );
}

export default function PostCard({
  author,
  onChanged = () => window.location.reload(),
  post,
}: {
  author?: string;
  /** After the post was deleted or reported: reread the list so counts and trust levels follow. */
  onChanged?: () => void;
  post: PostView;
}) {
  const trust = trustOf(post);
  const [signed] = useState(() => postSignatureOk(post, Math.floor(Date.now() / 1000)));

  return (
    <article
      className={cx(
        'card border-base-300 bg-base-100 card-sm card-border',
        trustCardBorder(trust.level),
      )}
    >
      <div className="card-body gap-2.5">
        <PostMeta author={author} post={post} signed={signed} trust={trust} />

        {isAlertLevel(trust.level) ? <TrustAlert trust={trust} /> : null}

        {post.photo ? (
          // Fixed box so a lazily loaded photo of any shape never shifts the list.
          <img
            alt={post.body}
            className="aspect-4/3 w-full rounded-box bg-base-200 object-contain"
            decoding="async"
            height={960}
            loading="lazy"
            src={photoUrl(post.photo)}
            width={1280}
          />
        ) : null}
        {post.body ? (
          <p className="text-base leading-relaxed break-words whitespace-pre-wrap">{post.body}</p>
        ) : null}

        <PostFooter onChanged={onChanged} post={post} />
      </div>
    </article>
  );
}
