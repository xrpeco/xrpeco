/* eslint-disable no-console -- CLI verification script for doc-sync skill */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

// Verifies bilingual doc synchronization and internal Markdown link integrity:
// 1. Every EN/JA pair exists (`README.md` <-> `README-ja.md`, `ROADMAP.md` <-> `ROADMAP-ja.md`,
//    `docs/**` <-> `docs/en/**`).
// 2. Relative Markdown links (`[label](path.md)` and `[label](path.md#anchor)`) resolve to existing files and headings.
// 3. Heading counts (## and ###) match between source and mirror. Any mismatch fails the run: CI reads only the exit code.

const root = resolve(import.meta.dirname, '../../../..');

const markdownFiles = (dir: string): Array<string> =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);

    if (entry.isDirectory()) {
      return markdownFiles(full);
    }

    return entry.name.endsWith('.md') ? [full] : [];
  });

// GitHub-compatible heading slugifier (matches github-slugger: preserves Unicode letters/digits/underscore/hyphen, maps each space to '-').
const slugify = (heading: string): string =>
  heading
    .trim()
    .toLowerCase()
    .replaceAll(/`([^`]*)`/g, '$1')
    .replaceAll(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replaceAll(/[*~]/g, '')
    .replaceAll(/[^\p{L}\p{N}\s_-]/gu, '')
    .replaceAll(/\s/g, '-');

const extractAnchors = (content: string): Set<string> => {
  const anchors = new Set<string>();
  const seen = new Map<string, number>();
  let inFence = false;

  for (const line of content.split('\n')) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }

    if (inFence) {
      continue;
    }

    const match = /^#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);

    if (!match) {
      continue;
    }

    const base = slugify(match[1] ?? '');

    if (!base) {
      continue;
    }

    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    anchors.add(count === 0 ? base : `${base}-${count}`);
  }

  return anchors;
};

const countSectionHeadings = (content: string): { h2: number; h3: number } => {
  let h2 = 0;
  let h3 = 0;
  let inFence = false;

  for (const line of content.split('\n')) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }

    if (inFence) {
      continue;
    }

    if (/^##\s+/.test(line)) {
      h2 += 1;
    } else if (/^###\s+/.test(line)) {
      h3 += 1;
    }
  }

  return { h2, h3 };
};

const docsDir = join(root, 'docs');
const enDir = join(docsDir, 'en');

const jaDocs = markdownFiles(docsDir)
  .filter((p) => !p.startsWith(`${enDir}/`))
  .map((p) => relative(docsDir, p))
  .sort();
const enDocs = existsSync(enDir)
  ? markdownFiles(enDir)
      .map((p) => relative(enDir, p))
      .sort()
  : [];

const errors: Array<string> = [];
const warnings: Array<string> = [];

// 1. Pair existence checks
const ROOT_PAIRS = [
  ['README.md', 'README-ja.md'],
  ['ROADMAP.md', 'ROADMAP-ja.md'],
] as const;

const pairs: Array<readonly [source: string, mirror: string]> = ROOT_PAIRS.map(
  ([source, mirror]) => [join(root, source), join(root, mirror)] as const,
);

for (const rel of jaDocs) {
  const src = join(docsDir, rel);
  const mir = join(enDir, rel);

  if (!existsSync(mir)) {
    errors.push(`Missing English mirror: docs/en/${rel} (for docs/${rel})`);
  } else {
    pairs.push([src, mir]);
  }
}

for (const rel of enDocs) {
  if (!existsSync(join(docsDir, rel))) {
    errors.push(`Orphaned English mirror: docs/en/${rel} (no docs/${rel})`);
  }
}

for (const [source, mirror] of ROOT_PAIRS) {
  if (!existsSync(join(root, source))) {
    errors.push(`Missing canonical English ${source}`);
  }

  if (!existsSync(join(root, mirror))) {
    errors.push(`Missing Japanese mirror ${mirror}`);
  }
}

// 2. Structural parity checks (H2 / H3 counts)
for (const [src, mir] of pairs) {
  if (!existsSync(src) || !existsSync(mir)) {
    continue;
  }

  const a = countSectionHeadings(readFileSync(src, 'utf8'));
  const b = countSectionHeadings(readFileSync(mir, 'utf8'));

  if (a.h2 !== b.h2 || a.h3 !== b.h3) {
    warnings.push(
      `Heading count drift: ${relative(root, src)} (H2=${a.h2}, H3=${a.h3}) vs ${relative(root, mir)} (H2=${b.h2}, H3=${b.h3})`,
    );
  }
}

// 3. Relative Markdown link & anchor checks across all tracked docs
const allDocs = [
  'README.md',
  'README-ja.md',
  'AGENTS.md',
  'DESIGN.md',
  'ROADMAP.md',
  'ROADMAP-ja.md',
  'SECURITY.md',
]
  .map((f) => join(root, f))
  .concat(markdownFiles(docsDir))
  .filter(existsSync);

const anchorCache = new Map<string, Set<string>>();
const anchorsOf = (file: string) => {
  let cached = anchorCache.get(file);

  if (!cached) {
    cached = extractAnchors(readFileSync(file, 'utf8'));
    anchorCache.set(file, cached);
  }

  return cached;
};

const LINK_RE = /(?<!!)\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;

for (const file of allDocs) {
  const content = readFileSync(file, 'utf8');
  let inFence = false;

  content.split('\n').forEach((line, index) => {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      return;
    }

    if (inFence) {
      return;
    }

    for (const match of line.matchAll(LINK_RE)) {
      const raw = match[1] ?? '';

      if (
        !raw ||
        raw.startsWith('http://') ||
        raw.startsWith('https://') ||
        raw.startsWith('mailto:') ||
        raw.startsWith('/')
      ) {
        continue;
      }

      const [targetPath = '', rawAnchor] = raw.split('#');
      const targetFile = targetPath ? resolve(dirname(file), targetPath) : file;

      if (!existsSync(targetFile)) {
        errors.push(`${relative(root, file)}:${index + 1}: broken link target \`${raw}\``);
        continue;
      }

      if (rawAnchor && targetFile.endsWith('.md')) {
        const decoded = decodeURIComponent(rawAnchor);
        const anchors = anchorsOf(targetFile);

        if (!anchors.has(decoded)) {
          errors.push(
            `${relative(root, file)}:${index + 1}: broken anchor \`#${decoded}\` in ${relative(root, targetFile)}`,
          );
        }
      }
    }
  });
}

if (warnings.length > 0) {
  console.warn(`Warnings (${warnings.length}):\n${warnings.map((w) => `  - ${w}`).join('\n')}`);
}

if (errors.length > 0) {
  console.error(`Errors (${errors.length}):\n${errors.map((e) => `  - ${e}`).join('\n')}`);
  process.exit(1);
}

if (warnings.length > 0) {
  process.exit(1);
}

console.log(
  `doc-sync OK: ${pairs.length} EN/JA pairs verified, ${allDocs.length} Markdown files checked for relative links and anchors (${warnings.length} warning(s))`,
);
