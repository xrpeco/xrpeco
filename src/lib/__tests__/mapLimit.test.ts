import { expect, test } from 'vite-plus/test';
import { mapLimit } from '../mapLimit.ts';

test('mapLimit keeps order and never runs more than the limit at once', async () => {
  let running = 0;
  let peak = 0;
  const gates: Array<() => void> = [];

  const promise = mapLimit([1, 2, 3, 4, 5], 2, async (value) => {
    running++;
    peak = Math.max(peak, running);
    await new Promise<void>((resolve) => {
      gates.push(resolve);
    });
    running--;

    return value * 10;
  });

  let released = 0;

  // A macrotask per turn: if mapLimit never schedules work, the test timeout still fires instead of spinning forever.
  while (released < 5) {
    await new Promise((resolve) => setTimeout(resolve, 0));

    const next = gates.shift();

    if (next) {
      released++;
      next();
    }
  }

  expect(await promise).toEqual([10, 20, 30, 40, 50]);
  expect(peak).toBe(2);
});
