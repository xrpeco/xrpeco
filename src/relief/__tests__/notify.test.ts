import { expect, test } from 'vite-plus/test';
import { DONOR_LAYERS } from '../../demo/scenario.ts';
import type { LedgerGrant } from '../engine.ts';
import { claimNotice } from '../notify.ts';

const metro = DONOR_LAYERS[1]!.wallet;
const escrowId = 'E'.repeat(64);

const grant: LedgerGrant = {
  lockedRlusd: 16.25,
  cancelAfterUnix: 0,
  condition: null,
  createHash: 'A'.repeat(64),
  createdAtUnix: 0,
  donorId: 'metro',
  donorTitle: '被災者生活再建支援基金（全都道府県）',
  householdId: 'hh-sato',
  householdName: '墨田区 世帯モデル A（78歳・単身）',
  id: escrowId,
  memo: null,
  owner: metro,
  sequence: 1,
  settleHash: 'B'.repeat(64),
  status: 'claimed',
  useRestriction: '',
  zoneName: '',
};

test('the notice names the donor, the household and the amount, and opens /relief', () => {
  const notice = claimNotice(grant);

  expect(notice.title).toContain('被災者生活再建支援基金（全都道府県）');
  expect(notice.summary).toContain('16.25 RLUSD');
  expect(notice.summary).toContain('墨田区 世帯モデル A');
  expect(notice.path).toBe('/relief');
  expect(notice.id).toBe(`relief-claim-${escrowId}`);
  expect(notice.accounts).toEqual([metro]);
  expect(notice.prefectures).toEqual([]);
});
