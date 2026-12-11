import { computed, dataView, field, list, type Entity } from '@nkzw/fate/server';
import type {
  CampaignLedgerRow,
  CampaignRow,
  CampaignUpdateRow,
  LedgerFlowRow,
  RlusdFlowRow,
  UserRow,
} from '../../db/schema.ts';
import type { AppContext } from './context.ts';

// SAFETY: `field('email')` selections resolve to the user's email column, which is `string | null`.
export const userDataView = dataView<UserRow>('User')({
  email: computed<UserRow, string | null, AppContext>({
    authorize: ({ id }, context) => context?.sessionUser?.id === id,
    resolve: (_item, deps) => (deps.email as string | null) ?? null,
    select: {
      email: field('email'),
    },
  }),
  id: true,
  name: true,
  username: true,
});

// Server-side ledger index (crons/ledger.ts). Read-only mirrors of public ledger data.
const campaignLedgerDataView = dataView<CampaignLedgerRow>('CampaignLedger')({
  averageDrops: true,
  balanceDrops: true,
  donors: true,
  gifts: true,
  id: true,
  indexedLedger: true,
  lastGiftAt: true,
  medianDrops: true,
  paidOutDrops: true,
  receivedDrops: true,
  rlusdGifts: true,
  rlusdMicro: true,
});

const ledgerFlowDataView = dataView<LedgerFlowRow>('LedgerFlow')({
  closedAt: true,
  counterparty: true,
  direction: true,
  drops: true,
  hash: true,
  id: true,
  ledger: true,
  message: true,
});

// RLUSD gifts and payouts of a box, kept apart from `flows` (XRP, drops): `micro` is millionths of RLUSD.
const rlusdFlowDataView = dataView<RlusdFlowRow>('RlusdFlow')({
  closedAt: true,
  counterparty: true,
  direction: true,
  hash: true,
  id: true,
  ledger: true,
  message: true,
  micro: true,
});

const campaignUpdateDataView = dataView<CampaignUpdateRow>('CampaignUpdate')({
  createdAt: true,
  body: true,
  cid: true,
  id: true,
  photo: true,
  proof: true,
  txHashes: true,
});

// The fulfillment releases the escrows, so it stays on the server until the campaign is released.
export const campaignDataView = dataView<CampaignRow>('Campaign')({
  account: true,
  condition: true,
  closedAt: true,
  createdAt: true,
  deadline: true,
  description: true,
  flows: list(ledgerFlowDataView, { orderBy: [{ ledger: 'desc' }, { id: 'desc' }] }),
  fulfillment: computed<CampaignRow, string | null, AppContext>({
    resolve: (_item, deps) =>
      // SAFETY: `field('fulfillment')` selects the nullable text column.
      deps.releasedAt == null ? null : ((deps.fulfillment as string | null) ?? null),
    select: {
      fulfillment: field('fulfillment'),
      releasedAt: field('releasedAt'),
    },
  }),
  goalDrops: true,
  id: true,
  kind: true,
  lat: true,
  ledger: campaignLedgerDataView,
  lng: true,
  ownerId: true,
  photo: true,
  place: true,
  prefecture: true,
  beneficiary: true,
  releasedAt: true,
  rlusdFlows: list(rlusdFlowDataView, { orderBy: [{ ledger: 'desc' }, { id: 'desc' }] }),
  title: true,
  triggerNote: true,
  updates: list(campaignUpdateDataView, { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] }),
  url: true,
});

export type CampaignLedger = Entity<typeof campaignLedgerDataView, 'CampaignLedger'>;

export type LedgerFlow = Entity<typeof ledgerFlowDataView, 'LedgerFlow'>;

export type RlusdFlowEntity = Entity<typeof rlusdFlowDataView, 'RlusdFlow'>;

export type CampaignUpdate = Entity<typeof campaignUpdateDataView, 'CampaignUpdate'>;

export type User = Entity<typeof userDataView, 'User'>;

export type Campaign = Entity<
  typeof campaignDataView,
  'Campaign',
  { ledger: CampaignLedger | null }
>;

export const Root = {
  campaigns: list(campaignDataView, { orderBy: { createdAt: 'desc', id: 'desc' } }),
  viewer: userDataView,
};
