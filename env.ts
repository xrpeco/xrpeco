import { defineEnv, oneOf, string } from 'void/env';

export default defineEnv({
  // Workers AI fallback model for /agent; it must support function calling.
  AGENT_MODEL: string().default('@cf/mistralai/mistral-small-3.1-24b-instruct'),
  // Cloudflare AI Gateway id (default: `ai`) & upstream provider (`openrouter` preferred, falls back to `workers-ai`).
  // The gateway keeps the OpenRouter key (BYOK); the Worker reaches it through its AI binding.
  AI_GATEWAY_ID: string().default('ai'),
  AI_PROVIDER: oneOf(['openrouter', 'workers-ai']).default('openrouter'),
  // OpenRouter models in fallback order, comma-separated: the next is tried when one is busy or down. Both picked the
  // right tool for 8 of 8 sample questions. `openrouter/free` is left out: inside the list OpenRouter routes to it
  // first, and its random pick includes models that skip tools or cannot turn reasoning off. An unknown id fails all.
  OPENROUTER_MODEL: string().default(
    'nvidia/nemotron-3.5-super-vl:free,nvidia/nemotron-3-ultra-550b-a55b:free',
  ),
  // Reads the /call relay's traffic (src/call/turnUsageStore.ts).
  CF_ACCOUNT_ID: string().optional(),
  AUTH_ORIGINS: string().optional(),
  ECO_CHALLENGE_SECRET: string(),
  // Sender of the sign-up confirmation email, e.g. `xrpeco <noreply@mail.xrp.eco>` (src/user/emailVerification.ts).
  // Unset: no confirmation email and no limits on unconfirmed accounts. docs/maintenance.md has what to turn on first.
  EMAIL_FROM: string().optional(),
  // Cloudflare Turnstile on sign-up and the faucet (src/lib/turnstile.ts). Unset outside a production build means
  // Cloudflare's always-pass test keys, so a clone and CI need no account; a production build refuses without them.
  TURNSTILE_SECRET_KEY: string().optional(),
  TURNSTILE_SITE_KEY: string().optional(),
  // Production: a request whose `x-e2e-token` equals this gets the Turnstile test keys. Unset or under 32 chars: never.
  TURNSTILE_E2E_TOKEN: string().optional(),
  // Testnet: the seed of xrpeco's own distribution account (`vpx tools/faucet-account.ts` makes one).
  XRPL_FAUCET_SEED: string().optional(),
  // Optional per-IP daily faucet cap override (default 20, clamped to 1..200) for shared venue Wi-Fi during live demos.
  FAUCET_IP_DRIPS: string().optional(),
  // The seed of xrpeco's verifier account (src/xrpl/verifier.ts): it issues ECO_SENBAZURU and ECO_KAIHO and is the one
  // account xrp-ledger.toml lists. Unset: no thank-you cranes, no release credentials.
  XRPL_VERIFIER_SEED: string().optional(),
  // Testnet only: derives the server-held /relief keys (src/demo/keys.ts). Unset: /relief only reads the ledger.
  RELIEF_DEMO_SEED: string().optional(),
  // Derives the fulfillments of sponsors' matching escrows (src/match/match.ts). Unset: /api/match hands out nothing.
  MATCH_SECRET: string().optional(),
  // Testnet only: where video-chat TURN relay x402 micro-fees go (all other features are 100% free).
  X402_PAY_TO: string().optional(),
  XRPL_NETWORK: oneOf(['xrpl:testnet', 'xrpl:mainnet']).default('xrpl:testnet'),
  // Optional Cloudflare Realtime TURN (1TB/month free tier), keys managed by Alchemy.
  CF_REALTIME_TURN_KEY_ID: string().optional(),
  CF_REALTIME_TURN_API_TOKEN: string().optional(),
  // Account Analytics read (Realtime TURN egress). Unset: the relay is never limited by usage.
  CF_ANALYTICS_API_TOKEN: string().optional(),
  PINATA_JWT: string().optional(),
  PINATA_GATEWAY: string().default('https://gateway.pinata.cloud/ipfs'),
  // Web Push for /news and alerts (docs/maintenance.md). Unset: no subscribe button, and the cron sends nothing.
  VAPID_PRIVATE_KEY: string().optional(),
  VAPID_PUBLIC_KEY: string().optional(),
  VAPID_SUBJECT: string().default('mailto:admin@xrp.eco'),
});
