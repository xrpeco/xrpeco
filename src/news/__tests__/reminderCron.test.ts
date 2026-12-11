import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';
import { sendTodaysReminders } from '../../../crons/_reminder.ts';
import { partialFake } from '../../test/fakes.ts';

const { send } = vi.hoisted(() => ({ send: vi.fn<(message: unknown) => Promise<void>>() }));

// What a cron sees on Cloudflare: `void/env` without the secrets the scheduled bindings carry.
vi.mock('void/env', () => ({ env: { VAPID_SUBJECT: 'mailto:ops@example.invalid' } }));

vi.mock('void/db', () => import('../../test/voidDb.ts'));

vi.mock('void/queues', () => ({ queues: { 'news-push': { send } } }));

const run = (env: Record<string, string>) =>
  sendTodaysReminders(partialFake({}), partialFake(env), partialFake({}));

beforeEach(() => {
  send.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

test('the reminder is queued for the day it is in Japan', async () => {
  // 2026-11-30 15:30 UTC is already 1 December in Japan.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.UTC(2026, 10, 30, 15, 30));
  await run({ VAPID_PRIVATE_KEY: 'private', VAPID_PUBLIC_KEY: 'public' });

  expect(send).toHaveBeenCalledExactlyOnceWith({ after: '', day: 1, kind: 'reminder' });
});

test('without the VAPID keys of its scheduled bindings nothing is queued', async () => {
  await run({});

  expect(send).not.toHaveBeenCalled();
});
