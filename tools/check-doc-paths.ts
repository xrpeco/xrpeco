/* eslint-disable no-console -- a command-line tool whose output is the report */

import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

// Fails when a Markdown file names a repo file in backticks that does not exist: a renamed or deleted file whose docs
// were not updated. Only `dir/file.ext` tokens count (an optional `:line` or `:a-b` suffix is dropped); bare names are
// routes or per-directory names. A path exists when some tracked or untracked file ends with it, because docs often
// name a file relative to the directory their table is about.

const PATH_TOKEN =
  /^(?:[\w.@+[\]-]+\/)+[\w.@+[\]-]+\.(?:ts|tsx|mts|js|mjs|json|jsonc|md|yaml|yml|sql|css|toml|sh)(?::\d+(?:-\d+)?)?$/;

const SKIPPED_ROOTS = [
  'node_modules/',
  'dist/',
  '.wrangler/',
  '.alchemy/',
  '.cloudflare/',
  '.void/',
];

const root = resolve(import.meta.dirname, '..');

const repoFiles = spawnSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], {
  cwd: root,
  encoding: 'utf8',
})
  .stdout.split('\n')
  .filter(Boolean);

const exists = (path: string) =>
  repoFiles.some((file) => file === path || file.endsWith(`/${path}`));

const markdownFiles = (dir: string): Array<string> =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);

    if (entry.isDirectory()) {
      return markdownFiles(path);
    }

    return entry.name.endsWith('.md') ? [path] : [];
  });

const files = [
  'README.md',
  'README-ja.md',
  'AGENTS.md',
  'DESIGN.md',
  'ROADMAP.md',
  'ROADMAP-ja.md',
  'SECURITY.md',
]
  .map((name) => join(root, name))
  .concat(
    markdownFiles(join(root, 'docs')),
    markdownFiles(join(root, '.agents/skills/verify-eco')),
    markdownFiles(join(root, '.agents/skills/doc-sync')),
  )
  .filter(existsSync);

const missing: Array<string> = [];

for (const file of files) {
  readFileSync(file, 'utf8')
    .split('\n')
    .forEach((line, index) => {
      for (const [, token = ''] of line.matchAll(/`([^`\s]+)`/g)) {
        if (
          !PATH_TOKEN.test(token) ||
          token.startsWith('../') ||
          SKIPPED_ROOTS.some((skipped) => token.startsWith(skipped))
        ) {
          continue;
        }

        if (!exists(token.replace(/:\d+(?:-\d+)?$/, ''))) {
          missing.push(`${file.slice(root.length + 1)}:${index + 1}: \`${token}\``);
        }
      }
    });
}

// README.md and ROADMAP.md (English sources) <-> their -ja.md Japanese mirrors, and docs/ (Japanese source) <->
// docs/en/ (English mirror).
for (const [english, japanese] of [
  ['README.md', 'README-ja.md'],
  ['ROADMAP.md', 'ROADMAP-ja.md'],
]) {
  if (existsSync(join(root, english)) && !existsSync(join(root, japanese))) {
    missing.push(`${japanese}: no Japanese mirror of ${english}`);
  }

  if (existsSync(join(root, japanese)) && !existsSync(join(root, english))) {
    missing.push(`${english}: no English source for ${japanese}`);
  }
}

const docsDir = join(root, 'docs');
const enDir = join(docsDir, 'en');
const relative = (dir: string) => (path: string) => path.slice(dir.length + 1);
const japanese = markdownFiles(docsDir)
  .filter((path) => !path.startsWith(`${enDir}/`))
  .map(relative(docsDir));
const english = existsSync(enDir) ? markdownFiles(enDir).map(relative(enDir)) : [];

missing.push(
  ...japanese
    .filter((path) => !english.includes(path))
    .map((path) => `docs/en/${path}: no English twin of docs/${path}`),
  ...english
    .filter((path) => !japanese.includes(path))
    .map((path) => `docs/en/${path}: no Japanese source docs/${path}`),
);

if (missing.length > 0) {
  console.error(`${missing.length} documented path(s) do not exist:\n${missing.join('\n')}`);
  process.exit(1);
}

console.log(
  `${files.length} Markdown files checked: every documented path exists, every doc has its English twin`,
);
