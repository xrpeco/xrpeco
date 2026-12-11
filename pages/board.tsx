import { useShared } from '@void/react';
import { fbs } from 'fbtee';
import { AlertTriangle, RefreshCw, ShieldCheck, WifiOff } from 'lucide-react';
import { parseAsStringLiteral, useQueryState } from 'nuqs';
import { useEffect, useState } from 'react';
import * as v from 'valibot';
import cx from '../src/lib/cx.tsx';
import { httpStatusText } from '../src/lib/formatError.ts';
import { POST_OUTBOX_KEY } from '../src/lib/outboxKeys.ts';
import type { Prefecture } from '../src/lib/prefectures.ts';
import type { SharedData } from '../src/lib/shared.ts';
import { storedAtom, useStored } from '../src/lib/storage.ts';
import useLocation, { blockedText, locate } from '../src/lib/useLocation.ts';
import useOnline from '../src/lib/useOnline.ts';
import usePrefecture, { prefParser, savePrefecture } from '../src/lib/usePrefecture.ts';
import useTask from '../src/lib/useTask.ts';
import AuthorVisibility from '../src/social/AuthorVisibility.tsx';
import {
  appendTemplateText,
  boardSearchPlaceholder,
  countAlerts,
  filterBoardPosts,
  freshPosts,
  hasMoreOlder,
  moreAction,
  type TrustFilter,
} from '../src/social/boardFeed.ts';
import { evaluatePostTrust } from '../src/social/moderation.ts';
import { type Photo, preparePhoto } from '../src/social/photo.ts';
import {
  checkPost,
  coarseArea,
  fetchPosts,
  flushPosts,
  POST_BODY_MAX,
  POST_KINDS,
  postMessage,
  queuePost,
  signIfAccountOpen,
  type PostFields,
  type PostKind,
  type PostReport,
  type PostView,
} from '../src/social/post.ts';
import PostCard, { kindLabels, trustOf } from '../src/social/PostCard.tsx';
import { UnfundedNote } from '../src/social/ReportItem.tsx';
import ReportReview from '../src/social/ReportReview.tsx';
import { Button } from '../src/ui/Button.tsx';
import Card from '../src/ui/Card.tsx';
import ErrorText from '../src/ui/ErrorText.tsx';
import Input, { CheckBox, NO_ZOOM, TextArea } from '../src/ui/Input.tsx';
import LedgerState from '../src/ui/LedgerState.tsx';
import { OfflineLink } from '../src/ui/nav.tsx';
import PrefectureSelect, { PlaceName } from '../src/ui/PrefectureSelect.tsx';
import SafetyNav from '../src/ui/SafetyNav.tsx';
import SavedCopyNote from '../src/ui/SavedCopyNote.tsx';
import Section from '../src/ui/Section.tsx';
import WalletRequired from '../src/ui/WalletRequired.tsx';
import { utf8 } from '../src/xrpl/hex.ts';
import { useClient } from '../src/xrpl/network.ts';
import useLedger from '../src/xrpl/useLedger.ts';
import { withWallet } from '../src/xrpl/wallet.ts';
import { useWallet } from '../src/xrpl/walletStore.ts';

const now = () => Math.floor(Date.now() / 1000);

const signPost = (fields: PostFields): Promise<PostReport> => {
  const message = postMessage(fields);

  return withWallet((wallet) => ({
    k: wallet.publicKey,
    m: message,
    s: wallet.signMessage(utf8(message)),
  }));
};

// Only the coarsened value ever leaves this function.
const myArea = async () => {
  const { lat, lng } = await locate();

  return coarseArea(lat, lng);
};

// A post is a time-stamped signature; the server refuses it (400) when this device's clock is far off.
const refusedText = (status: number) =>
  fbs(
    ['Could not post. ', fbs.param('reason', httpStatusText(status, { signed: true }))],
    'Board: the server refused a post; the param says why and what to do',
  );

// Photos are too big for the offline outbox, so a photo post goes out now or not at all.
const sendWithPhoto = async (report: PostReport, photo: Photo) => {
  const response = await fetch('/api/posts?photo=1', {
    body: JSON.stringify({ ...report, photo: photo.base64 }),
    headers: { 'content-type': 'application/json' },
    method: 'POST',
  }).catch(() => null);

  if (!response) {
    throw new Error(
      fbs('Posting a photo needs signal. Try again when you are online.', 'Board: photo offline'),
    );
  }

  if (response.status === 403) {
    throw new Error(
      fbs(
        'Only a wallet with XRP on the ledger can post a photo. Add XRP to this wallet (for example from the test faucet), or post without the photo.',
        'Board: photo post refused because the wallet has no funded ledger account',
      ),
    );
  }

  if (!response.ok) {
    throw new Error(refusedText(response.status));
  }
};

const BOARD_PAGE = 50;

const postOutboxAtom = storedAtom(
  POST_OUTBOX_KEY,
  v.array(v.object({ k: v.string(), m: v.string(), s: v.string() })),
  [],
);

// Signed offline and kept on this device until the server takes them (src/lib/useOutboxFlush.ts sends them).
const QueuedPosts = ({ address }: { address: string }) => {
  const queued = useStored(postOutboxAtom).flatMap((report) => {
    const fields = checkPost(report, now());

    return fields?.address === address ? [{ ...fields, s: report.s }] : [];
  });

  return queued.length === 0 ? null : (
    <div className="flex flex-col gap-2">
      <ul className="list rounded-box border border-base-300">
        {queued.map((post) => (
          <li className="flex flex-col gap-1 p-3 text-sm" key={post.s}>
            <span className="flex flex-wrap gap-1.5">
              <span className="badge badge-soft badge-sm badge-warning">
                <fbt desc="Board: badge on the author's own post that was signed offline and is not posted yet">
                  Waiting to send
                </fbt>
              </span>
              <span className="badge badge-ghost badge-sm">{kindLabels[post.kind]()}</span>
            </span>
            <p className="break-words whitespace-pre-wrap">{post.body}</p>
          </li>
        ))}
      </ul>
      <p className="text-xs text-base-content/70">
        <fbt desc="Board: under the author's own posts that wait for signal">
          These are posted by themselves when the signal returns.
        </fbt>
      </p>
    </div>
  );
};

// Board posts are signed but not on the ledger, so a failed read must not say the ledger could not be read.
const BoardReadError = ({ onRetry }: { onRetry: () => void }) =>
  useOnline() ? (
    <div className="alert alert-soft alert-error" role="alert">
      <AlertTriangle aria-hidden className="size-5 shrink-0" />
      <span className="font-medium">
        <fbt desc="Board: the list of posts could not be loaded from the server">
          The board could not be loaded.
        </fbt>
      </span>
      <button className="btn shrink-0 btn-outline btn-sm" onClick={onRetry} type="button">
        <RefreshCw aria-hidden className="size-4" />
        <fbt desc="Board: retry loading the posts">Try again</fbt>
      </button>
    </div>
  ) : (
    <p className="flex items-center gap-2 text-sm text-base-content/70" role="status">
      <WifiOff aria-hidden className="size-4 shrink-0" />
      <fbt desc="Board: shown instead of the posts while offline when this device has no saved copy of the board; they load by themselves when the signal returns">
        No signal, and no copy of the board is saved on this device. The posts load when the signal
        returns.
      </fbt>
    </p>
  );

const Compose = ({ address, onPosted }: { address: string; onPosted: () => void }) => {
  const { error, pending, run } = useTask();
  const client = useClient();
  const [unfunded, setUnfunded] = useState(false);
  const [kind, setKind] = useState<PostKind>('NEED');
  const [body, setBody] = useState('');
  const [attachArea, setAttachArea] = useState(false);
  const { blocked } = useLocation();
  const fallbackPrefecture = usePrefecture().prefecture;
  const [picked, setPrefecture] = useState<Prefecture | '' | null>(null);
  const prefecture = picked ?? fallbackPrefecture;
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [queued, setQueued] = useState(false);

  useEffect(
    () => () => {
      if (photo) {
        URL.revokeObjectURL(photo.url);
      }
    },
    [photo],
  );

  const clearPhoto = () => {
    setPhoto(null);
  };

  const templates: ReadonlyArray<{ kind: PostKind; label: string; text: string }> = [
    {
      kind: 'SAFE',
      label: fbs('Safe at a shelter', 'Board template label: safe'),
      text: fbs('I am safe at a shelter and can be reached.', 'Board template text: safe'),
    },
    {
      kind: 'NEED',
      label: fbs('Need water and food', 'Board template label: need'),
      text: fbs(
        'We are short of drinking water, food and phone power banks.',
        'Board template text: need',
      ),
    },
    {
      kind: 'OFFER',
      label: fbs('Can share charging and supplies', 'Board template label: offer'),
      text: fbs(
        'I can share phone charging, drinking water and blankets.',
        'Board template text: offer',
      ),
    },
    {
      kind: 'INFO',
      label: fbs('Roads and utilities', 'Board template label: info'),
      text: fbs(
        'Nearby road closures, power and water outages:',
        'Board template text: info, the user continues typing',
      ),
    },
  ];

  return (
    <Card title={<fbt desc="Board: compose heading">Post to the board</fbt>}>
      <div className="flex flex-wrap gap-1.5">
        {templates.map((tpl) => (
          <button
            className="btn rounded-full border border-base-300 btn-ghost sm:btn-sm"
            key={tpl.label}
            onClick={() => {
              setKind(tpl.kind);
              setBody((current) => appendTemplateText(current, tpl.text, POST_BODY_MAX));
            }}
            type="button"
          >
            ＋ {tpl.label}
          </button>
        ))}
      </div>
      <div
        aria-label={fbs('Post to the board', 'Board: compose heading')}
        className="join"
        role="radiogroup"
      >
        {POST_KINDS.map((value) => (
          <input
            aria-label={kindLabels[value]()}
            checked={kind === value}
            className="btn join-item sm:btn-sm"
            key={value}
            name="post-kind"
            onChange={() => setKind(value)}
            type="radio"
          />
        ))}
      </div>
      <label className="flex flex-col gap-1">
        <TextArea
          aria-label={fbs('Message', 'Board: body label')}
          maxLength={POST_BODY_MAX}
          onChange={(e) => setBody(e.target.value)}
          placeholder={fbs('What you need, can give, or know (public)', 'Board: body placeholder')}
          value={body}
        />
        <span className="self-end text-xs text-base-content/70">
          {body.length}/{POST_BODY_MAX}{' '}
          <fbt desc="Board: under the post box, posting is free and queued when offline">
            (free; saved and sent automatically when you are offline)
          </fbt>
        </span>
      </label>
      {blocked ? null : (
        <label className="flex items-center gap-2 text-sm">
          <CheckBox checked={attachArea} onChange={(e) => setAttachArea(e.target.checked)} />
          <fbt desc="Board: attach coarse location checkbox">Attach my area (≈1 km)</fbt>
        </label>
      )}
      <PrefectureSelect
        disabled={pending}
        empty={fbs('No prefecture', 'Board: compose prefecture empty option')}
        label={fbs('Prefecture', 'Board: compose prefecture label')}
        onChange={setPrefecture}
        value={prefecture}
      />
      {photo ? (
        <div className="flex flex-col gap-2">
          <img
            alt={fbs('Photo to post', 'Board: photo preview alt')}
            className="aspect-4/3 w-full rounded-box bg-base-200 object-contain"
            height={960}
            src={photo.url}
            width={1280}
          />
          <Button className="w-fit" disabled={pending} onClick={clearPhoto} variant="outline">
            <fbt desc="Board: remove attached photo">Remove photo</fbt>
          </Button>
        </div>
      ) : (
        <label className="flex flex-col gap-1 text-sm">
          <fbt desc="Board: attach photo label">Photo (location data is removed)</fbt>
          <input
            accept="image/*"
            capture="environment"
            className="file-input w-full"
            disabled={pending}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';

              if (file) {
                run(async () => setPhoto(await preparePhoto(file)));
              }
            }}
            type="file"
          />
        </label>
      )}
      {body.trim()
        ? (() => {
            const previewTrust = evaluatePostTrust({
              body,
              hasLocation: attachArea,
              hasPhoto: photo !== null,
            });

            return previewTrust.flags.length > 0 ? (
              <div className="alert alert-soft text-xs alert-warning" role="status">
                <AlertTriangle aria-hidden className="size-4 shrink-0" />
                <div>
                  <p className="font-semibold">
                    <fbt desc="Board: misinformation check before posting, followed by the reasons">
                      Misinformation check before posting:{' '}
                      <fbt:param name="flags">{previewTrust.flags.join(' / ')}</fbt:param>
                    </fbt>
                  </p>
                  <p>{previewTrust.guidance}</p>
                </div>
              </div>
            ) : null;
          })()
        : null}
      <Button
        disabled={pending || !body.trim() || body.length > POST_BODY_MAX}
        onClick={() =>
          run(async () => {
            setQueued(false);
            setUnfunded(false);
            const area = attachArea ? await myArea() : '';

            const fields: PostFields = {
              address,
              area,
              at: now(),
              body: body.trim(),
              kind,
              photo: photo?.hash ?? '',
              prefecture,
            };

            if (photo) {
              const signed = await signIfAccountOpen(client, address, () => signPost(fields));

              if (!signed) {
                setUnfunded(true);

                return;
              }

              await sendWithPhoto(signed, photo);
              clearPhoto();
              setBody('');
              onPosted();

              return;
            }

            const report = await signPost(fields);

            queuePost(report);

            const { refused, waiting } = await flushPosts();

            if (refused.some((r) => r.s === report.s)) {
              throw new Error(refusedText(400));
            }

            setBody('');

            if (waiting === 0) {
              onPosted();
            } else {
              setQueued(true);
            }
          })
        }
      >
        <fbt desc="Board: sign and post button">Sign and post</fbt>
      </Button>
      <ErrorText error={error} />
      {unfunded ? <UnfundedNote /> : null}
      {queued ? (
        <div className="alert alert-soft alert-warning" role="status">
          <fbt desc="Board: queued offline">Saved. It will be posted when you have signal.</fbt>
        </div>
      ) : null}
    </Card>
  );
};

type FilterPanelProps = {
  alertCount: number;
  geo: ReturnType<typeof useLocation>;
  kind: PostKind | null;
  near: string | null;
  pending: boolean;
  pref: Prefecture | null;
  run: ReturnType<typeof useTask>['run'];
  searchQuery: string;
  setKind: (value: PostKind | null) => Promise<URLSearchParams>;
  setNear: (value: string | null) => void;
  setPref: (value: Prefecture | null) => Promise<URLSearchParams>;
  setSearchQuery: (value: string) => void;
  setTrustFilter: (value: TrustFilter) => void;
  setVisibleCount: (value: number) => void;
  shown: number;
  total: number;
  trustFilter: TrustFilter;
};

const FilterPanel = ({
  alertCount,
  geo,
  kind,
  near,
  pending,
  pref,
  run,
  searchQuery,
  setKind,
  setNear,
  setPref,
  setSearchQuery,
  setTrustFilter,
  setVisibleCount,
  shown,
  total,
  trustFilter,
}: FilterPanelProps) => (
  <div className="flex flex-col gap-3 rounded-box border border-base-300 bg-base-100 p-3.5 shadow-sm">
    <div className="flex flex-wrap items-center gap-2">
      <Input
        aria-label={fbs('Search board posts', 'Board: search label')}
        className="w-full sm:w-auto sm:min-w-44 sm:flex-1 sm:input-sm"
        onChange={(e) => {
          setSearchQuery(e.target.value);
          setVisibleCount(12);
        }}
        placeholder={boardSearchPlaceholder()}
        type="search"
        value={searchQuery}
      />
      <span className="badge badge-soft badge-sm whitespace-nowrap tabular-nums">
        <fbt desc="Board: posts shown out of all loaded">
          Showing <fbt:param name="shown">{shown}</fbt:param> /{' '}
          <fbt:param name="total">{total}</fbt:param>
        </fbt>
      </span>
    </div>
    <div className="flex flex-wrap items-center gap-3">
      <div
        aria-label={fbs('Board', 'Board: page heading')}
        className="join w-full sm:w-auto"
        role="radiogroup"
      >
        <input
          aria-label={fbs('All', 'Board: filter all kinds')}
          checked={kind === null}
          className="btn join-item flex-1 whitespace-nowrap max-sm:px-1.5 sm:btn-sm"
          name="post-filter"
          onChange={() => void setKind(null)}
          type="radio"
        />
        {POST_KINDS.map((value) => (
          <input
            aria-label={kindLabels[value]()}
            checked={kind === value}
            className="btn join-item flex-1 whitespace-nowrap max-sm:px-1.5 sm:btn-sm"
            key={value}
            name="post-filter"
            onChange={() => void setKind(value)}
            type="radio"
          />
        ))}
      </div>
      {/* Wraps instead of a join: the English labels are wider than 360 px side by side. */}
      <div className="flex flex-wrap gap-1">
        <button
          className={cx('btn sm:btn-sm', trustFilter === 'all' ? 'btn-primary' : 'btn-ghost')}
          aria-pressed={trustFilter === 'all'}
          onClick={() => {
            setTrustFilter('all');
            setVisibleCount(12);
          }}
          type="button"
        >
          <fbt desc="Board: trust filter, all">All trust levels</fbt>
        </button>
        <button
          className={cx('btn sm:btn-sm', trustFilter === 'safe' ? 'btn-success' : 'btn-ghost')}
          aria-pressed={trustFilter === 'safe'}
          onClick={() => {
            setTrustFilter('safe');
            setVisibleCount(12);
          }}
          type="button"
        >
          <fbt desc="Board: trust filter, posts with no misinformation warning">No warnings</fbt>
        </button>
        <button
          className={cx('btn sm:btn-sm', trustFilter === 'alert' ? 'btn-warning' : 'btn-ghost')}
          aria-pressed={trustFilter === 'alert'}
          onClick={() => {
            setTrustFilter('alert');
            setVisibleCount(12);
          }}
          type="button"
        >
          <fbt desc="Board: trust filter, posts flagged as possible misinformation">
            Misinformation alerts (<fbt:param name="count">{alertCount}</fbt:param>)
          </fbt>
        </button>
      </div>
      {geo.blocked ? (
        <span className="text-xs text-warning">{blockedText()}</span>
      ) : (
        <label className="flex min-h-11 items-center gap-2 text-sm sm:min-h-0">
          <input
            checked={near !== null}
            className="toggle toggle-sm"
            disabled={pending}
            onChange={(e) =>
              e.target.checked ? run(async () => setNear(await myArea())) : setNear(null)
            }
            type="checkbox"
          />
          {near !== null && geo.place ? (
            <fbt desc="Board: 'near me' toggle once the town is known, e.g. 'Near 熊本県球磨村'">
              Near{' '}
              <fbt:param name="place">
                <PlaceName place={geo.place} />
              </fbt:param>
            </fbt>
          ) : (
            <fbt desc="Board: show only posts near me toggle">Near me</fbt>
          )}
        </label>
      )}
      <PrefectureSelect
        className={cx('select w-full sm:select-sm sm:w-44', NO_ZOOM)}
        empty={fbs('All prefectures', 'Board: prefecture filter option')}
        label={fbs('Prefecture', 'Board: prefecture filter label')}
        onChange={(value) => {
          savePrefecture(value);
          void setPref(value || null);
        }}
        value={pref ?? ''}
      />
    </div>
  </div>
);

type PostListProps = {
  filteredPosts: Array<PostView>;
  olderFull: boolean;
  onChanged: () => void;
  onLoadOlder: () => void;
  pending: boolean;
  setVisibleCount: (update: (n: number) => number) => void;
  totalCount: number;
  visibleCount: number;
};

const PostList = ({
  filteredPosts,
  olderFull,
  onChanged,
  onLoadOlder,
  pending,
  setVisibleCount,
  totalCount,
  visibleCount,
}: PostListProps) => {
  const more = moreAction(filteredPosts.length, visibleCount, olderFull);

  return (
    <div className="flex flex-col gap-3">
      {filteredPosts.length === 0 ? (
        <p className="text-sm text-base-content/70">
          {totalCount > 0 ? (
            <fbt desc="Board: nothing matches the filters">No posts match these filters.</fbt>
          ) : (
            <fbt desc="Board: empty list">No posts yet.</fbt>
          )}
        </p>
      ) : (
        filteredPosts
          .slice(0, visibleCount)
          .map((post) => <PostCard key={post.id} onChanged={onChanged} post={post} />)
      )}
      {more ? (
        <button
          className="btn w-fit self-center btn-outline sm:btn-sm"
          disabled={pending}
          onClick={more === 'show' ? () => setVisibleCount((n) => n + 12) : onLoadOlder}
          type="button"
        >
          <fbt desc="Board: show more posts, loading older ones from the server when the loaded ones run out">
            Show more
          </fbt>
        </button>
      ) : null}
    </div>
  );
};

export default function BoardPage() {
  const wallet = useWallet();
  const { auth } = useShared<SharedData>();
  const { error, pending, run } = useTask();
  const [pref, setPref] = useQueryState('pref', prefParser);

  const [kind, setKind] = useQueryState(
    'kind',
    parseAsStringLiteral(POST_KINDS).withOptions({ history: 'push' }),
  );

  const [near, setNear] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [trustFilter, setTrustFilter] = useState<'all' | 'safe' | 'alert'>('all');
  const [visibleCount, setVisibleCount] = useState(12);
  const [composeOpen, setComposeOpen] = useState(false);

  const [olderState, setOlderState] = useState<{
    full: boolean;
    key: string;
    posts: Array<PostView>;
  } | null>(null);

  const geo = useLocation();

  const postsKey = `${kind}|${near}|${pref}`;

  const posts = useLedger(
    () =>
      fetchPosts({
        kind: kind ?? undefined,
        limit: BOARD_PAGE,
        near: near ?? undefined,
        pref: pref || undefined,
      }),
    postsKey,
  );

  const older = olderState?.key === postsKey ? olderState : null;

  const reloadPosts = () => {
    setOlderState(null);
    posts.reload();
  };

  const firstPage = posts.status === 'ready' ? posts.data.posts : [];

  const olderLoaded = older ?? { full: firstPage.length >= BOARD_PAGE, posts: [] };
  const allPosts = [...firstPage, ...olderLoaded.posts];

  const loadOlder = () =>
    run(async () => {
      const last = allPosts.at(-1)?.at;

      if (last === undefined) {
        return;
      }

      // `before` is strict and `at` is whole seconds: ask from one second later and drop what is already shown, or
      // posts signed in the same second as the last one would be skipped.
      // ponytail: a page of posts all signed in one second cannot be passed; an (at, id) cursor would fix that.
      const page = await fetchPosts({
        before: last + 1,
        kind: kind ?? undefined,
        limit: BOARD_PAGE,
        near: near ?? undefined,
        pref: pref || undefined,
      });

      const fresh = freshPosts(allPosts, page.posts);

      setOlderState({
        full: hasMoreOlder(fresh.length, page.posts.length, BOARD_PAGE),
        key: postsKey,
        posts: [...olderLoaded.posts, ...fresh],
      });
      setVisibleCount((n) => n + fresh.length);
    });

  const alertCount = countAlerts(allPosts.map((p) => trustOf(p).level));

  const filteredPosts = filterBoardPosts(
    allPosts,
    (p) => trustOf(p).level,
    trustFilter,
    searchQuery,
  );

  return (
    <Section title={<fbt desc="Board: page heading">Board</fbt>}>
      <SafetyNav />
      <div className="alert items-start alert-soft alert-info">
        <ShieldCheck aria-hidden className="size-5 shrink-0" />
        <div className="flex flex-col gap-1 text-sm">
          <p>
            <fbt desc="Board: governance policy">
              Every post is signed with the poster&apos;s wallet key (not on the ledger), so any
              change to it shows. Other people’s posts are not deleted; the board is governed in the
              open with automatic misinformation checks and links to primary sources. You can delete
              your own posts.
            </fbt>
          </p>
          <OfflineLink className="w-fit link font-semibold" href="/news">
            <fbt desc="Board: link to compare posts with official alerts">
              Check against official alerts (/news) →
            </fbt>
          </OfflineLink>
        </div>
      </div>

      {auth.user?.staff ? <ReportReview onDecided={reloadPosts} /> : null}

      <div className="grid gap-6 lg:grid-cols-[2fr_3fr] lg:items-start">
        {/* Narrow screens show only the Post button above the list; compose (or the wallet prompt) opens from it. */}
        <div className="flex flex-col gap-6">
          <button
            aria-expanded={composeOpen}
            className="btn btn-primary lg:hidden"
            onClick={() => setComposeOpen((open) => !open)}
            type="button"
          >
            <fbt desc="Board: narrow screens, opens the compose panel">Post</fbt>
          </button>
          <div className={cx('flex flex-col gap-6', composeOpen ? null : 'max-lg:hidden')}>
            {wallet ? (
              <>
                <Compose address={wallet.address} onPosted={reloadPosts} />
                <Card
                  title={
                    <fbt desc="Board post page: card for the author's own settings">Your posts</fbt>
                  }
                >
                  <QueuedPosts address={wallet.address} />
                  <AuthorVisibility address={wallet.address} />
                </Card>
              </>
            ) : (
              <WalletRequired>
                <fbt desc="Board: wallet required">Create a wallet to sign your posts.</fbt>
              </WalletRequired>
            )}
          </div>
        </div>
        <div className="flex flex-col gap-4">
          <FilterPanel
            alertCount={alertCount}
            geo={geo}
            kind={kind}
            near={near}
            pending={pending}
            pref={pref}
            run={run}
            searchQuery={searchQuery}
            setKind={setKind}
            setNear={setNear}
            setPref={setPref}
            setSearchQuery={setSearchQuery}
            setTrustFilter={setTrustFilter}
            setVisibleCount={setVisibleCount}
            shown={filteredPosts.length}
            total={allPosts.length}
            trustFilter={trustFilter}
          />
          <ErrorText error={error} />
          <SavedCopyNote at={posts.status === 'ready' ? posts.data.savedAt : null} />
          {posts.status === 'error' ? (
            <BoardReadError onRetry={posts.reload} />
          ) : (
            <LedgerState read={posts} rows={4}>
              {() => (
                <PostList
                  filteredPosts={filteredPosts}
                  olderFull={olderLoaded.full}
                  onChanged={reloadPosts}
                  onLoadOlder={loadOlder}
                  pending={pending}
                  setVisibleCount={setVisibleCount}
                  totalCount={allPosts.length}
                  visibleCount={visibleCount}
                />
              )}
            </LedgerState>
          )}
        </div>
      </div>
    </Section>
  );
}
