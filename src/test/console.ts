import { format } from 'node:util';
import { afterEach } from 'vite-plus/test';

// An unexpected console.warn or console.error fails the test, so a regression cannot hide in the noise. A log that is
// the behavior under test is asserted with `vi.spyOn(console, …).mockImplementation(…)`, which replaces this wrapper.
const unexpected: Array<string> = [];
const allowed: Array<{ level: 'warn' | 'error'; match: RegExp | string }> = [];

/** Permit expected incidental console output matching `match` for the current test only. */
export const allowConsole = (level: 'warn' | 'error', match: RegExp | string) => {
  allowed.push({ level, match });
};

for (const level of ['warn', 'error'] as const) {
  const original = console[level].bind(console);

  console[level] = (...args: Array<unknown>) => {
    const line = format(...args).split('\n')[0] ?? '';
    const permitted = allowed.some(
      (entry) =>
        entry.level === level &&
        (typeof entry.match === 'string' ? line.includes(entry.match) : entry.match.test(line)),
    );
    if (!permitted) {
      unexpected.push(`console.${level}: ${line}`);
      original(...args);
    }
  };
}

afterEach(() => {
  allowed.length = 0;
  const found = unexpected.splice(0);

  if (found.length > 0) {
    throw new Error(`unexpected console output:\n${found.join('\n')}`);
  }
});
