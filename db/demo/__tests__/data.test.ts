import { afterEach, expect, test, vi } from 'vite-plus/test';
import { PREFECTURES } from '../../../src/lib/prefectures.ts';
import {
  anpiReports,
  campaigns,
  donations,
  escrows,
  payout,
  posts,
  sonaeIds,
  users,
  walletNames,
} from '../data.ts';

test('demo seed data satisfies all referential and domain invariants', () => {
  const owners = new Set<string>(users.map((u) => u.data.username));
  const wallets = new Set<string>(walletNames);
  const prefectures = new Set<string>(PREFECTURES);
  const campaignIds = new Set<string>();

  for (const box of campaigns) {
    expect(campaignIds.has(box.id), `duplicate campaign id ${box.id}`).toBe(false);
    campaignIds.add(box.id);
    expect(owners.has(box.owner), `unknown owner ${box.owner}`).toBe(true);
    expect(wallets.has(box.id), `campaign wallet missing ${box.id}`).toBe(true);
    expect(prefectures.has(box.prefecture), `invalid prefecture ${box.prefecture}`).toBe(true);
    expect(box.goalXrp).toBeGreaterThan(0);

    for (const payee of box.payees) {
      expect(wallets.has(payee.wallet), `missing payee wallet ${payee.wallet}`).toBe(true);
    }
  }

  for (const post of posts) {
    expect(wallets.has(post.wallet), `missing post wallet ${post.wallet}`).toBe(true);
    expect(prefectures.has(post.prefecture), `invalid post prefecture ${post.prefecture}`).toBe(
      true,
    );
  }

  for (const report of anpiReports) {
    expect(wallets.has(report.wallet), `missing anpi wallet ${report.wallet}`).toBe(true);
  }

  for (const gift of donations) {
    expect(wallets.has(gift.from), `missing donor wallet ${gift.from}`).toBe(true);
    expect(campaignIds.has(gift.to), `unknown donation target ${gift.to}`).toBe(true);
    expect(gift.drops).toBeGreaterThan(0n);
  }

  const sonae = new Set(sonaeIds);

  for (const escrow of escrows) {
    expect(wallets.has(escrow.from), `missing escrow donor ${escrow.from}`).toBe(true);
    expect(sonae.has(escrow.to), `escrow target is not SONAE: ${escrow.to}`).toBe(true);
    expect(escrow.drops).toBeGreaterThan(0n);
  }

  expect(campaignIds.has(payout.from)).toBe(true);
  expect(wallets.has(payout.to)).toBe(true);
});

afterEach(() => vi.useRealTimers());

test('one SONAE box is past its deadline and has reported, so the thank-you crane and the bonus panel can be seen', () => {
  // The other deadlines run from 2026-12-31 to 2027; this pins the day the demo is shown.
  vi.useFakeTimers({ now: new Date('2026-12-10T00:00:00Z'), toFake: ['Date'] });

  const reported = campaigns.filter(
    (box) =>
      box.kind === 'SONAE' &&
      box.deadline !== null &&
      box.deadline.getTime() < Date.now() &&
      box.updates.length > 0,
  );

  expect(reported.map((box) => box.id)).toEqual(['niigata-sonae']);
});
