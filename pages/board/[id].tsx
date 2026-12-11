import { Link, useShared } from '@void/react';
import { fbs, useLocaleContext } from 'fbtee';
import { ShieldAlert, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import type { SharedData } from '../../src/lib/shared.ts';
import AuthorVisibility from '../../src/social/AuthorVisibility.tsx';
import { postSignatureOk } from '../../src/social/post.ts';
import PostCard from '../../src/social/PostCard.tsx';
import Card from '../../src/ui/Card.tsx';
import CopyText from '../../src/ui/CopyText.tsx';
import QrCode from '../../src/ui/QrCode.tsx';
import Section from '../../src/ui/Section.tsx';
import { useWallet } from '../../src/xrpl/walletStore.ts';
import type { Props } from './[id].server.ts';

export default function BoardPostPage({ post }: Props) {
  const { origin } = useShared<SharedData>();
  const { locale } = useLocaleContext();
  const wallet = useWallet();
  const [ok] = useState(() => postSignatureOk(post, Math.floor(Date.now() / 1000)));
  const url = `${origin}/board/${post.id}`;
  const mine = wallet?.address === post.address;

  return (
    <Section title={<fbt desc="Board post page: heading">Board post</fbt>}>
      <Link className="w-fit link text-sm" href="/board">
        <fbt desc="Board post page: link back to the board">← Back to the board</fbt>
      </Link>
      <div className="grid gap-6 lg:grid-cols-[3fr_2fr] lg:items-start">
        <PostCard onChanged={() => window.location.assign('/board')} post={post} />
        <div className="flex flex-col gap-6">
          <Card
            title={<fbt desc="Board post page: signature check card heading">Check this post</fbt>}
          >
            {ok ? (
              <div className="alert alert-soft alert-success" role="status">
                <ShieldCheck aria-hidden className="size-5 shrink-0" />
                <span>
                  <fbt desc="Board post page: the signature was checked in this browser and matches">
                    Checked in this browser: the signature is valid and the text is exactly what was
                    signed, at{' '}
                    <fbt:param name="time">
                      {new Date(post.at * 1000).toLocaleString(locale, { timeZone: 'Asia/Tokyo' })}
                    </fbt:param>{' '}
                    JST.
                  </fbt>
                </span>
              </div>
            ) : (
              <div className="alert alert-soft alert-error" role="alert">
                <ShieldAlert aria-hidden className="size-5 shrink-0" />
                <span>
                  <fbt desc="Board post page: the signature check failed">
                    The signature does not match this text. Do not rely on this post.
                  </fbt>
                </span>
              </div>
            )}
            <p className="text-sm text-base-content/70">
              <fbt desc="Board post page: who signed the post">Signed by</fbt>{' '}
              <span className="font-mono break-all">{post.address}</span>
            </p>
            {post.authorPublic ? (
              <Link className="w-fit link text-sm" href={`/board/author/${post.address}`}>
                <fbt desc="Board post page: link to the author's page of posts, shown only when they made it public">
                  Other posts by this person
                </fbt>
              </Link>
            ) : null}
          </Card>
          <Card title={<fbt desc="Board post page: share card heading">Share</fbt>}>
            <CopyText
              label={fbs('Link to this post', 'Board post page: copy field label')}
              text={url}
            />
            <details className="text-sm">
              <summary className="cursor-pointer text-base-content/70">
                <fbt desc="Board post page: disclosure with the QR code of the link">QR code</fbt>
              </summary>
              <div className="w-48 max-w-full pt-3">
                <QrCode
                  label={fbs('QR code of the link to this post', 'Board post page: QR alt')}
                  text={url}
                />
              </div>
            </details>
          </Card>
          {mine ? (
            <Card
              title={
                <fbt desc="Board post page: card for the author's own settings">Your posts</fbt>
              }
            >
              <AuthorVisibility address={post.address} />
            </Card>
          ) : null}
        </div>
      </div>
    </Section>
  );
}
