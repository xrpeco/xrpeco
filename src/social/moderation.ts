import { fbs } from 'fbtee';
// Sets up fbtee, so the `fbs` text below also works in API routes and tests, not only in pages.
import '../lib/localeSetup.ts';
import * as v from 'valibot';

// No 'verified' level: an address list is no proof of who posts. Bring it back only for an account whose key the operator holds.
const TRUST_LEVELS = ['unverified', 'caution', 'flagged'] as const;

export type TrustLevel = (typeof TRUST_LEVELS)[number];

export const postTrust = v.object({
  flags: v.array(v.string()),
  guidance: v.string(),
  level: v.picklist(TRUST_LEVELS),
  officialSourceUrl: v.optional(v.string()),
  score: v.number(),
});

export type PostTrust = v.InferOutput<typeof postTrust>;

const OFFICIAL_DOMAINS = ['go.jp', 'lg.jp', 'nhk.or.jp', 'xrp.eco'];

// The host decides, not the whole URL: `xrp.eco.evil.example` or `evil.example/www.jma.go.jp` are outside links.
const isOfficialHost = (url: string) => {
  try {
    const host = new URL(url).hostname.toLowerCase();

    return OFFICIAL_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`));
  } catch {
    return false;
  }
};

const outsideLink = {
  test: (body: string) =>
    (body.match(/https?:\/\/[^\s<>"'）」]+/gi) ?? []).some((url) => !isOfficialHost(url)),
};

// Text is a function so fbs reads the language at evaluation time, not when the module loads.
type RiskRule = {
  guidance: () => string;
  // A RegExp, or anything else that answers `test` the same way.
  pattern: { test: (body: string) => boolean };
  penalty: number;
  reason: () => string;
};

// Known Japanese disaster misinformation, scam, and unverified rumor patterns (2016 Kumamoto / 2024 Noto / urban quakes).
const RISK_RULES: ReadonlyArray<RiskRule> = [
  {
    guidance: () =>
      fbs(
        'A typical hoax repeated after past earthquakes. Check the official notices of the city and the zoo.',
        'Board trust: guidance for an animal-escape rumor',
      ),
    pattern: /(ライオン|猛獣|ワニ|トラ).*(逃げ|脱走|放たれ)/i,
    penalty: 55,
    reason: () =>
      fbs(
        'Matches the animal-escape hoaxes common in past disasters',
        'Board trust flag: animal-escape rumor',
      ),
  },
  {
    guidance: () =>
      fbs(
        'Do not answer requests on the board to send money to personal accounts or outside links. Use only verified donation boxes (/c/...).',
        'Board trust: guidance for a direct-transfer scam',
      ),
    pattern:
      /(PayPay|口座番号|振込先|今すぐ送金|暗号資産を送|倍にして返|寄付はこちら.*https?:\/\/)/i,
    penalty: 60,
    reason: () =>
      fbs(
        'Looks like a request for personal transfers or a scam',
        'Board trust flag: direct-transfer scam',
      ),
  },
  {
    guidance: () =>
      fbs(
        'Always check “please share” posts and second-hand danger reports against primary sources from the JMA and the city (/news).',
        'Board trust: guidance for an unverified panic chain',
      ),
    pattern: /(拡散希望|RT希望|友達の友達|知り合いの消防|絶対に来る|人工地震|暴動が起き)/i,
    penalty: 35,
    reason: () =>
      fbs(
        'Hearsay, calls to share, or panic with no source',
        'Board trust flag: unverified panic chain',
      ),
  },
  {
    guidance: () =>
      fbs(
        'Outside links may be short links or phishing. Check that the domain is official (.go.jp, .lg.jp, jma.go.jp).',
        'Board trust: guidance for an unverified external link',
      ),
    pattern: outsideLink,
    penalty: 25,
    reason: () =>
      fbs('Contains a link outside official domains', 'Board trust flag: unverified external link'),
  },
  {
    guidance: () =>
      fbs(
        'For claims of wide-area collapse or flooding, look for confirmation on the official damage map (/map) and in JMA reports (/disaster).',
        'Board trust: guidance for an overstated collapse claim',
      ),
    pattern: /(東京全滅|完全に水没|全域が崩壊|原発が爆発|水道に毒)/i,
    penalty: 50,
    reason: () =>
      fbs(
        'Extreme damage claims with no evidence, or a hoax',
        'Board trust flag: overstated collapse claim',
      ),
  },
];

/**
 * Deterministic misinformation & governance evaluator for signed bulletin board posts.
 * Never deletes signed posts silently: attaches transparent trust badges, risk reasons,
 * and links to official primary sources so the board stays decentralized yet governed.
 */
export const evaluatePostTrust = ({
  body,
  hasLocation,
  hasPhoto,
}: {
  body: string;
  hasLocation?: boolean;
  hasPhoto?: boolean;
}): PostTrust => {
  const matched = RISK_RULES.filter((rule) => rule.pattern.test(body));

  let score = 70;

  if (hasLocation) {
    score += 8;
  }

  if (hasPhoto) {
    score += 7;
  }

  for (const rule of matched) {
    score -= rule.penalty;
  }

  score = Math.max(0, Math.min(100, score));

  if (matched.length > 0) {
    return {
      flags: matched.map((rule) => rule.reason()),
      guidance: matched[0].guidance(),
      level: score <= 30 ? 'flagged' : 'caution',
      officialSourceUrl: '/news',
      score,
    };
  }

  return {
    flags: [],
    guidance: fbs(
      'The XRPL signature protects this post from tampering. For important decisions such as evacuating, also check the official alerts (/news).',
      'Board trust: guidance for an ordinary signed post',
    ),
    level: 'unverified',
    officialSourceUrl: '/news',
    score,
  };
};
