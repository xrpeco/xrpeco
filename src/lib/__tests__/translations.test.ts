import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as v from 'valibot';
import { expect, test } from 'vite-plus/test';

const translationEntrySchema = v.object({
  translations: v.pipe(
    v.array(
      v.object({
        translation: v.string(),
        variations: v.record(v.string(), v.unknown()),
      }),
    ),
    v.minLength(1),
  ),
});

const translationFileSchema = v.object({
  translations: v.record(v.string(), v.unknown()),
});

const root = resolve(import.meta.dirname, '../../..');

// CI's fbtee:prepare + git diff catches missing and status=new entries, but leaves an entry with an empty translations
// array intact.
test('ja-JP translations have no malformed entries or empty translation arrays', () => {
  const ja = v.parse(
    translationFileSchema,
    JSON.parse(readFileSync(resolve(root, 'translations/ja-JP.json'), 'utf8')),
  );

  const malformed = Object.entries(ja.translations)
    .filter(([, raw]) => !v.safeParse(translationEntrySchema, raw).success)
    .map(([hash]) => hash);

  expect(malformed).toEqual([]);
});
