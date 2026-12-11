import { beforeEach, expect, test, vi } from 'vite-plus/test';
import periodic from '../../../crons/periodic.ts';
import { partialFake } from '../../test/fakes.ts';

// crons/periodic.ts is tested from here: vite.config.ts collects no tests under crons/.

const jobs = vi.hoisted(() => ({
  health: vi.fn<typeof import('../../../crons/_health.ts').recordHealth>(),
  news: vi.fn<typeof import('../../../crons/_news.ts').ingestNews>(),
  quake: vi.fn<typeof import('../../../crons/_quake.ts').releaseQuakeBoxes>(),
  verifier: vi.fn<typeof import('../../../crons/_verifier.ts').sweepVerifierCredentials>(),
  reports: vi.fn<typeof import('../../../crons/_reports.ts').repinReports>(),
  reminder: vi.fn<typeof import('../../../crons/_reminder.ts').sendTodaysReminders>(),
  residence: vi.fn<typeof import('../../../crons/_residence.ts').sweepRevokedResidence>(),
  turn: vi.fn<typeof import('../../../crons/_turn.ts').recordTurnUsage>(),
  paymentInvoices: vi.fn<typeof import('../../call/paymentStore.ts').purgeExpiredPaymentInvoices>(),
  verification: vi.fn<typeof import('../../user/verificationPurge.ts').purgeExpiredRows>(),
}));

vi.mock('../../../crons/_news.ts', () => ({ ingestNews: jobs.news }));

vi.mock('../../../crons/_health.ts', () => ({ recordHealth: jobs.health }));

vi.mock('../../../crons/_quake.ts', () => ({ releaseQuakeBoxes: jobs.quake }));

vi.mock('../../../crons/_reports.ts', () => ({ repinReports: jobs.reports }));

vi.mock('../../../crons/_verifier.ts', () => ({ sweepVerifierCredentials: jobs.verifier }));

vi.mock('../../../crons/_reminder.ts', () => ({ sendTodaysReminders: jobs.reminder }));

vi.mock('../../../crons/_residence.ts', () => ({ sweepRevokedResidence: jobs.residence }));

vi.mock('../../../crons/_turn.ts', () => ({ recordTurnUsage: jobs.turn }));

vi.mock('../../user/verificationPurge.ts', () => ({
  purgeExpiredRows: jobs.verification,
}));

vi.mock('../../call/paymentStore.ts', () => ({
  purgeExpiredPaymentInvoices: jobs.paymentInvoices,
}));
// Calls are counted per run: a job counted from an earlier run would hide one that stopped running at a later time.
// SAFETY: the dispatcher reads only `scheduledTime` and hands the rest to the (mocked) jobs.
const runAt = (hour: number, minute: number) => {
  for (const job of Object.values(jobs)) {
    job.mockClear();
  }

  return periodic(
    partialFake({ cron: '*/5 * * * *', scheduledTime: Date.UTC(2026, 10, 28, hour, minute) }),
    partialFake({}),
    partialFake({}),
  );
};

const ran = () =>
  Object.entries(jobs)
    .filter(([, job]) => job.mock.calls.length > 0)
    .map(([name]) => name)
    .sort();

beforeEach(() => {
  for (const job of Object.values(jobs)) {
    job.mockReset();
    job.mockResolvedValue(undefined);
  }
});

test('each periodic job runs only on its scheduled UTC cadence', async () => {
  await runAt(10, 5);
  expect(ran()).toEqual(['news', 'verifier']);

  await runAt(10, 10);
  expect(ran()).toEqual(['health', 'news', 'quake']);

  await runAt(10, 30);
  expect(ran()).toEqual(['health', 'news', 'quake', 'reports']);

  await runAt(11, 0);
  expect(ran()).toEqual(['health', 'news', 'quake', 'turn']);

  await runAt(0, 0);
  expect(ran()).toEqual(['health', 'news', 'quake', 'reminder', 'turn']);
  expect(jobs.reminder).toHaveBeenCalledTimes(1);

  await runAt(1, 0);
  expect(ran()).toEqual(['health', 'news', 'quake', 'residence', 'turn']);
  expect(jobs.residence).toHaveBeenCalledTimes(1);

  await runAt(1, 5);
  expect(ran()).toEqual(['news', 'verifier']);

  await runAt(2, 0);
  expect(ran()).toEqual(['health', 'news', 'paymentInvoices', 'quake', 'turn', 'verification']);
  expect(jobs.verification).toHaveBeenCalledTimes(1);
  expect(jobs.paymentInvoices).toHaveBeenCalledTimes(1);
  await runAt(2, 5);
  expect(ran()).toEqual(['news', 'verifier']);
});

test('a failing feed neither stops the health record nor the quake check, and the run is reported as failed', async () => {
  jobs.news.mockRejectedValue(new Error('JMA down'));
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});

  await expect(runAt(10, 20)).rejects.toThrow('news failed');
  expect(logged).toHaveBeenCalledWith('periodic cron: news failed', expect.any(Error));
  expect(jobs.health).toHaveBeenCalledTimes(1);
  expect(jobs.quake).toHaveBeenCalledTimes(1);
});
