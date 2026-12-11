import { expect, test } from 'vite-plus/test';
import { inChunks } from '../d1.ts';

test('inChunks splits into bounded slices without losing items', () => {
  expect(inChunks([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
  expect(inChunks([], 90)).toEqual([]);
});
