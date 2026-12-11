import * as v from 'valibot';
import type { ToolResult } from './schema.ts';

type PromptKey =
  | 'alert_pref'
  | 'box_donate'
  | 'box_money'
  | 'box_pledge'
  | 'box_trust'
  | 'boxes_all'
  | 'boxes_near'
  | 'explain_tx'
  | 'family_safety'
  | 'my_gifts'
  | 'my_hanko'
  | 'pay_offline'
  | 'receive_offline'
  | 'relief_check'
  | 'safe_offline'
  | 'safety_report'
  | 'shelters'
  | 'sonae_pledge'
  | 'verify_gift'
  | 'what_sonae';

export type Box = { id: string; kind: string; title: string };

// `household`: the /relief selection a relief_check chip asks about; without it the chip names the sample hh-sato.
export type Prompt = { box?: Box; household?: string; key: PromptKey };

const FOLLOW_UP_MAX = 4;

type Screen = { alert: boolean; box: Box | null; household?: string; page?: string };

export const quickPrompts = ({ alert, box, household, page }: Screen): Array<Prompt> =>
  box
    ? [
        { box, key: 'box_trust' },
        { box, key: 'box_money' },
        { box, key: box.kind === 'SONAE' ? 'box_pledge' : 'box_donate' },
        { key: alert ? 'alert_pref' : 'verify_gift' },
      ]
    : page?.startsWith('/tx/')
      ? [{ key: 'explain_tx' }, { key: 'verify_gift' }, { key: 'my_gifts' }, { key: 'boxes_near' }]
      : page === '/relief'
        ? [
            { household, key: 'relief_check' },
            { key: 'verify_gift' },
            { key: 'boxes_near' },
            { key: 'what_sonae' },
          ]
        : alert
          ? [
              { key: 'alert_pref' },
              { key: 'shelters' },
              { key: 'safe_offline' },
              { key: 'pay_offline' },
            ]
          : [
              { key: 'boxes_near' },
              { key: 'sonae_pledge' },
              { key: 'my_gifts' },
              { key: 'shelters' },
              { key: 'safety_report' },
            ];

const boxRow = v.object({ id: v.string(), kind: v.string(), title: v.string() });
const boxRows = v.array(boxRow);
const alertsResult = v.object({ alerts: v.array(v.unknown()) });

const boxPrompts = (box: Box): Array<Prompt> => [
  { box, key: box.kind === 'SONAE' ? 'box_pledge' : 'box_donate' },
  { box, key: 'box_money' },
];

const GUIDE_NEXT = new Map<string, Array<PromptKey>>([
  ['family_safety', ['safe_offline']],
  ['hanko', ['verify_gift', 'boxes_near']],
  ['offline_pay', ['receive_offline', 'safe_offline']],
  ['offline_receive', ['pay_offline']],
  ['proxy', ['family_safety']],
  ['safety_report', ['family_safety', 'pay_offline']],
  ['sonae', ['boxes_near']],
  ['verify_gift', ['my_hanko', 'boxes_near']],
]);

const nextFor = ({ alert }: { alert: boolean }, step: ToolResult): Array<Prompt> => {
  if ('error' in step) {
    return [];
  }

  const { result } = step;

  switch (step.name) {
    case 'find_campaigns': {
      const rows = v.safeParse(boxRows, result);

      if (!rows.success || rows.output.length === 0) {
        return [{ key: 'boxes_all' }];
      }

      const [first] = rows.output;

      return [
        { box: first, key: 'box_trust' },
        ...(first.kind === 'RELIEF' ? [{ box: first, key: 'box_donate' as const }] : []),
        ...(rows.output.some((row) => row.kind === 'SONAE')
          ? [{ key: 'what_sonae' as const }]
          : []),
      ];
    }

    case 'get_campaign': {
      const box = v.safeParse(boxRow, result);

      return box.success ? [...boxPrompts(box.output), { key: 'verify_gift' }] : [];
    }

    case 'prepare_donation':
      return [{ key: 'my_gifts' }, { key: 'my_hanko' }];

    case 'my_gifts':
      return [{ key: 'boxes_near' }, { key: 'my_hanko' }];

    case 'verify_tx':
      return [{ key: 'my_hanko' }, { key: 'boxes_near' }];

    case 'explain_tx':
      return [{ key: 'my_gifts' }, { key: 'verify_gift' }];

    case 'latest_alerts': {
      const alerts = v.safeParse(alertsResult, result);
      const quiet = alerts.success && alerts.output.alerts.length === 0;

      return quiet && !alert
        ? [{ key: 'boxes_near' }, { key: 'what_sonae' }]
        : [{ key: 'shelters' }, { key: 'safe_offline' }, { key: 'pay_offline' }];
    }

    case 'shelters_near':
      return [{ key: 'safe_offline' }, { key: 'pay_offline' }, { key: 'alert_pref' }];

    case 'evaluate_relief_eligibility': {
      const relief = v.safeParse(v.object({ eligible: v.boolean() }), result);

      return relief.success && relief.output.eligible
        ? [{ key: 'verify_gift' }, { key: 'what_sonae' }]
        : [{ key: 'boxes_near' }, { key: 'relief_check' }];
    }

    case 'app_guide': {
      const topic = v.safeParse(v.object({ topic: v.string() }), result);

      return (topic.success ? (GUIDE_NEXT.get(topic.output.topic) ?? []) : []).map((key) => ({
        key,
      }));
    }

    default:
      return [];
  }
};

const identity = (prompt: Prompt) =>
  `${prompt.key}:${prompt.box?.id ?? ''}:${prompt.household ?? ''}`;

/**
 * Deterministic next questions from what the agent just did, newest tool first. When the tools gave nothing to go
 * on (all failed, or the model answered without one), the screen's own starters fill in.
 */
export const toolFollowUps = (steps: ReadonlyArray<ToolResult>, screen: Screen): Array<Prompt> => {
  const fromTools = steps.toReversed().flatMap((step) => nextFor(screen, step));
  const seen = new Set<string>();

  return (fromTools.length > 0 ? fromTools : quickPrompts(screen)).filter((prompt) => {
    const id = identity(prompt);

    return !seen.has(id) && Boolean(seen.add(id));
  });
};

// Model-written follow-ups ride at the end of the answer: <suggestions>["…","…"]</suggestions>.
const OPEN = '<suggestions>';
const CLOSE = '</suggestions>';

const SUGGESTION_MAX_CHARS = 80;

// A chip is sent as the user's own words, so one that names an address or a link would let a forged answer steer a
// payment or a click; it is dropped.
const UNSAFE = /r[1-9A-HJ-NP-Za-km-z]{24,34}|https?:|www\.|[<>`]/i;

const suggestions = v.pipe(
  v.string(),
  v.parseJson(),
  v.array(v.unknown()),
  v.transform((items) =>
    items
      .flatMap((item) => (v.is(v.string(), item) ? [item] : []))
      .map((item) => item.replaceAll(/\s+/g, ' ').trim())
      .filter(
        (item) => item.length > 0 && item.length <= SUGGESTION_MAX_CHARS && !UNSAFE.test(item),
      ),
  ),
);

/** While the answer streams, a trailing `<sugg` must not flash as text. */
const withoutPartialOpen = (text: string) => {
  for (let length = Math.min(OPEN.length - 1, text.length); length > 0; length--) {
    if (OPEN.startsWith(text.slice(-length))) {
      return text.slice(0, -length).trimEnd();
    }
  }

  return text;
};

export const splitSuggestions = (raw: string) => {
  const open = raw.lastIndexOf(OPEN);

  if (open === -1) {
    return { suggestions: [], text: withoutPartialOpen(raw) };
  }

  const close = raw.indexOf(CLOSE, open);
  const text = raw.slice(0, open).trimEnd();

  if (close === -1) {
    return { suggestions: [], text };
  }

  const parsed = v.safeParse(suggestions, raw.slice(open + OPEN.length, close));

  return { suggestions: parsed.success ? parsed.output : [], text };
};

const MODEL_MAX = 2;

/**
 * Model suggestions first (they read the answer), at most MODEL_MAX so the tool mapping, which carries the actions
 * (donate, pledge, shelters), always keeps a chip; no repeats, nothing the user just asked.
 */
export const mergeFollowUps = (
  model: ReadonlyArray<string>,
  mapped: ReadonlyArray<string>,
  asked: string,
): Array<string> => {
  const unique = (texts: ReadonlyArray<string>) =>
    [...new Set(texts)].filter((text) => text !== asked.trim());

  // Dedupe before the cut: a model chip past MODEL_MAX is not shown, so it must not hide the same mapped chip.
  return unique([...unique(model).slice(0, MODEL_MAX), ...mapped]).slice(0, FOLLOW_UP_MAX);
};
