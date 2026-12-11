import * as v from 'valibot';
import { storedAtom } from '../lib/storage.ts';
import { jsonValue, toolResult } from './schema.ts';

// `payment` is set before the passkey prompt and kept with the conversation, so a remount or a second click cannot
// sign the same prepared donation twice. `hash: null` means the outcome is unknown.
export const payment = v.object({ hash: v.nullable(v.string()) });

export const step = v.object({
  args: jsonValue,
  id: v.number(),
  name: v.string(),
  payment: v.optional(payment),
  result: v.optional(toolResult),
});

// Sent by /api/agent when a guard changed the answer: an address it hid, or a lookup budget it hit.
export const notice = v.picklist(['address_hidden', 'time_budget', 'tool_budget']);

export const turn = v.object({
  content: v.string(),
  fallback: v.optional(v.string()),
  notices: v.optional(v.array(notice)),
  role: v.picklist(['assistant', 'user']),
  steps: v.optional(v.array(step)),
});

export type Payment = v.InferOutput<typeof payment>;

export type Step = v.InferOutput<typeof step>;

export type Turn = v.InferOutput<typeof turn>;

// Per tab, so the floating chat and /agent keep one conversation across pages and forget it with the tab.
export const turnsAtom = storedAtom<Array<Turn>>(
  'eco:agent-chat',
  v.array(turn),
  [],
  'sessionStorage',
);

/** Parses the JSON text of a stream event or tool answer. */
export const parseData = <T extends v.GenericSchema>(schema: T, data: string) =>
  v.parse(v.pipe(v.string(), v.parseJson(), schema), data);
