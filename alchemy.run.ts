import {
  AI,
  Calls,
  providers,
  state as cloudflareState,
  Turnstile,
  Website,
} from '@alchemy.run/cloudflare';
import { Random, RemovalPolicy, Stack, Stage } from 'alchemy';
import { gen } from 'effect/Effect';
import { TURNSTILE_TEST_KEYS } from './src/lib/turnstile.ts';

// Only what `void deploy` does not create. The Worker, D1, KV, R2, Durable Objects, rate limits and crons belong to
// Void (`void.config.ts`, `void.lock.json`). `secrets` reach the Worker through `vp run secrets:sync`
// (tools/sync-secrets.ts), which puts only the names the Worker does not have yet.
// Not named `xrpeco`: `void deploy` keeps its own state in the same store under `xrpeco/prod`, and a stack of that
// name would treat the Worker, D1, KV and R2 as resources it no longer declares.
export default Stack(
  'xrpeco-infra',
  {
    providers: providers(),
    state: cloudflareState(),
  },
  gen(function* () {
    const stage = yield* Stage;
    const isProd = stage === 'prod';
    const safeStage = stage.toLowerCase().replaceAll(/[^a-z0-9-]/g, '-');

    // Cloudflare AI Gateway routing OpenRouter & Workers AI with observability logs. Production's gateway `ai` predates
    // this stack and holds BYOK provider keys in a Secrets Store; adopting it would reset its store, rate limits and log
    // settings to Alchemy's defaults (the first adopt failed on exactly that), so prod only names it.
    const aiGatewayId = isProd
      ? 'ai'
      : (yield* AI.Gateway('AIGateway', { collectLogs: true, id: `xrpeco-${safeStage}-ai` }))
          .gatewayId;

    // The TURN key /call relays through (first 1,000 GB a month free, then per GB).
    // Cloudflare returns `key` only when it creates the key; an adopted key has an empty one (docs/maintenance.md).
    const turnKey = yield* Calls.TurnKey('TurnKey', {
      name: isProd ? 'eco-turn' : `xrpeco-${safeStage}-turn`,
    }).pipe(RemovalPolicy.protect(isProd));

    // Minted once and kept in state; a value changes only if its resource is replaced.
    const challengeSecret = yield* Random('EcoChallengeSecret');
    const matchSecret = yield* Random('MatchSecret');
    const authSecret = yield* Random('BetterAuthSecret');
    // Lets the deploy's own browser tests through Turnstile (src/lib/turnstile.ts `turnstileKeys`). 32 bytes are 64 hex
    // characters; `turnstileKeys` ignores a token shorter than 32, so the length is stated rather than left to a default.
    const e2eToken = yield* Random('TurnstileE2eToken', { bytes: 32 });

    // Only prod gets a widget: the other stages have no host of their own, so their output carries the always-pass
    // test keys. A production build accepts those only on a local host (`vp preview`); on a public host it refuses
    // sign-up and the faucet (503). `secrets:sync` reads the prod stage only, so these never reach a deploy; a public
    // staging deploy would need a widget for its host.
    const turnstile = isProd
      ? yield* Turnstile.Widget('Turnstile', {
          domains: ['xrp.eco'],
          mode: 'managed',
          name: 'xrpeco-prod',
        }).pipe(RemovalPolicy.protect(true))
      : undefined;

    // The pitch deck (slides/): English at /, Japanese at /ja/. Prod answers on slide.xrp.eco; other stages stay on
    // workers.dev. Built from source, so not protected.
    // The command runs without a shell, so the chain lives in slides/package.json `build:worker`, which also copies the
    // PDFs from `vp run slides:pdf` into slides/pdf (run that first; not committed, but in the memo so a new PDF redeploys).
    const slides = yield* Website.StaticSite('Slides', {
      assets: { runWorkerFirst: true },
      command: 'bun run build:worker',
      cwd: 'slides',
      // Slidev prints its URL after alchemy stops reading stdout, so the port is pinned and named. alchemy dev runs with
      // NODE_ENV=production, under which Slidev's dev server renders a blank deck.
      dev: {
        command: 'bun run dev --port 3030',
        env: { NODE_ENV: 'development' },
        url: 'http://localhost:3030/',
      },
      main: 'slides/src/worker.ts',
      // Hash only slide inputs so unrelated repo edits skip rebuilding Slidev.
      memo: {
        exclude: ['node_modules/**', 'dist/**'],
        include: [
          '*.md',
          '*.vue',
          '*.css',
          'vite.config.ts',
          'package.json',
          'bun.lock',
          'src/**',
          'public/**',
          'pdf/*.pdf',
        ],
      },
      // Prod answers on its own hostname (DNS record and certificate managed by the cloud); other stages stay on
      // workers.dev, where they need no zone record of their own.
      domain: isProd ? { name: 'slide.xrp.eco' } : undefined,
      name: isProd ? 'eco-slides' : `xrpeco-${safeStage}-slides`,
      outdir: 'dist',
    });

    return {
      aiGatewayId,
      slidesUrl: slides.url,
      // Named as in env.ts: tools/sync-secrets.ts puts each one under its own name.
      secrets: {
        BETTER_AUTH_SECRET: authSecret.text,
        CF_REALTIME_TURN_API_TOKEN: turnKey.key,
        CF_REALTIME_TURN_KEY_ID: turnKey.keyId,
        ECO_CHALLENGE_SECRET: challengeSecret.text,
        MATCH_SECRET: matchSecret.text,
        TURNSTILE_E2E_TOKEN: e2eToken.text,
        TURNSTILE_SECRET_KEY: turnstile?.secret ?? TURNSTILE_TEST_KEYS.alwaysPass.secret,
        TURNSTILE_SITE_KEY: turnstile?.sitekey ?? TURNSTILE_TEST_KEYS.alwaysPass.siteKey,
      },
    };
  }),
);
