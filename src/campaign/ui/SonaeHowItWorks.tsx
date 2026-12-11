import type { Campaign } from '../../fate/server.ts';
import { PrefectureName } from '../../ui/PrefectureSelect.tsx';

export default function SonaeHowItWorks({
  campaign,
  condition,
  testnet,
}: {
  campaign: Pick<Campaign, 'prefecture'>;
  condition: string;
  testnet: boolean;
}) {
  const prefecture = <PrefectureName name={campaign.prefecture ?? ''} />;

  return (
    <div className="alert alert-soft alert-info" role="status">
      <div className="flex flex-col gap-1 text-sm">
        <p>
          <fbt desc="Disaster fund: how it works">
            Donations are held on the ledger in escrow. When a quake of intensity 6- or more is
            observed in <fbt:param name="prefecture">{prefecture}</fbt:param>, xrpeco publishes the
            key and the organizer can collect. If nothing happens within a year, each donor can take
            their money back.
          </fbt>
        </p>
        <p className="text-base-content/70">
          <fbt desc="Disaster fund: trust note">
            Trust note: xrpeco holds no money and no private keys, but it holds the release key. If
            that key leaked early, the organizer could collect early.
          </fbt>
        </p>
        {testnet ? (
          <p className="text-base-content/70">
            <fbt desc="Disaster fund: on the test network the organizer can release the fund as a demo without a quake">
              On this test network the organizer can also release the fund as a demo at any time,
              with no quake.
            </fbt>
          </p>
        ) : null}
        <p className="font-mono text-xs break-all">
          <fbt desc="Disaster fund: crypto-condition the escrows are locked with">
            Condition: <fbt:param name="condition">{condition}</fbt:param>
          </fbt>
        </p>
      </div>
    </div>
  );
}
