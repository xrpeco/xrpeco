import { expect, test } from 'vite-plus/test';
import { TURNSTILE_TEST_KEYS } from '../../src/lib/turnstile.ts';
import { initEnv, planSecrets, readSecretNames, readStackSecrets } from '../secrets.ts';

test('reads redacted and plain stack secrets past the log lines alchemy prints first', () => {
  const stdout = [
    '[13:40:18.813] INFO: Cloudflare: using environment variables.',
    '{',
    '  "accountId": "abc",',
    '  "secrets": {',
    '    "MATCH_SECRET": { "__redacted__": "m" },',
    '    "TURNSTILE_SITE_KEY": "site"',
    '  }',
    '}',
  ].join('\n');

  expect([...readStackSecrets(stdout)]).toEqual([
    ['MATCH_SECRET', 'm'],
    ['TURNSTILE_SITE_KEY', 'site'],
  ]);
  expect(() => readStackSecrets('[13:40:18.813] ERROR: no state')).toThrow(/infra:deploy/);

  const masked = JSON.stringify(
    { secrets: { MATCH_SECRET: { __redacted__: '<redacted>' } } },
    null,
    2,
  );
  expect(() => readStackSecrets(masked)).toThrow(/--reveal/);
});

test('reads secret names out of the box `void secret list` draws', () => {
  const stdout =
    '╭─Secrets──╮\n│          │\n│    MATCH_SECRET   │\n│    VAPID_SUBJECT  │\n╰──────────╯\n2 secrets\n';

  expect([...readSecretNames(stdout)]).toEqual(['MATCH_SECRET', 'VAPID_SUBJECT']);
});

test('never replaces a secret the Worker has unless it is rotated by name', () => {
  const stack = new Map([
    ['BETTER_AUTH_SECRET', 'a'],
    ['CF_REALTIME_TURN_API_TOKEN', ''],
    ['MATCH_SECRET', 'm'],
    ['TURNSTILE_SITE_KEY', 's'],
  ]);

  const existing = new Set(['BETTER_AUTH_SECRET', 'MATCH_SECRET']);

  expect(planSecrets(stack, existing, new Set())).toEqual([
    { action: 'keep', name: 'BETTER_AUTH_SECRET' },
    { action: 'empty', name: 'CF_REALTIME_TURN_API_TOKEN' },
    { action: 'keep', name: 'MATCH_SECRET' },
    { action: 'put', name: 'TURNSTILE_SITE_KEY' },
  ]);
  expect(planSecrets(stack, existing, new Set(['MATCH_SECRET']))[2]).toEqual({
    action: 'rotate',
    name: 'MATCH_SECRET',
  });
  expect(() => planSecrets(stack, existing, new Set(['MATCH_SECRT']))).toThrow(/MATCH_SECRT/);
});

const make = { faucetSeed: () => 'sFaucet', random: () => 'r' };

test('env:init fills only empty generated keys and keeps every value already there', () => {
  const example =
    '# Required.\nECO_CHALLENGE_SECRET=\nMATCH_SECRET=\nTURNSTILE_SITE_KEY=\nXRPL_NETWORK=xrpl:testnet\n';

  const fresh = initEnv(example, undefined, make);

  expect(fresh.text).toBe(
    `# Required.\nECO_CHALLENGE_SECRET=r\nMATCH_SECRET=r\nTURNSTILE_SITE_KEY=${TURNSTILE_TEST_KEYS.alwaysPass.siteKey}\nXRPL_NETWORK=xrpl:testnet\n`,
  );

  const kept = initEnv(example, 'ECO_CHALLENGE_SECRET=mine\nXRPL_NETWORK=xrpl:mainnet\n', make);

  expect(kept.text).toContain('ECO_CHALLENGE_SECRET=mine\nXRPL_NETWORK=xrpl:mainnet\n');
  expect(kept.text).toContain('\nMATCH_SECRET=r\n');
  expect(kept.added).toEqual(['MATCH_SECRET', 'TURNSTILE_SITE_KEY']);
  expect(kept.filled).toEqual(['MATCH_SECRET', 'TURNSTILE_SITE_KEY']);
});

test('env:init gives a new checkout its own faucet account, and never replaces one that is set', () => {
  const example = 'XRPL_FAUCET_SEED=\nRELIEF_DEMO_SEED=\n';

  expect(initEnv(example, undefined, make).text).toBe(
    'XRPL_FAUCET_SEED=sFaucet\nRELIEF_DEMO_SEED=\n',
  );
  expect(initEnv(example, 'XRPL_FAUCET_SEED=sMine\n', make).text).toContain(
    'XRPL_FAUCET_SEED=sMine\n',
  );
});
