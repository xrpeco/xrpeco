// What every visitor downloads at install. Plain TypeScript with no imports: `vite.config.ts` runs it at build time.

type ManifestChunk = {
  assets?: ReadonlyArray<string>;
  css?: ReadonlyArray<string>;
  dynamicImports?: ReadonlyArray<string>;
  file: string;
  imports?: ReadonlyArray<string>;
  isEntry?: boolean;
};

/** Vite's `.vite/manifest.json`: source module → its output file and what it imports. */
export type ViteManifest = Readonly<Record<string, ManifestChunk>>;

const pageModule = (manifest: ViteManifest, path: string) => {
  const key = [`pages${path}.tsx`, `pages${path}/index.tsx`].find(
    (candidate) => candidate in manifest,
  );

  if (!key) {
    throw new Error(`Offline page ${path} has no module in the build: it would not open offline.`);
  }

  return key;
};

// Loaded on demand by the outbox flush (src/lib/useOutboxFlush.ts), which runs with no signal when a report or
// payment is queued. Without these the import fails offline and the queued item never reaches Background Sync.
const OUTBOX_FLUSHERS = [
  'src/proxy/anpi.ts',
  'src/social/post.ts',
  'src/xrpl/anpi.ts',
  'src/xrpl/network.ts',
  'src/xrpl/offline.ts',
] as const;

/**
 * What `offlineFiles` leaves out even when a tool page loads it: languages other than Japanese, which are cached when
 * they are picked (src/lib/localeSetup.ts). Leaflet stays in: "Save now" (src/ui/OfflineReadiness.tsx) saves the
 * shelters for /map, and without Leaflet the map would not draw on a device that never opened /map online.
 */
export const PRECACHE_SKIP = /^src\/translations\/(?!ja-JP)/;

/**
 * The output files an offline tool page needs: the app shell (the entry and the layout, without the pages the router
 * loads on demand) and each tool page with everything it imports, including on demand (the QR scanner on /pay, Leaflet
 * on /map). Modules matching `skip` stay out even then. The box pages, the chat and the staff screens are cached on
 * first use.
 */
export const offlineFiles = (
  manifest: ViteManifest,
  pages: ReadonlyArray<string>,
  skip: RegExp,
): Set<string> => {
  const files = new Set<string>();
  const seen = new Set<string>();

  const walk = (key: string, onDemand: boolean) => {
    const chunk = manifest[key];
    // A chunk the shell reached first is walked again from a tool page, to follow what it loads on demand.
    const visit = `${onDemand}:${key}`;

    if (seen.has(visit) || !chunk || skip.test(key)) {
      return;
    }

    seen.add(visit);
    files.add(chunk.file);

    for (const file of [...(chunk.css ?? []), ...(chunk.assets ?? [])]) {
      files.add(file);
    }

    for (const imported of chunk.imports ?? []) {
      walk(imported, onDemand);
    }

    if (onDemand) {
      for (const imported of chunk.dynamicImports ?? []) {
        walk(imported, onDemand);
      }
    }
  };

  const entries = Object.keys(manifest).filter((key) => manifest[key]?.isEntry);

  if (entries.length === 0) {
    throw new Error('The Vite manifest names no entry: nothing to precache.');
  }

  // Loaded on demand by the outbox flush (src/lib/useOutboxFlush.ts), which runs with no signal when a report or
  // payment is queued. Without these the import fails offline and the queued item never reaches Background Sync.
  for (const key of OUTBOX_FLUSHERS) {
    if (!(key in manifest)) {
      throw new Error(
        `Outbox flusher ${key} has no module in the build: queued items would not flush offline.`,
      );
    }
  }

  for (const key of [
    ...entries,
    ...Object.keys(manifest).filter((key) => /^pages\/(.+\/)?layout\.tsx$/.test(key)),
    ...OUTBOX_FLUSHERS,
  ]) {
    walk(key, false);
  }

  for (const path of pages) {
    walk(pageModule(manifest, path), true);
  }

  return files;
};
