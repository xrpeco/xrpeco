import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import nkzw from '@nkzw/oxlint-config/vite-plus';
import fbtee from '@nkzw/vite-plugin-fbtee';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { voidReact } from '@void/react/plugin';
import { fate } from 'react-fate/vite';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig, lazyPlugins, type Plugin } from 'vite-plus';
import { playwright } from 'vite-plus/test/browser-playwright';
import { voidPlugin } from 'void';
import { OFFLINE_PATHS } from './src/lib/offlinePaths.ts';
import { offlineFiles, PRECACHE_SKIP } from './src/lib/precachePlan.ts';

const isTest = process.env.NODE_ENV === 'test' || process.env.VITEST;
// The offline tool pages' code measured 2.12 MiB on 2026-12-10, Leaflet for the offline map (0.16 MiB) included; the
// rest loads on first use.
const PRECACHE_BUDGET_BYTES = 2.25 * 2 ** 20;

// The dev server's own output ends in a line that reads like a fault ("AI requires authentication. Run `void account
// login`") and a block of curl commands. Someone who has just cloned the repository needs to know that it is up,
// where to start and that nothing above is wrong. Void prints after Vite reports ready, hence the delay.
const startHere: Plugin = {
  apply: 'serve',
  configureServer(server) {
    server.httpServer?.once('listening', () => {
      setTimeout(() => {
        const url = (server.resolvedUrls?.local[0] ?? 'http://localhost:5173/').replace(/\/$/, '');

        server.config.logger.info(
          [
            '',
            '  xrpeco is ready. XRPL testnet only; no Cloudflare account or API key is needed.',
            `  ➜  Start here: ${url}/join   (a wallet, test XRP, a gift; expired-escrow returns run on xrp.eco if none is open)`,
            '  ➜  Sign in:    organizer@xrp.eco / eco-organizer-dev   (sample organizer, this machine only)',
            '  Lines about "AI requires authentication" and "Sourcemap" are expected and harmless.',
            '',
          ].join('\n'),
        );
      }, 1500);
    });
  },
  name: 'eco:start-here',
};

const ignorePatterns = [
  '**/.cloudflare/**',
  '.fate',
  '.void',
  '.void-wrangler.jsonc',
  'dist',
  'node_modules',
  '.agent/**',
  '.agents/**',
  '.claude/**',
  '.codex/**',
  '.continue/**',
  '.cursor/**',
  '.gemini/**',
  '.opencode/**',
  '.pi/**',
  '.roo/**',
  'graphify-out',
  '.windsurf/**',
];

export default defineConfig({
  environments: {
    void_worker: {
      optimizeDeps: {
        // Imported only through middleware and auth, which the startup scan does not reach: discovered on the first
        // request instead, the re-bundle deletes the files that request is loading and the first pages answer 500.
        include: [
          '@better-auth/passkey',
          'hono/accepts',
          'hono/body-limit',
          'hono/cloudflare-workers',
          'hono/cors',
          'hono/etag',
          'hono/request-id',
          'hono/secure-headers',
        ],
        exclude: [
          '@nkzw/fate/client',
          '@nkzw/fate/server',
          '@nkzw/fate/server/drizzle',
          'react-fate/client',
          'void-fate/react',
          'void-fate/server',
        ],
      },
    },
  },
  fmt: {
    experimentalSortImports: {
      newlinesBetween: false,
    },
    experimentalSortPackageJson: {
      sortScripts: true,
    },
    experimentalTailwindcss: {
      stylesheet: 'src/App.css',
    },
    // Slidev decks: the formatter puts a blank line after each slide's `---`, which turns per-slide frontmatter into a slide.
    // drizzle-kit writes db/migrations/meta; reformatting it only makes the next generate churn.
    ignorePatterns: [
      ...ignorePatterns,
      'void.lock.json',
      'bun.lock',
      'slides/*.md',
      'db/migrations/meta/**',
    ],
    singleQuote: true,
  },
  lint: {
    env: nkzw.env,
    extends: [nkzw],
    ignorePatterns: [...ignorePatterns, 'vite.config.ts.timestamp-*'],
    options: { typeAware: true, typeCheck: true },
    overrides: [
      {
        files: ['db/demo/seed.ts'],
        rules: {
          'no-console': 'off',
        },
      },
      {
        // Product code reads src/demo/ only at the seams docs/demo/README.md lists; a new one fails here.
        files: ['src/**', 'routes/**', 'pages/**', 'crons/**', 'middleware/**', 'tools/*.ts'],
        rules: {
          'no-restricted-imports': [
            'error',
            {
              patterns: [
                {
                  message: 'Demo-only code. See docs/demo/README.md before adding a seam.',
                  regex: '(^|/)demo/|relief-demo',
                },
              ],
            },
          ],
        },
      },
      {
        files: [
          'src/demo/**',
          'src/test/**',
          '**/__tests__/**',
          'crons/_residence.ts',
          'routes/api/authority.ts',
          'routes/api/issuers.ts',
          'routes/api/openapi.json.ts',
          'routes/api/relief-demo.ts',
          'routes/api/relief-cosign.ts',
          'routes/api/relief-ledger.ts',
          'pages/relief.tsx',
          'src/agent/context.ts',
          'src/relief/cosign.ts',
          'src/relief/engine.ts',
          'src/relief/ledger.ts',
          'src/relief/offlineClaim.ts',
          'src/relief/oracleRun.ts',
          'src/relief/receipts.ts',
          'src/relief/verify.ts',
        ],
        rules: {
          'no-restricted-imports': 'off',
        },
      },
    ],
    rules: {
      // Valibot is written for `import * as v`; its functions (`string`, `object`, `parse`) would shadow locals.
      'import/no-namespace': ['error', { ignore: ['valibot'] }],
      // Its autofix turns `const el = parent.appendChild(child)` into `parent.append(child)`, which returns
      // undefined. That shipped a map popup that threw on every tap.
      'unicorn/prefer-dom-node-append': 'off',
      'oxc/no-accumulating-spread': 'error',
    },
  },
  optimizeDeps: {
    exclude: ['@nkzw/fate/client', 'react-fate/client', 'void-fate/react'],
    // Reached only through src/fate/views.ts from campaign components, after the startup scan: same late re-bundle.
    include: ['@nkzw/fate/server'],
  },
  plugins: lazyPlugins(() => [
    fbtee(),
    tailwindcss(),
    // Tests never load the service worker or the icons, and the plugin starts an assets generator in each test server.
    !isTest &&
      VitePWA({
        filename: 'sw.ts',
        injectManifest: {
          // Void writes the client assets outside `build.outDir`, but the plugin still globs the
          // client output, so the hashed chunks and `offline.html` are candidates. Fonts stay out:
          // they are far larger than everything else and the runtime cache picks them up on use.
          globPatterns: ['**/*.{css,html,js,svg}'],
          manifestTransforms: [
            (entries) => {
              // Only the chunks the offline tool pages need (src/lib/precachePlan.ts); every other chunk is cached
              // the first time a page asks for it (src/sw.ts). The module graph is Vite's manifest of this build.
              const viteManifest = join(import.meta.dirname, 'dist/client/.vite/manifest.json');

              if (!existsSync(viteManifest)) {
                throw new Error(
                  `No Vite manifest at ${viteManifest}: cannot tell which chunks the offline pages need.`,
                );
              }

              const keep = offlineFiles(
                JSON.parse(readFileSync(viteManifest, 'utf8')),
                OFFLINE_PATHS,
                PRECACHE_SKIP,
              );
              const urls = new Set(entries.map(({ url }) => url));
              const stale = [...keep].filter((file) => /\.(css|js)$/.test(file) && !urls.has(file));

              // A manifest left from an earlier build names files this one did not write.
              if (stale.length > 0) {
                throw new Error(
                  `The Vite manifest names files this build did not write: ${stale.slice(0, 3).join(', ')}`,
                );
              }

              const manifest = entries.filter(
                ({ url }) => !url.startsWith('assets/') || keep.has(url),
              );
              const bytes = manifest.reduce((sum, entry) => sum + entry.size, 0);

              // Every visitor downloads all of it at install, on whatever signal they have:
              // a build that grows past this fails here instead of quietly slowing every first visit.
              if (bytes > PRECACHE_BUDGET_BYTES) {
                throw new Error(
                  `Precache is ${(bytes / 2 ** 20).toFixed(2)} MiB, over the ${PRECACHE_BUDGET_BYTES / 2 ** 20} MiB budget. Lazy-load the new code or raise PRECACHE_BUDGET_BYTES on purpose.`,
                );
              }

              return { manifest, warnings: [] };
            },
          ],
        },
        // Void renders the HTML on the server, so the plugin cannot inject the manifest link or the
        // registration script: `void.config.ts` adds the link and `src/ui/UpdatePrompt.tsx` registers.
        injectRegister: null,
        // The manifest is a public asset: VitePWA writes its own copy into every Vite environment,
        // including the Worker build, which Cloudflare rejects. `public/manifest.webmanifest` holds
        // the same values, and the assets generator keeps the icon file names in sync.
        manifest: false,
        // Icons come from `pwa-assets.config.ts` (public/icon.svg), which the plugin generates at
        // build time and adds to the manifest.
        pwaAssets: { config: true },
        registerType: 'prompt',
        srcDir: 'src',
        // `src/sw.ts`: the tool pages need their own network-first cache warmed at install, and report POSTs need
        // Background Sync, neither of which `generateSW` options can express.
        strategies: 'injectManifest',
      }),
    ...(isTest
      ? [react({ compiler: true })]
      : [voidPlugin(), voidReact({ react: { compiler: true } }), startHere]),
    fate({
      module: './src/fate/server.ts',
      transport: 'void',
    }),
  ]),
  // Vite's default, stated so that Docker, the tools and the documents can all name one address.
  server: { port: 5173 },
  ssr: { noExternal: ['void-fate'] },
  staged: {
    '*': 'vp check --fix',
  },
  test: {
    allowOnly: false,
    restoreMocks: true,
    unstubGlobals: true,
    projects: [
      {
        extends: true,
        test: {
          // `void` is the whole build toolchain (the Cloudflare Vite plugin included); routes only need `defineHandler`
          // and friends, and `void/handler` re-exports those from the same chunk.
          alias: [
            { find: /^void$/, replacement: 'void/handler' },
            {
              find: /^quickjs-wasi\/quickjs\.wasm$/,
              replacement: join(import.meta.dirname, 'src/test/quickjsWasm.node.ts'),
            },
          ],
          include: [
            'src/**/*.test.ts',
            'db/**/*.test.ts',
            'middleware/**/*.test.ts',
            'tools/**/*.test.ts',
          ],
          name: 'node',
          // Worker threads keep the full Node realm (`instanceof Error` and `expect.any(Array)` stay true).
          pool: 'threads',
          setupFiles: ['src/test/console.ts'],
        },
      },
      {
        extends: true,
        test: {
          browser: {
            enabled: true,
            headless: true,
            instances: [{ browser: 'chromium' }],
            provider: playwright(),
          },
          include: ['src/**/*.browser.test.tsx'],
          name: 'browser',
          setupFiles: ['src/test/browserConsole.ts'],
        },
      },
    ],
  },
});
