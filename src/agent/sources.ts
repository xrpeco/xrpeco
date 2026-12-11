import * as v from 'valibot';
import type { JsonValue } from 'xrp-dev/x402';
import { jsonValue } from './schema.ts';

const SOURCE_KEYS = new Set(['explorer', 'map', 'more', 'receipt', 'receipts', 'url', 'website']);
const MAX_SOURCES = 8;

const link = v.pipe(v.string(), v.regex(/^https?:\/\//), v.url());
const record = v.record(v.string(), jsonValue);

export type Source = { href: string; label: string };

// Every link the tools returned (box pages, receipts, official alerts, the explorer), titled where a tool named it.
export const sourcesOf = (results: ReadonlyArray<JsonValue>): Array<Source> => {
  const found = new Map<string, string>();

  const add = (href: JsonValue, label?: JsonValue) => {
    if (v.is(link, href) && !found.has(href)) {
      const url = new URL(href);
      found.set(href, v.is(v.string(), label) ? label : `${url.host}${url.pathname}`);
    }
  };

  const walk = (value: JsonValue | undefined) => {
    if (Array.isArray(value)) {
      value.forEach(walk);
    } else if (v.is(record, value)) {
      for (const [key, item] of Object.entries(value)) {
        if (!SOURCE_KEYS.has(key)) {
          walk(item);
        } else if (Array.isArray(item)) {
          item.forEach((href) => add(href));
        } else {
          add(item, key === 'url' ? value.title : undefined);
        }
      }
    }
  };

  results.forEach(walk);

  return [...found].slice(0, MAX_SOURCES).map(([href, label]) => ({ href, label }));
};
