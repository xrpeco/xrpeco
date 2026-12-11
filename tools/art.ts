// Downloads the illustrations the app shows (src/lib/art.ts) into public/art, which git ignores: いらすとや keeps the
// copyright and forbids redistributing the files, so they cannot sit in a public repository under its licence.
// `vp run build` and `deploy` run this first, and a failed download fails them: a deploy never goes out with a blank
// where a drawing belongs. The image host promises no permanent URLs, so `dev:setup` (and with it the Docker build)
// passes --optional: a reviewer's checkout still builds, with that drawing's place left empty.
/* eslint-disable no-console -- a command-line tool whose output is the report */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { APP_ART } from '../src/lib/art.ts';

const DIR = 'public/art';

// Shown at 80 CSS pixels; 240 covers a 3x screen. The host scales by the size in the path.
const SIZE = 's240';

const optional = process.argv.includes('--optional');

mkdirSync(DIR, { recursive: true });

await Promise.all(
  Object.entries(APP_ART).map(async ([name, url]) => {
    const file = `${DIR}/${name}.png`;

    if (existsSync(file)) {
      return;
    }

    const response = await fetch(url.replace(/\/s\d+\//, `/${SIZE}/`)).catch(() => null);

    if (!response?.ok) {
      const problem = `art: could not download ${name} (${response?.status ?? 'no answer'})`;

      if (!optional) {
        throw new Error(problem);
      }

      console.warn(`${problem}; its place on the page stays empty`);
      return;
    }

    writeFileSync(file, new Uint8Array(await response.arrayBuffer()));
    console.log(`art: ${file}`);
  }),
);
