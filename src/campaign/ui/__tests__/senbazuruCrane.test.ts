import { expect, test, vi } from 'vite-plus/test';
import { craneReport, craneStage, receiveCrane } from '../senbazuruCrane.ts';

test('a named link overrides the report for donors and payout', () => {
  expect(craneReport({ donors: 3, reportTx: 'NAMED' }, { donors: 9, tx: 'REPORT' })).toEqual({
    donors: 3,
    reportTx: 'NAMED',
  });
  expect(craneReport(null, { donors: 9, tx: 'REPORT' })).toEqual({
    donors: 9,
    reportTx: 'REPORT',
  });
  expect(craneReport(null, null)).toEqual({ donors: null, reportTx: null });
});

test('only the box wallet can receive a verified crane; others see it is eligible or awaiting', () => {
  const report = { donors: 1, tx: 'T' };

  expect(craneStage({ credential: { accepted: true }, isBox: true, report })).toBe('held');
  expect(craneStage({ credential: { accepted: false }, isBox: true, report })).toBe('accept');
  expect(craneStage({ credential: { accepted: false }, isBox: false, report })).toBe('awaiting');
  expect(craneStage({ credential: null, isBox: true, report })).toBe('receive');
  expect(craneStage({ credential: null, isBox: false, report })).toBe('eligible');
  expect(craneStage({ credential: null, isBox: true, report: null })).toBe('none');
  expect(craneStage({ credential: null, isBox: false, report: null })).toBe('none');
});

test('receiveCrane issues first, then immediately accepts and reloads', async () => {
  const steps: Array<string> = [];

  await receiveCrane({
    accept: async () => {
      steps.push('accept');
    },
    issue: async () => {
      steps.push('issue');
    },
    reload: () => {
      steps.push('reload');
    },
  });

  expect(steps).toEqual(['issue', 'accept', 'reload']);
});

test('a failed accept after issuance still reloads', async () => {
  const reload = vi.fn();

  await expect(
    receiveCrane({
      accept: async () => {
        throw new Error('passkey cancelled');
      },
      issue: async () => {},
      reload,
    }),
  ).rejects.toThrow('passkey cancelled');
  expect(reload).toHaveBeenCalledTimes(1);
});

test('a failed issue neither accepts nor reloads', async () => {
  const accept = vi.fn();
  const reload = vi.fn();

  await expect(
    receiveCrane({
      accept,
      issue: async () => {
        throw new Error('not_box_owner');
      },
      reload,
    }),
  ).rejects.toThrow('not_box_owner');
  expect(accept).not.toHaveBeenCalled();
  expect(reload).not.toHaveBeenCalled();
});
