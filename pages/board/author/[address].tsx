import { Link } from '@void/react';
import AuthorVisibility from '../../../src/social/AuthorVisibility.tsx';
import { fetchPosts } from '../../../src/social/post.ts';
import PostCard from '../../../src/social/PostCard.tsx';
import Card from '../../../src/ui/Card.tsx';
import LedgerState from '../../../src/ui/LedgerState.tsx';
import Section from '../../../src/ui/Section.tsx';
import useLedger from '../../../src/xrpl/useLedger.ts';
import { useWallet } from '../../../src/xrpl/walletStore.ts';
import type { Props } from './[address].server.ts';

const AUTHOR_POSTS = 50;

export default function AuthorPage({ address, open }: Props) {
  const wallet = useWallet();
  const mine = wallet?.address === address;
  // Only asked for once the author has made the page public: a private author's posts are not gathered here.
  const posts = useLedger(
    open ? () => fetchPosts({ author: [address], limit: AUTHOR_POSTS }) : null,
    `author-posts:${address}`,
  );

  return (
    <Section title={<fbt desc="Author page: heading">Posts by this person</fbt>}>
      <p className="font-mono text-sm break-all">{address}</p>
      {mine ? (
        <Card
          title={<fbt desc="Board post page: card for the author's own settings">Your posts</fbt>}
        >
          <AuthorVisibility address={address} />
        </Card>
      ) : null}
      {open ? (
        <LedgerState read={posts} rows={3}>
          {({ posts: list }) =>
            list.length === 0 ? (
              <p className="text-sm text-base-content/70">
                <fbt desc="Author page: the author has no posts">No posts yet.</fbt>
              </p>
            ) : (
              <div className="flex max-w-3xl flex-col gap-3">
                {list.map((post) => (
                  <PostCard key={post.id} onChanged={() => posts.reload()} post={post} />
                ))}
              </div>
            )
          }
        </LedgerState>
      ) : (
        <div className="alert alert-soft alert-info" role="status">
          <fbt desc="Author page: the author has not made their posts public">
            This person has not made their posts public. Each post can still be seen on the board.
          </fbt>{' '}
          <Link className="link" href="/board">
            <fbt desc="Board post page: link back to the board">← Back to the board</fbt>
          </Link>
        </div>
      )}
    </Section>
  );
}
