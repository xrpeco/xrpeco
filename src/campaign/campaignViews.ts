import { defer, useLiveView, useRequest, view } from 'react-fate';
import type {
  Campaign,
  CampaignLedger,
  CampaignUpdate,
  LedgerFlow,
  RlusdFlowEntity,
} from '../fate/server.ts';

const FLOW_PAGE = 100;

export const FlowView = view<LedgerFlow>()({
  closedAt: true,
  counterparty: true,
  direction: true,
  drops: true,
  hash: true,
  id: true,
  ledger: true,
  message: true,
});

export const RlusdFlowView = view<RlusdFlowEntity>()({
  closedAt: true,
  counterparty: true,
  direction: true,
  hash: true,
  id: true,
  ledger: true,
  message: true,
  micro: true,
});

export const RlusdFlowConnectionView = {
  args: { first: FLOW_PAGE },
  items: { node: RlusdFlowView },
  pagination: { hasNext: true },
};

// Indexed on the server (crons/ledger.ts), newest first, paged; the browser checks the head against the ledger.
export const FlowConnectionView = {
  args: { first: FLOW_PAGE },
  items: { node: FlowView },
  pagination: { hasNext: true },
};

export const UpdateView = view<CampaignUpdate>()({
  body: true,
  cid: true,
  createdAt: true,
  id: true,
  photo: true,
  proof: true,
  txHashes: true,
});

export const UpdateConnectionView = {
  args: { first: 50 },
  items: { node: UpdateView },
  pagination: { hasNext: true },
};

export const IndexView = view<CampaignLedger>()({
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

export const CampaignView = view<Campaign>()({
  account: true,
  beneficiary: true,
  closedAt: true,
  condition: true,
  createdAt: true,
  deadline: true,
  description: true,
  flows: FlowConnectionView,
  fulfillment: true,
  goalDrops: true,
  id: true,
  kind: true,
  lat: true,
  ledger: IndexView,
  lng: true,
  ownerId: true,
  photo: true,
  place: true,
  prefecture: true,
  releasedAt: true,
  rlusdFlows: RlusdFlowConnectionView,
  title: true,
  updates: defer(UpdateConnectionView),
  url: true,
});

export const useCampaignRecord = (id: string) =>
  useLiveView(
    CampaignView,
    useRequest(
      { campaign: { id, view: CampaignView } },
      { mode: 'stale-while-revalidate', timeout: 15_000 },
    ).campaign,
  );

export type CampaignRecord = ReturnType<typeof useCampaignRecord>;
