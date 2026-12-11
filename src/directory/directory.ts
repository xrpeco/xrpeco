import * as v from 'valibot';
import type { RpcClient } from 'xrp-dev/client';
import type { CampaignKind } from '../../db/schema.ts';
import { mapLimit } from '../lib/mapLimit.ts';
import { isMissing, readObjects } from '../xrpl/account.ts';
import {
  CREDENTIALS,
  credentialEntry,
  isCredentialExpired,
  LSF_ACCEPTED,
} from '../xrpl/credential.ts';

export type DirectoryCampaign = {
  account: string;
  createdAt: number;
  /** Only the directory page loads it. */
  goalDrops?: number | null;
  id: string;
  kind: CampaignKind;
  prefecture: string | null;
  title: string;
};

export type CampaignStats = { count: number; received: bigint };

/** The boxes' own totals added up: boxes without an indexed ledger count as boxes but add no gifts or XRP. */
export const summarizeBoxes = (
  campaigns: ReadonlyArray<DirectoryCampaign>,
  stats: ReadonlyMap<string, CampaignStats>,
) =>
  campaigns.reduce(
    (total, { id }) => {
      const box = stats.get(id);

      return {
        boxes: total.boxes,
        gifts: total.gifts + (box?.count ?? 0),
        received: total.received + (box?.received ?? 0n),
      };
    },
    { boxes: campaigns.length, gifts: 0, received: 0n },
  );

export type CampaignFilter = {
  kind: 'ALL' | CampaignKind;
  prefecture: string;
  query: string;
  sort: 'newest' | 'received';
};

const matches = (campaign: DirectoryCampaign, { kind, prefecture, query }: CampaignFilter) => {
  const needle = query.trim().toLowerCase();

  return (
    (kind === 'ALL' || campaign.kind === kind) &&
    (prefecture === '' || campaign.prefecture === prefecture) &&
    (needle === '' ||
      [campaign.title, campaign.account, campaign.prefecture ?? ''].some((text) =>
        text.toLowerCase().includes(needle),
      ))
  );
};

// Boxes whose ledger is not read yet sort below every read one, even an empty one.
const receivedOf = (stats: ReadonlyMap<string, CampaignStats>, id: string) =>
  stats.get(id)?.received ?? -1n;

export const arrangeCampaigns = (
  campaigns: ReadonlyArray<DirectoryCampaign>,
  stats: ReadonlyMap<string, CampaignStats>,
  filter: CampaignFilter,
) =>
  campaigns
    .filter((campaign) => matches(campaign, filter))
    .toSorted((a, b) => {
      const byReceived =
        filter.sort === 'received' ? receivedOf(stats, b.id) - receivedOf(stats, a.id) : 0n;

      return byReceived === 0n ? b.createdAt - a.createdAt : byReceived > 0n ? 1 : -1;
    });

// Public RPC servers throttle bursts per client; two readers at a time stays under the limit with a dozen boxes.
export const LEDGER_CONCURRENCY = 2;

/** `account`'s shop credentials (ECO_SHOP, XLS-70), as issuer or subject, that were accepted and have not expired. */
export const readShopCredentials = async (client: RpcClient, account: string) =>
  (await readObjects(client, account, 'credential')).flatMap((object) => {
    const parsed = v.safeParse(credentialEntry, object);

    return parsed.success &&
      parsed.output.CredentialType === CREDENTIALS.SHOP &&
      (parsed.output.Flags & LSF_ACCEPTED) !== 0 &&
      !isCredentialExpired(parsed.output)
      ? [parsed.output]
      : [];
  });

type VerifiedShop = {
  campaignId: string;
  issuer: string;
  issuerTitle: string;
  subject: string;
};

const shopsOf = async (client: RpcClient, campaign: DirectoryCampaign) => {
  try {
    return (await readShopCredentials(client, campaign.account)).flatMap(
      (shop): Array<VerifiedShop> =>
        shop.Issuer === campaign.account
          ? [
              {
                campaignId: campaign.id,
                issuer: campaign.account,
                issuerTitle: campaign.title,
                subject: shop.Subject,
              },
            ]
          : [],
    );
  } catch (error) {
    if (error instanceof Error && isMissing(error)) {
      return [];
    }

    throw error;
  }
};

/** Shops a donation box vouched for (ECO_SHOP, XLS-70) that accepted it, newest box first. */
export const readVerifiedShops = async (
  client: RpcClient,
  campaigns: ReadonlyArray<DirectoryCampaign>,
) =>
  (
    await mapLimit(
      campaigns.toSorted((a, b) => b.createdAt - a.createdAt),
      LEDGER_CONCURRENCY,
      (campaign) => shopsOf(client, campaign),
    )
  ).flat();
