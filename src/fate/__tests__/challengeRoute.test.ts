import * as v from 'valibot';
import { expect, test, vi } from 'vite-plus/test';
import { isFreshChallenge } from 'xrp-dev/auth';
import { GET } from '../../../routes/api/challenge.ts';
import { partialFake } from '../../test/fakes.ts';
import { ECO_APP } from '../../xrpl/app.ts';

vi.mock('void/env', () => ({ env: { ECO_CHALLENGE_SECRET: 'test-secret' } }));

// SAFETY: the handler reads the request URL only; Void's context adds members it never touches here.
const context = partialFake<unknown, Parameters<typeof GET>[0]>({
  req: { url: 'https://preview.example/api/challenge' },
});

const challenge = async () =>
  v.parse(v.object({ challenge: v.string() }), await GET(context)).challenge;

test('a challenge is signed for this app and the origin that asked for it', async () => {
  const issued = await challenge();

  expect(
    await isFreshChallenge('test-secret', issued, {
      app: ECO_APP,
      origin: 'https://preview.example',
    }),
  ).toBe(true);
  expect(
    await isFreshChallenge('test-secret', issued, { app: ECO_APP, origin: 'https://evil.example' }),
  ).toBe(false);
});

test('every challenge carries a new nonce', async () => {
  const [first, second] = await Promise.all([challenge(), challenge()]);

  expect(first.split('.')[1]).not.toBe(second.split('.')[1]);
});
