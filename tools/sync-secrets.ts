/* eslint-disable no-console -- a command-line tool whose output is the report */
import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { planSecrets, readSecretNames, readStackSecrets } from './secrets.ts';

// `vp run secrets:sync [--dry-run] [--rotate NAME ...]`: puts the `xrpeco-infra` prod stack's secrets
// (alchemy.run.ts) into the Worker with `void secret put`, only the names it does not have yet unless --rotate names
// them. Always prod: `void secret` only reaches the deployed Worker, so another stage's values must never land there.
// Values travel through pipes only, never argv, the screen or a log.

const { values } = parseArgs({
  options: {
    'dry-run': { type: 'boolean' },
    rotate: { multiple: true, type: 'string' },
  },
});

const run = (args: Array<string>, input?: string) => {
  const result = spawnSync('vp', ['exec', ...args], {
    encoding: 'utf8',
    input,
    stdio: ['pipe', 'pipe', 'inherit'],
  });

  if (result.status !== 0) {
    // stdout is not echoed: for `alchemy state read` it holds the secrets.
    throw new Error(
      `\`${args.slice(0, 3).join(' ')}\` exited with ${result.status ?? result.signal}.`,
    );
  }

  return result.stdout;
};

const stack = readStackSecrets(
  run(['alchemy', 'state', 'read', 'xrpeco-infra/prod/output', '--reveal', '--no-input']),
);

const existing = readSecretNames(run(['void', 'secret', 'list']));
const plan = planSecrets(stack, existing, new Set(values.rotate));

for (const { action, name } of plan) {
  if (action === 'keep') {
    console.log(`keep    ${name}  (already set; --rotate ${name} replaces it)`);
  } else if (action === 'empty') {
    console.log(`skip    ${name}  (empty in the stack: see "TURN の鍵" in docs/maintenance.md)`);
  } else {
    console.log(`${values['dry-run'] ? 'would ' : ''}${action.padEnd(7)} ${name}`);

    if (!values['dry-run']) {
      // No trailing newline: `void secret put` stores stdin byte for byte.
      run(['void', 'secret', 'put', name], stack.get(name));
    }
  }
}
