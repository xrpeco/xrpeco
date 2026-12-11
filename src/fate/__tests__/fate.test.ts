import * as v from 'valibot';
import { expect, test } from 'vite-plus/test';
import { clampPageSizes } from '../pageArgs.ts';
import { userNameInput } from '../userName.ts';

type Args = Record<string, number | string | Record<string, number | string>>;

const operation = (args: Args) => ({ args, id: 'a', kind: 'list', name: 'campaigns', select: [] });

test('clampPageSizes caps nested page sizes and leaves the rest alone', () => {
  const body = {
    operations: [
      operation({ first: 24, flows: { after: 'c1', first: 1_000_000 }, prefecture: '熊本県' }),
      operation({ flows: { last: 5000 } }),
    ],
    version: 3,
  };

  expect(JSON.parse(clampPageSizes(JSON.stringify(body)) ?? '')).toEqual({
    operations: [
      operation({ first: 24, flows: { after: 'c1', first: 200 }, prefecture: '熊本県' }),
      operation({ flows: { last: 200 } }),
    ],
    version: 3,
  });
  expect(() => clampPageSizes('not json')).toThrow();
});

// Math.min alone lets first: -2 through, and the Drizzle adapter then runs the nested query with no LIMIT.
test('clampPageSizes turns a negative or zero page size into a real one', () => {
  const body = {
    operations: [
      operation({ first: -2, flows: { first: -1_000_000, last: 0 } }),
      operation({ flows: { last: -2 } }),
    ],
    version: 3,
  };

  expect(JSON.parse(clampPageSizes(JSON.stringify(body)) ?? '')).toEqual({
    operations: [
      operation({ first: 1, flows: { first: 1, last: 1 } }),
      operation({ flows: { last: 1 } }),
    ],
    version: 3,
  });
});

test('trims the name before it is stored', () => {
  expect(v.parse(userNameInput, { name: '  Bo  ' })).toEqual({ name: 'Bo' });
});

test.each(['a', ' a ', '   '])('rejects name %j that is too short after trimming', (name) => {
  const result = v.safeParse(userNameInput, { name });

  expect(result.success).toBe(false);
  expect(result.issues?.[0]).toMatchObject({ requirement: 2, type: 'min_length' });
});

test('accepts the longest allowed name and names the real limit when too long', () => {
  expect(v.safeParse(userNameInput, { name: '山'.repeat(50) }).success).toBe(true);

  const result = v.safeParse(userNameInput, { name: '山'.repeat(51) });

  expect(result.success).toBe(false);
  expect(result.issues?.[0]).toMatchObject({ requirement: 50, type: 'max_length' });
});
