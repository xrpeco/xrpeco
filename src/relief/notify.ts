import type { PushMessage } from '../news/push.ts';
import type { LedgerGrant } from './engine.ts';

/** The push sent when a household finishes an escrow: which donor's money reached whom, and how much. It goes only
 * to devices that registered the donor's address (the escrow owner), not to everyone in the prefecture. */
export const claimNotice = (grant: LedgerGrant): PushMessage => ({
  accounts: [grant.owner],
  id: `relief-claim-${grant.id}`,
  path: '/relief',
  prefectures: [],
  summary: `${grant.householdName}が ${grant.lockedRlusd} RLUSD を受け取りました。台帳で確かめられます。`,
  title: `「${grant.donorTitle}」の支援金が届きました`,
});
