import { expect, test } from 'vite-plus/test';
import {
  campaignEnded,
  campaignFigures,
  cranesTabMode,
  isNewCampaign,
  receivedRlusd,
} from '../campaignView.ts';

const day = 86_400_000;
const deadline = Date.UTC(2030, 0, 10);

const row = (direction: 'in' | 'out', closedAt: number | null, micro: bigint) => ({
  closedAt,
  counterparty: 'r',
  direction,
  hash: `${direction}${closedAt}`,
  message: null,
  micro,
});

const flow = (direction: 'in' | 'out', closedAt: number, drops: bigint) => ({
  closedAt,
  counterparty: 'r',
  direction,
  drops,
  hash: `${direction}${closedAt}`,
  message: null,
});
test('a RELIEF box ends once its deadline day has passed, a disaster fund never through the page', () => {
  expect(campaignEnded('RELIEF', deadline, deadline)).toBe(true);
  expect(campaignEnded('RELIEF', deadline, deadline - 3 * day)).toBe(false);
  expect(campaignEnded('SONAE', deadline, deadline)).toBe(false);
  expect(campaignEnded('RELIEF', null, deadline)).toBe(false);
});

test('received RLUSD counts incoming rows dated on or after opening, in bigint micro units', () => {
  const flows = [
    row('in', 200, 1_500_000n),
    row('in', 50, 9_000_000n),
    row('out', 300, 4_000_000n),
    row('in', null, 7_000_000n),
    row('in', 100, 2_000_000_000_000_000_000n),
  ];

  expect(receivedRlusd(flows, 100)).toBe(2_000_000_000_001_500_000n);
});

test('the cranes tab shows a failed book read first, and hides the empty state of a RELIEF box without a pledge path', () => {
  const base = {
    bookFailed: false,
    count: 0,
    givesThroughPage: true,
    hasIndex: false,
    isRelief: true,
    loading: false,
    hasGifts: false,
    online: true,
  };

  expect(cranesTabMode({ ...base, bookFailed: true, loading: true })).toBe('error');
  expect(cranesTabMode({ ...base, hasIndex: true, bookFailed: true, loading: true })).toBe(
    'loading',
  );
  expect(cranesTabMode({ ...base, online: false })).toBe('offline');
  expect(cranesTabMode({ ...base, givesThroughPage: false })).toBe('hidden');
  expect(cranesTabMode({ ...base, isRelief: false })).toBe('hidden');
  expect(cranesTabMode(base)).toBe('empty');
  expect(cranesTabMode({ ...base, hasGifts: true, count: 3 })).toBe('cranes');
});

test('without the index, figures come from the page ledger rows alone', () => {
  const figures = campaignFigures({
    ahead: [],
    complete: false,
    donations: [flow('in', 1, 3n), flow('in', 2, 1n)],
    index: null,
    openedAt: 0,
    spent: [flow('out', 5, 5n)],
  });

  expect(figures.paidOut).toBe(5n);
  expect(figures.stats.count).toBe(2);
  expect(figures.stats.total).toBe(4n);
  expect(figures.pending).toBe(false);
});

const index = {
  averageDrops: 2,
  donors: 7,
  gifts: 10,
  lastGiftAt: 100,
  medianDrops: 3,
  paidOutDrops: 40,
  receivedDrops: 500,
};

test('with a partial history, gifts the index has not reached move count, total, last and average; donors and median wait', () => {
  const figures = campaignFigures({
    ahead: [flow('in', 160, 9n), flow('out', 70, 4n), flow('in', 40, 1n)],
    complete: false,
    donations: [],
    index,
    openedAt: 50,
    spent: [],
  });

  expect(figures.paidOut).toBe(44n);
  expect(figures.pending).toBe(true);
  expect(figures.stats).toEqual({
    average: 46n,
    count: 11,
    donors: 7,
    last: 160,
    median: 3n,
    total: 509n,
  });
});

test('right after a gift, a fully loaded box counts its new donor at once instead of waiting for the index', () => {
  const gift = { ...flow('in', 160, 4n), counterparty: 'rNew', hash: 'new' };
  const figures = campaignFigures({
    ahead: [gift],
    complete: true,
    donations: [gift, flow('in', 100, 2n), flow('in', 90, 2n)],
    index: { ...index, averageDrops: 2, donors: 1, gifts: 2, medianDrops: 2, receivedDrops: 4 },
    openedAt: 50,
    spent: [],
  });

  expect(figures.pending).toBe(false);
  expect(figures.stats).toMatchObject({ average: 2n, count: 3, donors: 2, median: 2n, total: 8n });
});

test('with nothing ahead of the index, its figures stand as they are', () => {
  const figures = campaignFigures({
    ahead: [],
    complete: false,
    donations: [],
    index,
    openedAt: 50,
    spent: [],
  });

  expect(figures.pending).toBe(false);
  expect(figures.stats.average).toBe(2n);
});

test('a campaign is new for 72 hours after creation', () => {
  const created = '2026-01-01T00:00:00.000Z';
  const createdMs = new Date(created).getTime();

  expect(isNewCampaign(created, createdMs + 3 * day - 1)).toBe(true);
  expect(isNewCampaign(created, createdMs + 3 * day)).toBe(false);
});
