import { readFileSync } from 'node:fs';
import * as v from 'valibot';
import { expect, test } from 'vite-plus/test';

const HEX_COLOR = /^#[0-9a-f]{3,8}$/i;
const ROOTED_PATH = /^\//;

// Chrome shows no install button when a required field or icon size is missing, and says nothing about it. Parsing
// the public file here makes a missing or renamed field fail by name, and the checks below read a complete manifest.
const manifest = v.parse(
  v.object({
    background_color: v.pipe(v.string(), v.regex(HEX_COLOR)),
    display: v.picklist(['fullscreen', 'minimal-ui', 'standalone']),
    icons: v.array(
      v.object({
        purpose: v.optional(v.string()),
        sizes: v.string(),
        src: v.pipe(v.string(), v.nonEmpty()),
      }),
    ),
    name: v.pipe(v.string(), v.nonEmpty()),
    scope: v.literal('/'),
    short_name: v.pipe(v.string(), v.nonEmpty()),
    start_url: v.pipe(v.string(), v.regex(ROOTED_PATH)),
    theme_color: v.pipe(v.string(), v.regex(HEX_COLOR)),
  }),
  JSON.parse(
    readFileSync(new URL('../../../public/manifest.webmanifest', import.meta.url), 'utf8'),
  ),
);

test('the manifest keeps what makes the app installable', () => {
  const iconSizes = new Set(manifest.icons.map(({ sizes }) => sizes));

  expect(iconSizes.has('192x192')).toBe(true);
  expect(iconSizes.has('512x512')).toBe(true);
  expect(manifest.icons.some(({ purpose }) => purpose?.includes('maskable'))).toBe(true);
});
