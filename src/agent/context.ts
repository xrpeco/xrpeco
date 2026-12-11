import * as v from 'valibot';
import { isValidClassicAddress } from 'xrp-dev/address';
import { CAMPAIGN_ID } from '../campaign/id.ts';
import { MOCK_HOUSEHOLDS } from '../demo/scenario.ts';
import AvailableLanguages from '../lib/AvailableLanguages.tsx';
import { PREFECTURES } from '../lib/prefectures.ts';
import { txHashFrom } from './explain.ts';
import type { Box } from './followUps.ts';

const LANGUAGES = new Map([
  ['en-US', 'English'],
  ['ja-JP', 'Japanese'],
  ['ko-KR', 'Korean'],
  ['vi-VN', 'Vietnamese'],
  ['zh-CN', 'Simplified Chinese'],
]);

/** The sample households of /relief (`?household=`); only these ids reach the model. */
export const householdId = v.picklist(MOCK_HOUSEHOLDS.map((household) => household.id));

// Sent by the page alongside the question. Every field is a hint about the screen, never a fact to report.
export const agentContext = v.object({
  // The person's own public address, so "my gifts" needs no copy-paste. Public by nature; never a key.
  account: v.optional(v.pipe(v.string(), v.check(isValidClassicAddress))),
  alert: v.optional(v.boolean()),
  box: v.optional(CAMPAIGN_ID),
  from: v.optional(v.pipe(v.string(), v.maxLength(120), v.regex(/^\/[\w\-/.%]*$/))),
  household: v.optional(householdId),
  locale: v.optional(v.picklist([...AvailableLanguages.keys()])),
  prefecture: v.optional(v.picklist(PREFECTURES)),
});

type AgentContext = v.InferOutput<typeof agentContext>;

export const languageOf = (locale: string | undefined) => LANGUAGES.get(locale ?? '') ?? 'Japanese';

const receiptOf = (from: string | undefined) =>
  from?.startsWith('/tx/') ? txHashFrom(from) : null;

// The box title is organizer text, so it is JSON-quoted: it cannot end the line and pose as an instruction.
export const contextLines = (context: AgentContext, box: Box | null): Array<string> => [
  ...(context.account
    ? [
        `The user's own public address is ${context.account}; for "my gifts" or "where did my money go", call my_gifts with it.`,
      ]
    : []),
  ...(context.from ? [`The user opened this chat from the page ${context.from}.`] : []),
  ...[receiptOf(context.from)].flatMap((hash) =>
    hash
      ? [
          `The user is on the receipt page of transaction ${hash}; "this transaction" means it, call explain_tx with that hash.`,
        ]
      : [],
  ),
  ...(context.household
    ? [
        `On /relief the user has the sample household ${context.household} selected; "this household" or "my household" means it, call evaluate_relief_eligibility with that id.`,
      ]
    : []),
  ...(box
    ? [
        `The user is looking at the donation box ${JSON.stringify(box.title)} (id ${box.id}, ${box.kind}); "this box" means it, use the id directly.`,
      ]
    : []),
  ...(context.prefecture ? [`The user's prefecture: ${context.prefecture}.`] : []),
  ...(context.alert
    ? [
        'The app shows a critical alert for the user right now: put safety first and check latest_alerts before other advice.',
      ]
    : []),
];
