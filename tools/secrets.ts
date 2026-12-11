import { stripVTControlCharacters } from 'node:util';
import * as v from 'valibot';
import { TURNSTILE_TEST_KEYS } from '../src/lib/turnstile.ts';

// The pure halves of `vp run secrets:sync` (tools/sync-secrets.ts) and `vp run env:init` (tools/env-init.ts).
// Neither ever prints a value: only names leave this module.

/**
 * `alchemy state read --reveal` writes a `Redacted` value as `{ "__redacted__": <plaintext> }`
 * (alchemy src/State/StateEncoding.ts). Without `--reveal`, alchemy masks it as
 * `{ "__redacted__": "<redacted>" }` (alchemy src/Cli/commands/state.ts); that masked shape
 * decodes to the literal `"<redacted>"` here, so run this only with `--reveal`.
 */
const stackSecret = v.union([
  v.string(),
  v.pipe(
    v.object({ __redacted__: v.string() }),
    v.transform((redacted) => redacted.__redacted__),
  ),
]);

const stackOutput = v.object({ secrets: v.record(v.string(), stackSecret) });

const SECRET_NAME = /^[A-Z][A-Z0-9_]*$/;

/**
 * The `secrets` of the `xrpeco-infra` stack output, from the stdout of `alchemy state read --reveal`. The CLI logs on
 * the same stream before the JSON, so the document starts at the first line that is exactly `{`.
 */
export const readStackSecrets = (stdout: string): Map<string, string> => {
  const lines = stdout.split('\n');
  const start = lines.indexOf('{');

  if (start === -1) {
    throw new Error('alchemy printed no stack output. Deploy the stack first: vp run infra:deploy');
  }

  const output = v.safeParse(stackOutput, JSON.parse(lines.slice(start).join('\n')));

  if (!output.success) {
    throw new Error(
      'The stack output has no string `secrets`. Deploy the current alchemy.run.ts first: vp run infra:deploy',
    );
  }

  const masked = Object.entries(output.output.secrets)
    .filter(([, value]) => value === '<redacted>')
    .map(([name]) => name);

  if (masked.length > 0) {
    throw new Error(
      `Stack secrets are masked as "<redacted>" (${masked.join(', ')}). Pass --reveal to \`alchemy state read\`.`,
    );
  }

  return new Map(Object.entries(output.output.secrets));
};

/** The names in `void secret list`, which draws them inside a box. */
export const readSecretNames = (stdout: string) =>
  new Set(
    stdout
      .split('\n')
      .map((line) => stripVTControlCharacters(line).replaceAll('│', '').trim())
      .filter((line) => SECRET_NAME.test(line)),
  );

type SecretStep =
  | { action: 'put' | 'rotate'; name: string }
  | { action: 'keep' | 'empty'; name: string };

/**
 * What to do with each stack secret. A name the Worker already has is kept unless it is named in `rotate`:
 * a new MATCH_SECRET orphans the fulfillments of every open matching escrow, a new BETTER_AUTH_SECRET signs everyone
 * out, and a new ECO_CHALLENGE_SECRET voids every challenge in flight.
 */
export const planSecrets = (
  stack: ReadonlyMap<string, string>,
  existing: ReadonlySet<string>,
  rotate: ReadonlySet<string>,
): Array<SecretStep> => {
  const unknown = [...rotate].filter((name) => !stack.has(name));

  if (unknown.length > 0) {
    throw new Error(
      `--rotate names no stack secret: ${unknown.join(', ')}. Known: ${[...stack.keys()].join(', ')}`,
    );
  }

  return [...stack.keys()].toSorted().map((name): SecretStep => {
    if (stack.get(name) === '') {
      return { action: 'empty', name };
    }

    if (rotate.has(name)) {
      return { action: 'rotate', name };
    }

    return { action: existing.has(name) ? 'keep' : 'put', name };
  });
};

type Generators = {
  /** A new testnet family seed: the faucet funds an unknown distribution account from the public faucet on first use. */
  faucetSeed: () => string;
  random: () => string;
};

/** Filled by `env:init` when empty: random secrets, Cloudflare's always-pass Turnstile test keys, a faucet account. */
const generated = ({ faucetSeed, random }: Generators) =>
  new Map([
    ['BETTER_AUTH_SECRET', random],
    ['ECO_CHALLENGE_SECRET', random],
    ['MATCH_SECRET', random],
    ['TURNSTILE_E2E_TOKEN', random],
    ['TURNSTILE_SECRET_KEY', () => TURNSTILE_TEST_KEYS.alwaysPass.secret],
    ['TURNSTILE_SITE_KEY', () => TURNSTILE_TEST_KEYS.alwaysPass.siteKey],
    ['XRPL_FAUCET_SEED', faucetSeed],
    // Cranes and release credentials need their own issuer; on testnet crons/_verifier.ts opens it from the public faucet.
    ['XRPL_VERIFIER_SEED', faucetSeed],
  ]);

const assignment = /^([A-Z][A-Z0-9_]*)=(.*)$/;

/**
 * The `.env` for this checkout: env.example when there is none, every key env.example has that `.env` lacks appended
 * with its example value, and the generated keys filled where empty. A value already in `.env` is never changed.
 */
export const initEnv = (example: string, current: string | undefined, make: Generators) => {
  const lines = (current ?? example).split('\n');
  const present = new Set(lines.map((line) => assignment.exec(line)?.[1]).filter(Boolean));

  const added = example.split('\n').filter((line) => {
    const name = assignment.exec(line)?.[1];

    return name !== undefined && !present.has(name);
  });

  if (added.length > 0) {
    if (lines.at(-1) === '') {
      lines.pop();
    }

    lines.push('', '# Added from env.example by `vp run env:init`.', ...added, '');
  }

  const fill = generated(make);
  const filled: Array<string> = [];

  const text = lines
    .map((line) => {
      const match = assignment.exec(line);
      const make = match && match[2].trim() === '' ? fill.get(match[1]) : undefined;

      if (!match || !make) {
        return line;
      }

      filled.push(match[1]);

      return `${match[1]}=${make()}`;
    })
    .join('\n');

  return {
    added: added.map((line) => assignment.exec(line)![1]),
    filled,
    text,
  };
};
