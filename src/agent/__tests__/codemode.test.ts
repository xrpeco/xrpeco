import * as v from 'valibot';
import { describe, expect, test, vi } from 'vite-plus/test';
import {
  CODEMODE_MAX_CALLS,
  CODEMODE_MAX_CODE_CHARS,
  CODEMODE_MAX_OUTPUT_CHARS,
  type CodemodeTarget,
  codemodeOutputSchema,
  runCodemode,
  safeErrorMessage,
} from '../codemode.ts';

const sampleTargets = (): ReadonlyArray<CodemodeTarget<{ tag: string }>> => [
  {
    description: 'List boxes',
    invoke: async () => [
      { id: 'mashiki', kind: 'RELIEF', prefecture: '熊本県', xrp: 10 },
      { id: 'noto', kind: 'RELIEF', prefecture: '石川県', xrp: 25 },
      { id: 'sonae-1', kind: 'SONAE', prefecture: '東京都', xrp: 5 },
    ],
    name: 'find_campaigns',
    outputSchema: { type: 'array' },
    parameters: { properties: {}, type: 'object' },
  },
  {
    description: 'Read one box',
    invoke: async (input, context) => {
      const id =
        typeof input === 'object' && input !== null && !Array.isArray(input) && 'id' in input
          ? String(input.id)
          : '';

      if (!id) {
        throw new Error('id is required');
      }

      return { id, tag: context.tag, title: `Box ${id}` };
    },
    name: 'get_campaign',
    outputSchema: { type: 'object' },
    parameters: { properties: { id: { type: 'string' } }, required: ['id'], type: 'object' },
  },
];

describe('runCodemode', () => {
  test('chains tools, runs Promise.all, filters locally, captures logs and audits calls', async () => {
    const audited: Array<{ name: string; outcome: string }> = [];

    const out = await runCodemode(
      `
        const boxes = await tools.find_campaigns();
        const relief = boxes.filter((b) => b.kind === 'RELIEF').sort((a, b) => b.xrp - a.xrp);
        console.log('relief_count=' + relief.length);
        const details = await Promise.all(relief.map((b) => tools.get_campaign({ id: b.id })));
        return { ids: details.map((d) => d.id), tag: details[0].tag };
      `,
      sampleTargets(),
      { tag: 'ctx-ok' },
      (name, outcome) => audited.push({ name, outcome }),
    );

    v.parse(codemodeOutputSchema, out);
    expect(out.value).toEqual({ ids: ['noto', 'mashiki'], tag: 'ctx-ok' });
    expect(out.logs).toEqual(['relief_count=2']);
    expect(out.calls.map((c) => c.name)).toEqual([
      'find_campaigns',
      'get_campaign',
      'get_campaign',
    ]);
    expect(audited).toEqual([
      { name: 'find_campaigns', outcome: 'ok' },
      { name: 'get_campaign', outcome: 'ok' },
      { name: 'get_campaign', outcome: 'ok' },
    ]);
  });

  test('normalizes undefined return and exit() to null', async () => {
    const undef = await runCodemode('console.log("hi");', sampleTargets(), { tag: 'x' });
    expect(undef.value).toBeNull();
    expect(undef.logs).toEqual(['hi']);

    const exited = await runCodemode('text("early"); exit(); return 123;', sampleTargets(), {
      tag: 'x',
    });
    expect(exited.value).toBeNull();
    expect(exited.logs).toEqual(['early']);
  });

  test('enforces the tool call cap even under Promise.all fan-out', async () => {
    const invoke = vi.fn<(...args: Array<unknown>) => Promise<{ ok: boolean }>>(async () => ({
      ok: true,
    }));
    const targets: ReadonlyArray<CodemodeTarget<unknown>> = [
      {
        description: 'ping',
        invoke,
        name: 'ping_tool',
        outputSchema: { type: 'object' },
        parameters: { properties: {}, type: 'object' },
      },
    ];

    await expect(
      runCodemode(
        `await Promise.all(Array.from({ length: ${CODEMODE_MAX_CALLS + 4} }, () => tools.ping_tool({}))); return 'done';`,
        targets,
        {},
      ),
    ).rejects.toThrow(`At most ${CODEMODE_MAX_CALLS} tool calls`);

    expect(invoke).toHaveBeenCalledTimes(CODEMODE_MAX_CALLS);
  });

  test('host globals (fetch, process, require, setTimeout, WebAssembly) are undefined in the sandbox', async () => {
    const globals = await runCodemode(
      `return {
        fetch: typeof fetch,
        process: typeof process,
        require: typeof require,
        setTimeout: typeof setTimeout,
        wasm: typeof WebAssembly,
      };`,
      sampleTargets(),
      { tag: 'x' },
    );

    expect(globals.value).toEqual({
      fetch: 'undefined',
      process: 'undefined',
      require: 'undefined',
      setTimeout: 'undefined',
      wasm: 'undefined',
    });
  });

  test('a tool not in the list is refused', async () => {
    await expect(
      runCodemode('return await tools.prepare_donation({ xrp: "1" });', sampleTargets(), {
        tag: 'x',
      }),
    ).rejects.toThrow(/prepare_donation does not exist/);
  });

  test.each([
    { code: 'while (true) {}', error: /CPU limit/, kind: 'a sync infinite loop' },
    { code: 'while (true) await null;', error: /CPU limit/, kind: 'an async microtask loop' },
    {
      code: 'function f() { return f(); } return f();',
      error: /RangeError|stack/i,
      kind: 'deep recursion',
    },
    {
      code: 'const a = []; for (let i = 0; i < 10000; i++) a.push("x".repeat(100000)); return a.length;',
      error: /out of memory|CPU limit/i,
      kind: 'running out of memory',
    },
  ])('$kind is aborted safely', async ({ code, error }) => {
    await expect(runCodemode(code, sampleTargets(), { tag: 'x' })).rejects.toThrow(error);
  });

  test.each([
    { code: '', label: 'empty' },
    { code: ' '.repeat(CODEMODE_MAX_CODE_CHARS + 1), label: 'too long' },
  ])('$label code is refused', async ({ code }) => {
    await expect(runCodemode(code, sampleTargets(), { tag: 'x' })).rejects.toThrow(
      `between 1 and ${CODEMODE_MAX_CODE_CHARS}`,
    );
  });

  test('a result over the size cap is refused', async () => {
    await expect(
      runCodemode(`return "a".repeat(${CODEMODE_MAX_OUTPUT_CHARS + 100});`, sampleTargets(), {
        tag: 'x',
      }),
    ).rejects.toThrow(`Result exceeds ${CODEMODE_MAX_OUTPUT_CHARS} characters`);
  });

  // Literals, not the constants: a raised cap must fail here.
  test('logs stop at 8000 characters and the script still returns', async () => {
    const logged = await runCodemode(
      'for (let i = 0; i < 100; i++) console.log("b".repeat(500)); return "ok";',
      sampleTargets(),
      { tag: 'x' },
    );

    expect(logged.value).toBe('ok');
    expect(logged.logs.join('')).toBe('b'.repeat(8000));
  });

  test('logs stop at 50 lines', async () => {
    const logged = await runCodemode(
      'for (let i = 0; i < 100; i++) console.log("c"); return "ok";',
      sampleTargets(),
      { tag: 'x' },
    );

    expect(logged.logs).toEqual(Array.from({ length: 50 }, () => 'c'));
  });

  test("names the line of the model's own code in a script error, and nothing of the host", async () => {
    await expect(
      runCodemode('const a = 1;\nconst b = 2;\nreturn missing.x;', sampleTargets(), { tag: 'x' }),
    ).rejects.toThrow('ReferenceError: missing is not defined (line 3)');

    await expect(runCodemode('return (;', sampleTargets(), { tag: 'x' })).rejects.toThrow(
      /^SyntaxError: .* \(line 1\)$/,
    );

    // A tool's own failure has no script location and keeps its message as is.
    await expect(
      runCodemode(
        'return await tools.find_campaigns();',
        [
          {
            ...sampleTargets()[0],
            invoke: async () => {
              throw new Error('upstream down');
            },
          },
        ],
        { tag: 'x' },
      ),
    ).rejects.toThrow(/^Error: upstream down$/);
  });
});

describe('safeErrorMessage', () => {
  test('tells an exhausted CPU budget from a slow tool', () => {
    expect(
      safeErrorMessage({
        kind: 'timeout',
        message: 'Execution exceeded its interrupt budget of 300',
      }),
    ).toMatch(/CPU limit/);
    expect(
      safeErrorMessage({ kind: 'timeout', message: 'Execution timed out after 10000 ms' }),
    ).toMatch(/10 s time limit.*slow tool/);
  });

  test('keeps host stack frames out of the message', () => {
    expect(
      safeErrorMessage({
        kind: 'script',
        message: 'boom',
        name: 'Error',
        stack: 'Error: boom\n    at run (/srv/app/src/agent/tools.ts:10:5)',
      }),
    ).toBe('Error: boom');
  });
});
