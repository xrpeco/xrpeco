import { Link } from '@void/react';
import { useLocaleContext } from 'fbtee';
import { useState } from 'react';
import { useFateClient, view } from 'react-fate';
import { unsaved } from '../../fate/client.tsx';
import type { Campaign } from '../../fate/server.ts';
import { inChunks } from '../../lib/d1.ts';
import useTask from '../../lib/useTask.ts';
import { Button, buttonClasses } from '../../ui/Button.tsx';
import ErrorText from '../../ui/ErrorText.tsx';
import { LedgerLoading } from '../../ui/LedgerState.tsx';
import { BATCH_MAX, type InnerResult } from '../../xrpl/batch.ts';
import { summarizeBatch } from '../../xrpl/batchSummary.ts';
import {
  type Escrow,
  escrowCreateTx,
  escrowDrops,
  escrowFinishTx,
  rlusdAmount,
} from '../../xrpl/escrow.ts';
import { memo } from '../../xrpl/meaning.ts';
import { isMainnet, parseXrp, useClient, useNetwork } from '../../xrpl/network.ts';
import {
  escrowMicro,
  formatMicro,
  parseRlusd,
  readEscrowFacts,
  rlusdIssuer,
  escrowBlocker,
} from '../../xrpl/rlusd.ts';
import { useSend } from '../../xrpl/send.ts';
import useLedger from '../../xrpl/useLedger.ts';
import { useWallet } from '../../xrpl/walletStore.ts';
import { signProof } from '../proof.ts';
import { proofName } from '../proofName.ts';
import { pledgeStage, type Release } from '../release.ts';
import { depositDisabled, showsRlusdBlocker } from '../sonaeFund.ts';
import SonaeCollectResult from './SonaeCollectResult.tsx';
import SonaeDepositForm from './SonaeDepositForm.tsx';
import SonaeDrillButton from './SonaeDrillButton.tsx';
import SonaeEscrowList from './SonaeEscrowList.tsx';
import SonaeHeldHeading from './SonaeHeldHeading.tsx';
import SonaeHowItWorks from './SonaeHowItWorks.tsx';
import useSonaeHeld from './useSonaeHeld.ts';

// The page narrows with `isSonae`, so the panel never fabricates an empty condition. The fulfillment stays null until
// the database records the release: only collecting needs it. Whether the box is released is the ledger's answer;
// `releasedAt` only stops new pledges and the drill while the ledger has not confirmed it (src/campaign/release.ts).
type SonaeCampaign = Pick<
  Campaign,
  'account' | 'fulfillment' | 'id' | 'prefecture' | 'releasedAt'
> & {
  condition: string;
};

type Collected = {
  escrows: Array<Escrow & { drops: bigint; micro: bigint }>;
  results: Array<InnerResult>;
};

const ReleaseView = view<Campaign>()({
  fulfillment: true,
  id: true,
  releasedAt: true,
  triggerNote: true,
});

export default function SonaePanel({
  campaign,
  isOwner,
  onChange,
  released,
}: {
  campaign: SonaeCampaign;
  isOwner: boolean;
  onChange: () => void;
  released: Release;
}) {
  const { locale } = useLocaleContext();
  const fate = useFateClient();
  const client = useClient();
  const preset = useNetwork();
  const wallet = useWallet();
  const { send, sendBatch } = useSend();
  const { error, pending, run } = useTask();
  const [amount, setAmount] = useState('');
  const [collected, setCollected] = useState<Collected | null>(null);
  const [currency, setCurrency] = useState<'RLUSD' | 'XRP'>('XRP');
  const issuer = rlusdIssuer(preset.key);
  const rlusd = currency === 'RLUSD';
  const micro = rlusd ? parseRlusd(amount) : null;
  const drops = rlusd ? null : parseXrp(amount);
  const condition = campaign.condition;

  const {
    escrows,
    held,
    micro: totalMicro,
    xrp: total,
  } = useSonaeHeld(campaign.account, condition);

  const isRecipient = wallet?.address === campaign.account;
  const donor = wallet && !isRecipient ? wallet.address : null;

  // The ledger is read once per box and donor; the amount typed only changes the answer, not the read. With 1 unit
  // until an amount is typed, so an issuer that blocks escrow shows up before any typing.
  const facts = useLedger(
    donor && issuer
      ? () => readEscrowFacts(client, { box: campaign.account, donor, network: preset.key })
      : null,
    `${donor}:${campaign.account}:${preset.key}`,
  );

  const rlusdBlocked =
    facts.status === 'ready'
      ? escrowBlocker(facts.data, micro !== null && micro > 0n ? micro : 1n)
      : null;

  // No RLUSD deposit can be sent before the read is back: the ledger would refuse it, and a dry run costs a prompt.
  const factsLoading = donor !== null && issuer !== null && facts.status !== 'ready';

  // The form shows only with a wallet; the guard restates that for the handler outside the JSX.
  const deposit = () =>
    run(async () => {
      const payment = rlusd
        ? micro && issuer
          ? { amount: rlusdAmount(formatMicro(micro), issuer) }
          : null
        : drops
          ? { drops }
          : null;

      if (!wallet || !payment) {
        return;
      }

      await send(
        escrowCreateTx({
          account: wallet.address,
          condition,
          destination: campaign.account,
          ...payment,
          memos: [
            memo('sonae', {
              box: campaign.id,
              prefecture: campaign.prefecture ?? '',
              trigger: 'jma-intensity-6-lower',
            }),
          ],
          now: new Date(),
        }),
      );
      setAmount('');
      escrows.reload();
    });

  const drill = () =>
    run(async () => {
      const result = await unsaved(fate.mutations.campaign.drill)({
        input: { id: campaign.id, ...(await signProof(proofName('drill', campaign.id))) },
        view: ReleaseView,
      });

      if (result.error) {
        throw new Error(result.error.message);
      }

      onChange();
    });

  // One passkey ceremony per 8 escrows. INDEPENDENT: an escrow someone already cancelled does not block the rest.
  // Results are kept per batch, so a later batch that throws still leaves the earlier outcomes on screen.
  const finishAll = () =>
    run(async () => {
      const fulfillment = campaign.fulfillment;

      if (!wallet || !fulfillment) {
        return;
      }

      setCollected({ escrows: [], results: [] });

      // `.finally`, not try/finally: the React Compiler cannot compile a component that holds a `finally`.
      const finishBatches = async () => {
        for (const batch of inChunks(held, BATCH_MAX)) {
          // react-doctor-disable-next-line react-doctor/async-await-in-loop
          const results = await sendBatch(
            batch.map((escrow) => escrowFinishTx(wallet.address, escrow, fulfillment)),
            'INDEPENDENT',
          );

          setCollected((previous) => ({
            escrows: [
              ...(previous?.escrows ?? []),
              ...batch.map((escrow) => ({
                ...escrow,
                drops: escrowDrops(escrow.Amount),
                micro: issuer ? escrowMicro(escrow.Amount, issuer) : 0n,
              })),
            ],
            results: [...(previous?.results ?? []), ...results],
          }));
        }
      };

      await finishBatches().finally(() => {
        escrows.reload();
        onChange();
      });
    });

  const summary = collected ? summarizeBatch(collected.escrows, collected.results) : null;

  const blocker =
    rlusdBlocked !== null && showsRlusdBlocker({ donor, issuer, rlusd, rlusdBlocked })
      ? rlusdBlocked
      : null;

  const stage = pledgeStage({ released, releasedInDb: Boolean(campaign.releasedAt) });

  return (
    <div className="flex flex-col gap-4">
      {released ? (
        <div className="alert alert-soft alert-success" role="status">
          {released.note ? (
            <fbt desc="Disaster fund: released">
              Released: <fbt:param name="note">{released.note}</fbt:param>
            </fbt>
          ) : (
            <fbt desc="Campaign: released badge">Released</fbt>
          )}
        </div>
      ) : stage === 'confirming' ? (
        <div className="alert alert-soft" role="status">
          <span>
            <fbt desc="Campaign card: the database says this pledge box was released, but the ledger could not be read to confirm it">
              Release not confirmed on the ledger
            </fbt>
          </span>
          <button className="btn btn-outline btn-sm" onClick={onChange} type="button">
            <fbt desc="Ledger: retry button">Try again</fbt>
          </button>
        </div>
      ) : wallet ? (
        <SonaeDepositForm
          amount={amount}
          blocker={blocker}
          currency={currency}
          onAmount={setAmount}
          onCurrency={setCurrency}
          onSubmit={deposit}
          rlusdDisabled={rlusdBlocked === 'no-issuer' || rlusdBlocked === 'locking-off'}
          showCurrency={issuer !== null && donor !== null}
          submitDisabled={depositDisabled({
            drops,
            factsLoading,
            micro,
            pending,
            rlusd,
            rlusdBlocked,
          })}
        />
      ) : (
        <Link className={buttonClasses({ className: 'w-full sm:w-fit' })} href="/wallet">
          <fbt desc="Donate: create wallet link">Create a wallet</fbt>
        </Link>
      )}
      <SonaeHowItWorks campaign={campaign} condition={condition} testnet={!isMainnet(preset)} />

      <div className="flex flex-col gap-2">
        {escrows.status === 'loading' ? (
          <LedgerLoading rows={1} />
        ) : (
          <SonaeHeldHeading count={held.length} totalMicro={totalMicro} totalXrp={total} />
        )}
        {escrows.status === 'error' ? <ErrorText error={escrows.error} /> : null}
        {released && escrows.status === 'ready' && held.length === 0 ? (
          <p className="text-sm text-base-content/70">
            <fbt desc="Disaster fund: nothing is held any more because it was released">
              Every deposit has been released to the organizer.
            </fbt>
          </p>
        ) : null}
        <SonaeEscrowList held={held} locale={locale} walletAddress={wallet?.address} />
      </div>

      {released && campaign.fulfillment && isRecipient && held.length > 0 ? (
        <Button disabled={pending} onClick={finishAll}>
          <fbt desc="Disaster fund: collect button">Collect the released donations</fbt>
        </Button>
      ) : null}

      {summary && summary.rows.length > 0 ? <SonaeCollectResult summary={summary} /> : null}

      {isOwner && stage === 'open' && !isMainnet(preset) ? (
        <SonaeDrillButton onDrill={drill} pending={pending} />
      ) : null}
      <ErrorText error={error} />
    </div>
  );
}
