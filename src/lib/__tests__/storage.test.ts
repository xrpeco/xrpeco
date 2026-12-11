import { createStore } from 'jotai';
import * as v from 'valibot';
import { afterEach, expect, test, vi } from 'vite-plus/test';
import { freshStorage } from '../../test/fakes.ts';
import { storedAtom } from '../storage.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

// storage.ts reads only where `window` exists, so Node plays a browser tab here.
const readAs = <T>(schema: v.GenericSchema<unknown, T>, fallback: T, raw?: string) => {
  const items = freshStorage();
  vi.stubGlobal('window', globalThis);
  if (raw !== undefined) {
    items.set('eco:test', raw);
  }

  return createStore().get(storedAtom('eco:test', schema, fallback));
};
test('a stored value that matches the schema is read back', () => {
  expect(readAs(v.array(v.number()), [], '[1,2]')).toEqual([1, 2]);
});

test('a missing, corrupt or outdated value falls back instead of throwing', () => {
  expect(readAs(v.array(v.number()), [0])).toEqual([0]);
  expect(readAs(v.array(v.number()), [0], '[1,')).toEqual([0]);
  expect(readAs(v.array(v.number()), [0], '{"tickets":[1]}')).toEqual([0]);
});

test('a plain string an older build stored without JSON quotes still reads', () => {
  expect(readAs(v.string(), '', '熊本県')).toBe('熊本県');
});

test('storage that throws, as in private mode, falls back', () => {
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('localStorage', {
    getItem: () => {
      throw new DOMException('blocked', 'SecurityError');
    },
  });

  expect(createStore().get(storedAtom('eco:test', v.array(v.number()), [0]))).toEqual([0]);
});
