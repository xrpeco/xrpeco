import * as v from 'valibot';
import { notice } from './chatState.ts';
import { jsonValue, toolResult } from './schema.ts';

const stepData = v.object({ args: jsonValue, id: v.number(), name: v.string() });
const toolData = v.object({ id: v.number(), result: toolResult });
const fallbackData = v.object({ reason: v.string() });
const noticeData = v.object({ code: notice });

const json = <T extends v.GenericSchema>(schema: T) => v.pipe(v.string(), v.parseJson(), schema);

export const agentEventName = v.picklist(['step', 'tool', 'fallback', 'notice', 'message']);

export type AgentEventName = v.InferOutput<typeof agentEventName>;

// `message` is the stream's default event: a model chunk, kept as text for chunkText.
export const agentEvent = v.variant('event', [
  v.object({ data: json(stepData), event: v.literal('step') }),
  v.object({ data: json(toolData), event: v.literal('tool') }),
  v.object({ data: json(fallbackData), event: v.literal('fallback') }),
  v.object({ data: json(noticeData), event: v.literal('notice') }),
  v.object({ data: v.string(), event: v.literal('message') }),
]);
