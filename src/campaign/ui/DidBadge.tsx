import { fbs } from 'fbtee';
import { BadgeCheck } from 'lucide-react';
import * as v from 'valibot';
import { httpStatusText } from '../../lib/formatError.ts';
import useTask from '../../lib/useTask.ts';
import { Button } from '../../ui/Button.tsx';
import ErrorText from '../../ui/ErrorText.tsx';
import {
  boxDescriptionUri,
  boxDidDocument,
  didPage,
  didSetTx,
  holdsOtherDocument,
  readDid,
  vouchesFor,
} from '../../xrpl/did.ts';
import { siteHost } from '../../xrpl/issuerDid.ts';
import { useClient, useNetwork } from '../../xrpl/network.ts';
import { useSend } from '../../xrpl/send.ts';
import useLedger from '../../xrpl/useLedger.ts';
import { useWallet } from '../../xrpl/walletStore.ts';
import { msOf } from '../campaignView.ts';
import type { CampaignRecord } from '../campaignViews.ts';

const pinned = v.object({ uri: v.pipe(v.string(), v.startsWith('ipfs://')) });

// The box's description pinned to IPFS (POST /api/ipfs), for the DID's URI: null when this deploy has no Pinata.
const pinDescription = async (campaign: CampaignRecord, page: string) => {
  const deadline = msOf(campaign.deadline);
  const res = await fetch('/api/ipfs', {
    body: JSON.stringify({
      content: {
        account: campaign.account,
        deadline: deadline === null ? null : new Date(deadline).toISOString(),
        description: campaign.description,
        goalDrops: campaign.goalDrops == null ? null : String(campaign.goalDrops),
        kind: campaign.kind,
        page,
        prefecture: campaign.prefecture ?? null,
        title: campaign.title,
      },
      name: `box ${campaign.id}`,
    }),
    headers: { 'content-type': 'application/json' },
    method: 'POST',
  });

  if (res.status === 201) {
    return v.parse(pinned, await res.json()).uri;
  }

  if (res.ok) {
    return null;
  }

  throw new Error(
    fbs(
      [
        'The DID is set, but the box description could not be put on IPFS. ',
        fbs.param('reason', httpStatusText(res.status)),
      ],
      'DID badge: pinning the box description failed after the DID was written; the param says why and what to do',
    ),
  );
};

// The box's own account publishes a DID document naming this page (XLS-40), and the box's description on IPFS in
// its URI. Only its key holder can set it, so the badge shows the receiving account claims this campaign without
// trusting our server. It says nothing about who the organizer is: that needs a credential from someone else.
export default function DidBadge({
  campaign,
  siteHosts,
}: {
  campaign: CampaignRecord;
  siteHosts: ReadonlyArray<string>;
}) {
  const { account } = campaign;
  const pathname = `/c/${campaign.id}`;
  const client = useClient();
  const preset = useNetwork();
  const wallet = useWallet();
  const { send } = useSend();
  const { error, pending, run } = useTask();
  const did = useLedger(() => readDid(client, account), account);
  const host = typeof window === 'undefined' ? '' : window.location.host;
  const ours = [host.toLowerCase(), ...siteHosts];
  const vouched =
    did.status === 'ready' && vouchesFor(didPage(did.data), host, pathname, siteHosts);

  const publish = () =>
    run(async () => {
      if (did.status !== 'ready') {
        return;
      }

      // Written to the ledger, so it names the site's own host; reading still accepts every host in siteHosts.
      const page = `https://${siteHost(siteHosts, host)}${pathname}`;
      // The DID goes on the ledger even when the pin fails; the failure is shown afterwards.
      const pin = await pinDescription(campaign, page).then(
        (uri) => ({ uri }),
        (error_: unknown) => ({ failure: error_, uri: null }),
      );

      await send(
        didSetTx(account, {
          document: boxDidDocument(preset.networkId, account, page),
          uri: boxDescriptionUri(did.data, pin.uri, ours),
        }),
      );
      did.reload();

      if ('failure' in pin) {
        throw pin.failure;
      }
    });

  const owner = wallet?.address === account && did.status === 'ready';

  if (vouched) {
    // A DID set before descriptions went to IPFS: the owner may add one where the URI is empty or ours.
    const describable =
      owner &&
      !did.data?.uri?.startsWith('ipfs://') &&
      boxDescriptionUri(did.data, 'ipfs://', ours) !== undefined;

    return (
      <>
        <span className="badge h-auto gap-1 py-0.5 text-left whitespace-normal badge-success">
          <BadgeCheck aria-hidden className="size-3.5" />
          <fbt desc="DID badge: the box's account names this page in its own DID on the ledger">
            This account names this page (DID)
          </fbt>
        </span>
        {describable ? (
          <Button disabled={pending} onClick={publish} size="sm" variant="ghost">
            <fbt desc="DID badge: button that pins the box description to IPFS and names it in the box's DID">
              Add the description to the DID (IPFS)
            </fbt>
          </Button>
        ) : null}
        <ErrorText error={error} />
      </>
    );
  }

  if (!owner) {
    return null;
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        disabled={pending}
        onClick={() => {
          if (
            holdsOtherDocument(did.data) &&
            !window.confirm(
              fbs(
                'This account already keeps a DID document of its own. Replace it with one that names this page? The old document is gone from the ledger afterwards.',
                'DID badge: confirm replacing a DID document the account set for something else',
              ),
            )
          ) {
            return;
          }

          publish();
        }}
        size="sm"
        variant="outline"
      >
        <BadgeCheck aria-hidden className="size-4" />
        <fbt desc="DID badge: publish button; it writes a DID that names this page">
          Name this page in my account’s DID
        </fbt>
      </Button>
      <span className="text-xs text-base-content/70">
        <fbt desc="DID badge: what publishing costs">
          It keeps one more ledger object, so one owner reserve stays locked until you delete it.
        </fbt>
      </span>
      <ErrorText error={error} />
    </div>
  );
}
