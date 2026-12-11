import { fbs } from 'fbtee';
// Sets up fbtee, so the `fbs` text below also works in API routes and tests, not only in pages.
import '../lib/localeSetup.ts';
import * as v from 'valibot';
import { verifyMessage } from 'xrp-dev/auth';
import { CLOCK_SKEW_SECONDS } from '../xrpl/anpi.ts';
import type { PostTrust } from './moderation.ts';
import type { POST_VERDICTS } from './post.ts';

const REPORT_HEADER = 'xrp.eco/report/v1';

const REPORT_PENALTY = 10;
const CAUTION_FLOOR = 31;
/** Distinct funded reporting accounts that move a post to `caution` until staff review it. */
const REPORT_THRESHOLD = 3;

export type PostVerdict = (typeof POST_VERDICTS)[number];

type ReportFields = { address: string; at: number; postId: string };

export const reportBody = v.object({
  k: v.pipe(v.string(), v.maxLength(80)),
  m: v.pipe(v.string(), v.maxLength(300)),
  s: v.pipe(v.string(), v.maxLength(200)),
});

export const reportMessage = ({ address, at, postId }: ReportFields): string =>
  [REPORT_HEADER, address, postId, String(at)].join('\n');

const reportLines = v.strictTuple([
  v.literal(REPORT_HEADER),
  v.string(),
  v.pipe(v.string(), v.regex(/^[0-9A-F]{64}$/)),
  v.pipe(v.string(), v.regex(/^\d{1,15}$/)),
]);

/** The signer's address, the post and the time, or null for a stale, malformed or forged report. */
export const checkReport = (
  request: v.InferOutput<typeof reportBody>,
  nowUnix: number,
): ReportFields | null => {
  const lines = v.safeParse(reportLines, request.m.split('\n'));

  if (!lines.success) {
    return null;
  }

  const [, address, postId, atText] = lines.output;
  const at = Number(atText);

  // Sent online right after signing, like a deletion: a carried copy cannot be replayed later.
  if (Math.abs(nowUnix - at) > CLOCK_SKEW_SECONDS) {
    return null;
  }

  const signer = verifyMessage({ message: request.m, publicKey: request.k, signature: request.s });

  return signer === address ? { address, at, postId } : null;
};

/**
 * Reports and the staff verdict on top of the content checks (evaluatePostTrust). Nothing here hides a post: a
 * confirmed one is flagged, enough reports make it `caution`, and a dismissal leaves the content checks alone.
 */
export const applyReports = (
  trust: PostTrust,
  { reports, verdict }: { reports: number; verdict: PostVerdict | null },
): PostTrust => {
  if (verdict === 'confirmed') {
    return {
      ...trust,
      flags: [
        fbs(
          'Confirmed as misinformation by xrpeco staff',
          'Board trust flag: staff confirmed a report',
        ),
        ...trust.flags,
      ],
      guidance: fbs(
        'Staff checked this post against official sources and found it misleading. Do not act on it; check the official alerts (/news).',
        'Board trust: guidance for a post staff confirmed as misinformation',
      ),
      level: 'flagged',
      score: Math.min(trust.score, 10),
    };
  }

  if (verdict === 'dismissed' || reports < REPORT_THRESHOLD) {
    return trust;
  }

  return {
    ...trust,
    flags: [
      ...trust.flags,
      fbs(
        ['Reported ', fbs.param('count', reports), ' times as possible misinformation'],
        'Board trust flag: several funded wallets reported the post; the param is how many reports',
      ),
    ],
    guidance:
      trust.flags.length > 0
        ? trust.guidance
        : fbs(
            'This post was reported several times. Until staff review it, check it against the official alerts (/news).',
            'Board trust: guidance for a post that was reported several times',
          ),
    level: trust.level === 'flagged' ? 'flagged' : 'caution',
    // Each report takes 10 points, but reports alone stay in the caution band (above 30); only content rules or a
    // staff confirmation reach `flagged`.
    score:
      trust.level === 'flagged'
        ? trust.score
        : Math.max(CAUTION_FLOOR, trust.score - REPORT_PENALTY * reports),
  };
};
