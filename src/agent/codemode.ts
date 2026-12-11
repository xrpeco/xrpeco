import { type CodemodeTool, InlineCodemodeSandbox } from '@earendil-works/pi-codemode/portable';
import quickjsWasm from 'quickjs-wasi/quickjs.wasm';
import * as v from 'valibot';
import type { JsonRecord, JsonValue } from 'xrp-dev/x402';
import { jsonValue } from './schema.ts';

export const CODEMODE_MAX_CALLS = 6;
export const CODEMODE_MAX_CODE_CHARS = 8000;
const CODEMODE_INTERRUPT_BUDGET = 300;
const CODEMODE_MEMORY_LIMIT_BYTES = 16 * 1024 * 1024;
export const CODEMODE_TIMEOUT_MS = 10_000;
export const CODEMODE_MAX_OUTPUT_CHARS = 32_000;
const CODEMODE_MAX_LOG_LINES = 50;
export const CODEMODE_MAX_LOG_CHARS = 8000;

export type CodemodeTarget<Context> = {
  description: string;
  invoke: (input: JsonValue, context: Context) => Promise<JsonValue>;
  name: string;
  outputSchema: JsonRecord;
  parameters: JsonRecord;
};

export const codemodeOutputSchema = v.object({
  calls: v.array(
    v.object({
      durationMs: v.number(),
      name: v.string(),
      status: v.picklist(['cancelled', 'error', 'ok']),
    }),
  ),
  logs: v.array(v.string()),
  value: jsonValue,
});

type CodemodeRunOutput = v.InferOutput<typeof codemodeOutputSchema>;

// `message` and `stack` come from QuickJS, never the host: a script frame reads `codemode.js:<line>:<column>` and the
// wrapper shares line 1 with the script, so the line is the model's own.
export const safeErrorMessage = (error: {
  kind: string;
  message: string;
  name?: string;
  stack?: string;
}) => {
  if (error.kind === 'timeout') {
    // Polls stop a script that computes; the deadline stops one that waits (a slow tool). The fixes differ.
    return error.message.includes('interrupt budget')
      ? 'Code execution exceeded its CPU limit; loop over less data or filter inside the tools.'
      : `Code execution exceeded its ${CODEMODE_TIMEOUT_MS / 1000} s time limit, usually a slow tool; retry or call fewer tools.`;
  }

  if (error.kind === 'aborted') {
    return 'Code execution was aborted.';
  }

  if (error.kind === 'sandbox') {
    return 'Sandbox execution failed.';
  }

  const head = error.name ? `${error.name}: ${error.message}` : error.message;
  const line = error.stack?.match(/codemode\.js:(\d+)/)?.[1];

  return `${head.slice(0, 500)}${line ? ` (line ${line})` : ''}`;
};

const collectLogs = (output: ReadonlyArray<{ text?: string; type: string }>): Array<string> => {
  const logs: Array<string> = [];
  let chars = 0;

  for (const item of output) {
    if (item.type !== 'text' || typeof item.text !== 'string') {
      continue;
    }

    if (logs.length >= CODEMODE_MAX_LOG_LINES) {
      break;
    }

    const remaining = CODEMODE_MAX_LOG_CHARS - chars;

    if (remaining <= 0) {
      break;
    }

    const line = item.text.length > remaining ? item.text.slice(0, remaining) : item.text;
    logs.push(line);
    chars += line.length;
  }

  return logs;
};

export const runCodemode = async <Context>(
  code: string,
  targets: ReadonlyArray<CodemodeTarget<Context>>,
  context: Context,
  onCall?: (name: string, outcome: 'failed' | 'ok', ms: number) => void,
): Promise<CodemodeRunOutput> => {
  if (code.length === 0 || code.length > CODEMODE_MAX_CODE_CHARS) {
    throw new Error(`Code must be between 1 and ${CODEMODE_MAX_CODE_CHARS} characters.`);
  }

  let callCount = 0;

  const tools: Array<CodemodeTool> = targets.map((target) => ({
    description: target.description,
    execute: async (rawArgs) => {
      // Reserve a slot synchronously before awaiting so Promise.all cannot fan out past the cap.
      callCount += 1;

      if (callCount > CODEMODE_MAX_CALLS) {
        throw new Error(`At most ${CODEMODE_MAX_CALLS} tool calls per run_code execution.`);
      }

      const started = Date.now();

      try {
        const args = v.parse(jsonValue, rawArgs ?? {});
        const result = await target.invoke(args, context);
        onCall?.(target.name, 'ok', Date.now() - started);

        return result;
      } catch (error) {
        onCall?.(target.name, 'failed', Date.now() - started);
        throw error instanceof Error ? error : new Error(String(error));
      }
    },
    inputSchema: target.parameters,
    name: target.name,
    outputSchema: target.outputSchema,
  }));

  const sandbox = new InlineCodemodeSandbox({
    interruptBudget: CODEMODE_INTERRUPT_BUDGET,
    memoryLimitBytes: CODEMODE_MEMORY_LIMIT_BYTES,
    timeoutMs: CODEMODE_TIMEOUT_MS,
    tools,
    wasm: quickjsWasm,
  });

  try {
    const result = await sandbox.execute(code);

    if (!result.ok) {
      throw new Error(safeErrorMessage(result.error));
    }

    const normalized: unknown = result.value === undefined ? null : result.value;
    const serialized = JSON.stringify(normalized);

    if (serialized === undefined) {
      throw new Error('Return value must be JSON-serializable.');
    }

    if (serialized.length > CODEMODE_MAX_OUTPUT_CHARS) {
      throw new Error(
        `Result exceeds ${CODEMODE_MAX_OUTPUT_CHARS} characters; filter or summarize inside the script.`,
      );
    }

    return {
      calls: result.calls.map(({ durationMs, name, status }) => ({
        durationMs: Math.round(durationMs),
        name,
        status,
      })),
      logs: collectLogs(result.output),
      value: v.parse(jsonValue, JSON.parse(serialized)),
    };
  } finally {
    await sandbox.close();
  }
};
