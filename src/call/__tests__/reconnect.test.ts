import { expect, test } from 'vite-plus/test';
import { reconnectPlan, RESTART_MAX } from '../reconnect.ts';

test.each(['new', 'connecting', 'connected', 'closed'] as const)(
  'a healthy or starting connection (%s) is left alone',
  (state) => {
    expect(reconnectPlan({ offerer: true, state, tries: 0 })).toEqual({ action: 'none' });
  },
);

test('the side that offered restarts ICE at once when the connection failed', () => {
  expect(reconnectPlan({ offerer: true, state: 'failed', tries: 0 })).toEqual({
    action: 'restart',
    afterMs: 0,
  });
});

test('a dropped connection gets a few seconds to heal before the restart', () => {
  const plan = reconnectPlan({ offerer: true, state: 'disconnected', tries: 1 });

  expect(plan.action).toBe('restart');
  expect(plan.action === 'restart' && plan.afterMs > 0).toBe(true);
});

test('after the allowed restarts the person is told, not left waiting', () => {
  expect(reconnectPlan({ offerer: true, state: 'failed', tries: RESTART_MAX })).toEqual({
    action: 'give-up',
    afterMs: 0,
  });
});

test('the answering side never offers; it gives up only well after the offerer would have', () => {
  expect(reconnectPlan({ offerer: false, state: 'disconnected', tries: 0 })).toEqual({
    action: 'none',
  });
  const plan = reconnectPlan({ offerer: false, state: 'failed', tries: 0 });

  expect(plan.action).toBe('give-up');
  expect(plan.action === 'give-up' && plan.afterMs >= 30_000).toBe(true);
});
