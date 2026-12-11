import { fbs } from 'fbtee';
import * as v from 'valibot';
import { httpStatusText } from '../lib/formatError.ts';
import useTask from '../lib/useTask.ts';
import { Button } from '../ui/Button.tsx';
import Card from '../ui/Card.tsx';
import ErrorText from '../ui/ErrorText.tsx';
import { PrefectureName } from '../ui/PrefectureSelect.tsx';
import useLedger from '../xrpl/useLedger.ts';
import { POST_KINDS } from './post.ts';
import { kindLabels } from './PostCard.tsx';
import type { PostVerdict } from './report.ts';

const reportQueue = v.object({
  posts: v.array(
    v.object({
      body: v.string(),
      id: v.string(),
      kind: v.picklist(POST_KINDS),
      prefecture: v.nullable(v.string()),
      reports: v.number(),
    }),
  ),
});

// Rendered only for staff (pages/board.tsx); the route checks again and answers anyone else 401/403.
const readQueue = async () => {
  const response = await fetch('/api/post-reports');

  return response.ok ? v.parse(reportQueue, await response.json()).posts : [];
};

/** Staff: reported posts with no verdict yet. A verdict is public through each post's trust badge. */
export default function ReportReview({ onDecided }: { onDecided: () => void }) {
  const queue = useLedger(readQueue, 'post-reports');
  const { error, pending, run } = useTask();

  if (queue.status !== 'ready' || queue.data.length === 0) {
    return null;
  }

  const decide = (postId: string, verdict: PostVerdict) =>
    run(async () => {
      const response = await fetch('/api/post-reports', {
        body: JSON.stringify({ postId, verdict }),
        headers: { 'content-type': 'application/json' },
        method: 'PUT',
      });

      if (!response.ok) {
        throw new Error(
          fbs(
            ['Could not save the decision. ', fbs.param('reason', httpStatusText(response.status))],
            'Report review: the server refused; the param says why and what to do',
          ),
        );
      }

      queue.reload();
      onDecided();
    });

  return (
    <Card title={<fbt desc="Report review: staff card heading">Reports to review</fbt>}>
      <ul className="list">
        {queue.data.map((post) => (
          <li className="list-row items-start" key={post.id}>
            <div className="flex min-w-0 flex-col gap-1">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="badge badge-soft badge-sm">{kindLabels[post.kind]()}</span>
                {post.prefecture ? (
                  <span>
                    <PrefectureName name={post.prefecture} />
                  </span>
                ) : null}
                <span className="badge badge-sm badge-warning">
                  <fbt desc="Board: how many wallets reported a post">
                    Reports: <fbt:param name="count">{post.reports}</fbt:param>
                  </fbt>
                </span>
              </div>
              <p className="line-clamp-3 text-sm break-words whitespace-pre-wrap">{post.body}</p>
            </div>
            <div className="flex flex-col gap-1 sm:flex-row">
              <Button
                disabled={pending}
                onClick={() => decide(post.id, 'confirmed')}
                size="sm"
                variant="destructive"
              >
                <fbt desc="Report review: confirm the post is misinformation">
                  Mark as misinformation
                </fbt>
              </Button>
              <Button
                disabled={pending}
                onClick={() => decide(post.id, 'dismissed')}
                size="sm"
                variant="ghost"
              >
                <fbt desc="Report review: dismiss the reports on a post">Dismiss reports</fbt>
              </Button>
            </div>
          </li>
        ))}
      </ul>
      <ErrorText error={error} />
    </Card>
  );
}
