import { afterEach } from 'vite-plus/test';

// console.ts for the browser project: Vite does not ship `node:util` to the browser, so arguments are joined as is.
const unexpected: Array<string> = [];

for (const level of ['warn', 'error'] as const) {
  const original = console[level].bind(console);

  console[level] = (...args: Array<unknown>) => {
    unexpected.push(`console.${level}: ${args.join(' ').split('\n')[0]}`);
    original(...args);
  };
}

afterEach(() => {
  const found = unexpected.splice(0);

  if (found.length > 0) {
    throw new Error(`unexpected console output:\n${found.join('\n')}`);
  }
});
