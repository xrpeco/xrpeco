import { expect, test } from 'vite-plus/test';
import { offlineFiles, PRECACHE_SKIP, type ViteManifest } from '../precachePlan.ts';

// The shape of Vite's manifest for this app: the router entry loads every page on demand.
const manifest: ViteManifest = {
  '_shared.js': { file: 'assets/shared.js' },
  '_vi-VN.js': { file: 'assets/vi-VN.js' },
  'node_modules/leaflet/dist/leaflet-src.js': { file: 'assets/leaflet-src.js' },
  'node_modules/qr-scanner/qr-scanner.min.js': {
    dynamicImports: ['node_modules/qr-scanner/qr-scanner-worker.min.js'],
    file: 'assets/qr-scanner.js',
  },
  'node_modules/qr-scanner/qr-scanner-worker.min.js': { file: 'assets/qr-scanner-worker.js' },
  'src/proxy/anpi.ts': { file: 'assets/proxy-anpi.js' },
  'src/social/post.ts': { file: 'assets/post.js' },
  'src/xrpl/anpi.ts': { file: 'assets/xrpl-anpi.js' },
  'src/xrpl/network.ts': { file: 'assets/network.js' },
  'src/xrpl/offline.ts': { file: 'assets/offline.js' },
  'pages/c/[id].tsx': { file: 'assets/box.js', imports: ['_shared.js'] },
  'pages/layout.tsx': {
    css: ['assets/layout.css'],
    dynamicImports: ['src/translations/vi-VN.json', 'src/ui/Scanner.tsx'],
    file: 'assets/layout.js',
    imports: ['_shared.js'],
  },
  'pages/map.tsx': {
    css: ['assets/leaflet.css'],
    dynamicImports: ['node_modules/leaflet/dist/leaflet-src.js'],
    file: 'assets/map.js',
    imports: ['_shared.js'],
  },
  'pages/pay.tsx': { file: 'assets/pay.js', imports: ['_shared.js', 'src/ui/Scanner.tsx'] },
  'src/translations/vi-VN.json': { file: 'assets/vi-VN-entry.js', imports: ['_vi-VN.js'] },
  'src/ui/Scanner.tsx': {
    dynamicImports: ['node_modules/qr-scanner/qr-scanner.min.js'],
    file: 'assets/Scanner.js',
  },
  'virtual:void-pages-client': {
    dynamicImports: ['pages/layout.tsx', 'pages/pay.tsx', 'pages/map.tsx', 'pages/c/[id].tsx'],
    file: 'assets/client.js',
    isEntry: true,
  },
};

// A device that never opened /map online must still draw the map offline, so Leaflet is precached with /map.
test('the shell and the offline pages are precached with what they load on demand; the rest is not', () => {
  expect([...offlineFiles(manifest, ['/pay', '/map'], PRECACHE_SKIP)].sort()).toEqual([
    'assets/Scanner.js',
    'assets/client.js',
    'assets/layout.css',
    'assets/layout.js',
    'assets/leaflet-src.js',
    'assets/leaflet.css',
    'assets/map.js',
    'assets/network.js',
    'assets/offline.js',
    'assets/pay.js',
    'assets/post.js',
    'assets/proxy-anpi.js',
    'assets/qr-scanner-worker.js',
    'assets/qr-scanner.js',
    'assets/shared.js',
    'assets/xrpl-anpi.js',
  ]);
});

// The layout reaches the scanner only on demand; /pay needs it offline, so reaching it from the shell first must not
// stop the walk from /pay.
test('a chunk the shell reached first still brings in what a tool page loads on demand', () => {
  const files = offlineFiles(manifest, ['/pay'], PRECACHE_SKIP);

  expect(files.has('assets/qr-scanner-worker.js')).toBe(true);
  expect(files.has('assets/vi-VN.js')).toBe(false);
});

test('a renamed offline page fails the build instead of quietly not opening offline', () => {
  expect(() => offlineFiles(manifest, ['/receive'], PRECACHE_SKIP)).toThrow(
    'Offline page /receive has no module in the build',
  );
  expect(() => offlineFiles({}, [], PRECACHE_SKIP)).toThrow('names no entry');
});
