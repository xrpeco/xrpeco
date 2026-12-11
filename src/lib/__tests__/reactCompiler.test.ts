import { globSync, readFileSync } from 'node:fs';
import { transform } from 'oxc-transform-react';
import { expect, test } from 'vite-plus/test';

// oxc-transform-react 0.156 compiled `: 0n` to `: undefined` once the React Compiler memoized the value, so every
// donation box without totals threw "Cannot mix BigInt and other types" (src/ui/CampaignCard.tsx). This runs the
// same transform @vitejs/plugin-react runs with `compiler: true` on the smallest component that showed it.
test('the React Compiler keeps BigInt literals', async () => {
  const source = `export default function Total({ value }: { value: string | null }) {
  const total = value ? BigInt(value) : 0n;
  return <span>{String(total * 2n)}</span>;
}`;

  const { code, fatal } = await transform('Total.tsx', source, {
    jsx: { runtime: 'automatic' },
    reactCompiler: {},
  });

  expect(fatal).toBeFalsy();
  expect(code).toMatch(/:\s*0n\b/);
  expect(code).not.toMatch(/:\s*undefined\b/);
});

// The compiler skips a component it cannot handle and says so only as a recoverable diagnostic, so the component
// silently re-renders without memoization. Seen here: `try`/`finally`, an `import()` and a `throw` inside `try`.
// This is the shipped compiler (react-doctor's check uses Babel's, which also refuses BigInt literals that this one
// compiles). fbtee rewrites `<fbt:param>` before the compiler runs, so namespace tags are let through here.
test('every component and hook compiles under the React Compiler', async () => {
  const files = globSync(['pages/**/*.tsx', 'src/**/*.tsx', 'src/**/use*.ts'], {
    exclude: (path) => path.includes('__tests__'),
  });

  const skipped = await Promise.all(
    files.map(async (file) => {
      const { errors } = await transform(file, readFileSync(file, 'utf8'), {
        jsx: { runtime: 'automatic', throwIfNamespace: false },
        reactCompiler: { reportDiagnostics: true },
      });

      return errors.map((error) => `${file}: ${error.message.split('\n')[0]}`);
    }),
  );

  expect(files.length).toBeGreaterThan(100);
  expect(skipped.flat()).toEqual([]);
});
