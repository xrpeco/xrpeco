import { defineConfig } from 'void/config';

// Per-IP counters for the anonymous write endpoints and for the costly reads (see middleware/03.limits.ts).
// Cloudflare allows a 10 or 60 second period only, and each namespace_id must be unique in the account.
const RATE_LIMITS = [
  { name: 'RATE_WRITE', namespace_id: '8101', simple: { limit: 60, period: 60 } },
  { name: 'RATE_STRICT', namespace_id: '8102', simple: { limit: 80, period: 60 } },
  { name: 'RATE_READ', namespace_id: '8103', simple: { limit: 600, period: 60 } },
] satisfies Array<{
  name: string;
  namespace_id: string;
  simple: { limit: number; period: 10 | 60 };
}>;

export default defineConfig({
  auth: {
    providers: ['email'],
  },
  cloudflare: {
    name: 'eco',
    preview_urls: true,
    routes: [{ custom_domain: true, pattern: 'xrp.eco' }],
    workers_dev: true,
    durable_objects: {
      bindings: [
        {
          class_name: 'VoidLiveStreamDurableObject',
          name: 'VOID_LIVE',
        },
      ],
    },
    migrations: [
      {
        new_sqlite_classes: ['VoidLiveStreamDurableObject'],
        tag: 'live-v1',
      },
    ],
    ratelimits: RATE_LIMITS,
    // Workers Logs: console output plus one invocation log per request (kept 3 days on Free, 7 on Paid). Every
    // request is logged at demo traffic; lower head_sampling_rate before the Free plan's 200k logs a day.
    observability: { enabled: true, head_sampling_rate: 1, logs: { invocation_logs: true } },
  },
  // Omitting this leaves whatever an earlier Void set on the database (0.21.3 turned replicas on by itself), and a
  // replica can answer a read with the row a write just changed still missing. Nothing here uses D1 sessions.
  database: { readReplication: false },
  head: {
    htmlAttrs: {
      lang: 'ja',
    },
    link: [
      { href: '/icon.svg', rel: 'icon', sizes: 'any', type: 'image/svg+xml' },
      { href: '/apple-touch-icon-180x180.png', rel: 'apple-touch-icon' },
      { crossOrigin: 'use-credentials', href: '/manifest.webmanifest', rel: 'manifest' },
    ],
    meta: [
      { charset: 'utf8' },
      // `viewport-fit=cover` lets the header and dock pad themselves with `env(safe-area-inset-*)`.
      { content: 'width=device-width, initial-scale=1, viewport-fit=cover', name: 'viewport' },
      {
        content: '安全に託し、台帳で確かめ、直接届ける。公開台帳で検証できる災害支援と圏外決済。',
        name: 'description',
      },
      { content: '#fdfbf7', name: 'theme-color' },
      { content: 'light dark', name: 'color-scheme' },
      // iOS reads these instead of the manifest for the home-screen name and the standalone window.
      { content: 'yes', name: 'apple-mobile-web-app-capable' },
      { content: 'xrpeco', name: 'apple-mobile-web-app-title' },
      { content: 'website', property: 'og:type' },
      { content: 'xrpeco', property: 'og:site_name' },
      { content: 'xrpeco', property: 'og:title' },
      {
        content: '安全に託し、台帳で確かめ、直接届ける。公開台帳で検証できる災害支援と圏外決済。',
        property: 'og:description',
      },
      // Void makes this absolute from the request origin, so previews of any deploy work.
      { content: '/og.png', property: 'og:image' },
      { content: '1200', property: 'og:image:width' },
      { content: '630', property: 'og:image:height' },
      { content: 'xrpeco: 回向の印と公開台帳の災害支援', property: 'og:image:alt' },
      { content: 'summary_large_image', name: 'twitter:card' },
      { content: '/og.png', name: 'twitter:image' },
    ],
    script: [
      {
        // Apply the saved theme before first paint so there is no flash of the wrong theme. Only `eco`
        // and `eco-dark` exist; older stored names map onto them by brightness, anything else means
        // "follow the system". `theme-color` follows the choice too (same hexes as src/lib/theme.ts). The key was
        // `theme` before it took the `eco:` prefix: it is read once more here and moved.
        innerHTML:
          "try{var t=localStorage.getItem('eco:theme')||localStorage.getItem('theme');var m={light:'eco',fate:'eco',cupcake:'eco',emerald:'eco',dark:'eco-dark','fate-dark':'eco-dark',night:'eco-dark',synthwave:'eco-dark'};if(m[t])t=m[t];if(t!=='eco'&&t!=='eco-dark')t=null;localStorage.removeItem('theme');if(t){localStorage.setItem('eco:theme',t);document.documentElement.setAttribute('data-theme',t)}else localStorage.removeItem('eco:theme');var cs=t?t==='eco-dark'?'dark':'light':'light dark';var cm=document.querySelector('meta[name=\"color-scheme\"]');if(cm)cm.setAttribute('content',cs);var d=t?t==='eco-dark':matchMedia('(prefers-color-scheme: dark)').matches;document.querySelector('meta[name=\"theme-color\"]').setAttribute('content',d?'#0f141d':'#fdfbf7')}catch(e){}",
      },
    ],
    title: 'xrpeco',
    titleTemplate: '%s | xrpeco',
  },
  routing: {
    // Void makes hashed JS immutable itself; CSS, fonts and images under Vite's `assets/` keep Cloudflare's
    // revalidating default unless told. Everything there is content-hashed (public/ has no `assets/`).
    headers: { '/assets/*': ['Cache-Control: public, max-age=31536000, immutable'] },
    typedRoutes: true,
  },
  worker: {
    compatibility_date: '2025-12-01',
    // `temporal` is the default only from compatibility date 2026-12-01.
    compatibility_flags: [
      'nodejs_compat',
      'no_handle_cross_request_promise_resolution',
      'temporal',
    ],
  },
});
