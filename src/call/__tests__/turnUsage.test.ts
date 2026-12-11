import * as v from 'valibot';
import { expect, test } from 'vite-plus/test';
import {
  egressBytesFromResponse,
  isTurnBudgetHigh,
  isTurnRelayLimited,
  monthToDate,
  TURN_MONTHLY_BUDGET_BYTES,
  turnEgressResponse,
} from '../turnUsage.ts';

const now = new Date('2026-11-15T12:00:00Z');
const hoursBefore = (hours: number) => now.getTime() - hours * 60 * 60 * 1000;

test.each([
  ['a reading at the budget limits the relay', TURN_MONTHLY_BUDGET_BYTES, hoursBefore(1), true],
  [
    'a reading under the budget keeps the relay on',
    TURN_MONTHLY_BUDGET_BYTES - 1,
    hoursBefore(1),
    false,
  ],
  ['a reading older than three days is ignored', TURN_MONTHLY_BUDGET_BYTES, hoursBefore(73), false],
] as const)('%s', (_name, bytes, readAt, limited) => {
  expect(isTurnRelayLimited({ bytes, readAt }, now)).toBe(limited);
});

test('no reading never limits the relay', () => {
  expect(isTurnRelayLimited(null, now)).toBe(false);
});

test('a fresh reading from the previous month is ignored', () => {
  const justAfterMidnight = new Date('2026-11-01T01:00:00Z');
  const lastNight = Date.parse('2026-10-31T23:00:00Z');

  expect(
    isTurnRelayLimited({ bytes: TURN_MONTHLY_BUDGET_BYTES, readAt: lastNight }, justAfterMidnight),
  ).toBe(false);
});

test.each([
  ['usage at 80% of the budget is high', 0.8, true],
  ['usage just under 80% is not high', 0.79, false],
] as const)('%s', (_name, share, high) => {
  expect(
    isTurnBudgetHigh({ bytes: TURN_MONTHLY_BUDGET_BYTES * share, readAt: hoursBefore(1) }, now),
  ).toBe(high);
});

test('no reading means no warning', () => {
  expect(isTurnBudgetHigh(null, now)).toBe(false);
});

const response = (groups: ReadonlyArray<{ egressBytes: number }>) => ({
  data: {
    viewer: {
      accounts: [{ callsTurnUsageAdaptiveGroups: groups.map((sum) => ({ sum })) }],
    },
  },
});

test('the reading is the egress summed over every key', () => {
  expect(egressBytesFromResponse(response([{ egressBytes: 1000 }, { egressBytes: 2500 }]))).toBe(
    3500,
  );
});

test('a GraphQL error body fails the schema, so no reading is taken', () => {
  expect(
    v.safeParse(turnEgressResponse, { data: null, errors: [{ message: 'denied' }] }).success,
  ).toBe(false);
});

test('an account list that is not exactly one gives no reading', () => {
  expect(egressBytesFromResponse({ data: { viewer: { accounts: [] } } })).toBeNull();
  expect(
    egressBytesFromResponse({
      data: {
        viewer: {
          accounts: [{ callsTurnUsageAdaptiveGroups: [] }, { callsTurnUsageAdaptiveGroups: [] }],
        },
      },
    }),
  ).toBeNull();
});

test('the window runs from the first of the UTC month to today', () => {
  expect(monthToDate(new Date('2026-11-29T23:59:00Z'))).toEqual({
    dateFrom: '2026-11-01',
    dateTo: '2026-11-29',
  });
});
