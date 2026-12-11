import * as v from 'valibot';
import { isValidClassicAddress } from 'xrp-dev/address';
import type { JsonValue } from 'xrp-dev/x402';
import { GIFT_PURPOSE, giftMemo, readMemo } from '../xrpl/meaning.ts';

// Tool input and output cross the wire as JSON (JSON.parse on either side), so they are JSON by construction.
export const jsonValue = v.custom<JsonValue>(() => true);

export const toolResult = v.union([
  v.object({ args: jsonValue, error: v.string(), name: v.string() }),
  v.object({ args: jsonValue, name: v.string(), result: jsonValue }),
]);

export type ToolResult = v.InferOutput<typeof toolResult>;

// The agent prepares, the person signs. A prompt-injected agent can at worst ask for this much, to a campaign.
export const AGENT_MAX_DROPS = 100_000_000n;

const memo = v.object({
  Memo: v.object({ MemoData: v.string(), MemoFormat: v.string(), MemoType: v.string() }),
});

// Read on the client before anything reaches the passkey prompt: the server answer is not trusted blindly.
export const preparedDonation = v.pipe(
  v.object({
    campaign: v.object({ account: v.string(), id: v.string(), title: v.string() }),
    tx: v.object({
      Amount: v.pipe(
        v.string(),
        v.regex(/^\d{1,17}$/),
        v.check((drops) => BigInt(drops) > 0n && BigInt(drops) <= AGENT_MAX_DROPS),
      ),
      Destination: v.pipe(v.string(), v.check(isValidClassicAddress)),
      DestinationTag: v.picklist(Object.values(GIFT_PURPOSE)),
      Memos: v.pipe(v.array(memo), v.length(1)),
      TransactionType: v.literal('Payment'),
    }),
  }),
  v.check(({ campaign, tx }) => campaign.account === tx.Destination),
  v.check(({ campaign, tx }) => readMemo(tx, 'gift', giftMemo)?.box === campaign.id),
);

// Workers AI streams `{response}`; OpenAI-compatible models stream `{choices: [{delta: {content}}]}` and Workers AI
// adds a `response` copy that is a JSON number for digit tokens (`"response":0`), so `content` is read first.
const modelChunk = v.pipe(
  v.string(),
  v.parseJson(),
  v.object({
    choices: v.optional(
      v.array(v.object({ delta: v.optional(v.object({ content: v.optional(v.string()) })) })),
    ),
    response: v.nullish(v.pipe(v.union([v.string(), v.number()]), v.toString())),
  }),
);

export const chunkText = (data: string): string => {
  const chunk = v.safeParse(modelChunk, data);

  return chunk.success
    ? (chunk.output.choices?.[0]?.delta?.content ?? chunk.output.response ?? '')
    : '';
};
