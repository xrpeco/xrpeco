import { fbs } from 'fbtee';
import * as v from 'valibot';
import { signProof } from '../../campaign/proof.ts';
import { proofName } from '../../campaign/proofName.ts';
import { parseSenbazuruLink, senbazuruAcceptTx } from '../../campaign/senbazuru.ts';
import { errorBody } from '../../lib/formatError.ts';
import useTask from '../../lib/useTask.ts';
import { Button } from '../../ui/Button.tsx';
import ErrorText from '../../ui/ErrorText.tsx';
import { OWNER_RESERVE_DROPS } from '../../xrpl/account.ts';
import { formatXrp } from '../../xrpl/network.ts';
import { useSend } from '../../xrpl/send.ts';
import useLedger from '../../xrpl/useLedger.ts';
import { useWallet } from '../../xrpl/walletStore.ts';
import { type CraneStage, craneReport, craneStage, receiveCrane } from './senbazuruCrane.ts';

const status = v.object({
  credential: v.nullable(v.object({ accepted: v.boolean(), link: v.nullable(v.string()) })),
  report: v.nullable(v.object({ donors: v.number(), tx: v.string() })),
  verifier: v.nullable(v.string()),
});

const craneRefusal = (code: string | undefined) => {
  switch (code) {
    case 'testnet_only':
      return fbs(
        'Thank-you cranes are issued on testnet only, so nothing was sent.',
        'Crane: error when the server is not on testnet',
      );
    case 'unknown_campaign':
      return fbs('This donation box was not found.', 'Crane: error when the box id is unknown');
    case 'verifier_not_set_up':
      return fbs(
        'The crane issuer is not set up on this server yet. Try again later.',
        'Crane: error when the server has no verifier account',
      );
    case 'no_verified_report':
      return fbs(
        'This box has no verified spending report yet, so it cannot receive a crane.',
        'Crane: error when the box has no verified spending report',
      );
    case 'crane_busy':
      return fbs(
        'This crane is being issued right now. Try again in a minute.',
        'Crane: error when a second request arrives while one is running',
      );
    case 'not_box_owner':
      return fbs(
        'Only this donation box’s own wallet can request its thank-you crane.',
        'Crane: error when the request is not signed by the box account',
      );
    default:
      return fbs('The crane could not be issued. Try again later.', 'Crane: generic issue error');
  }
};

const CraneAction = ({
  onAccept,
  onReceive,
  pending,
  stage,
}: {
  onAccept: () => void;
  onReceive: () => void;
  pending: boolean;
  stage: CraneStage;
}) => {
  switch (stage) {
    case 'held':
      return (
        <p className="text-success">
          <fbt desc="Senbazuru box: shown when the box holds its crane">
            This box holds its thank-you crane: the ledger confirmed the payout its report cites.
          </fbt>
        </p>
      );
    case 'accept':
      return (
        <>
          <p className="text-xs text-base-content/70">
            <fbt desc="Senbazuru box: what accepting costs the box; the param is the reserve in XRP">
              Accepting makes the ledger hold a reserve of{' '}
              <fbt:param name="reserve">{formatXrp(OWNER_RESERVE_DROPS)}</fbt:param> XRP on this
              account. Delete the credential and it comes back.
            </fbt>
          </p>
          <Button disabled={pending} onClick={onAccept} size="sm">
            <fbt desc="Senbazuru gift: accept button">Accept the crane</fbt>
          </Button>
        </>
      );
    case 'awaiting':
      return (
        <p className="text-xs text-base-content/70">
          <fbt desc="Senbazuru box: issued, waiting for the box to accept it">
            The thank-you crane is issued. The box accepts it with its passkey.
          </fbt>
        </p>
      );
    case 'receive':
      return (
        <>
          <p className="text-xs text-base-content/70">
            <fbt desc="Senbazuru box: what receiving costs the box; the param is the reserve in XRP">
              The ledger confirms the payout this report cites. Receiving the crane makes the ledger
              hold a reserve of{' '}
              <fbt:param name="reserve">{formatXrp(OWNER_RESERVE_DROPS)}</fbt:param> XRP on this
              account. Delete the credential and it comes back.
            </fbt>
          </p>
          <Button disabled={pending} onClick={onReceive} size="sm">
            <fbt desc="Senbazuru box: request and accept the thank-you crane">
              Receive the thank-you crane
            </fbt>
          </Button>
        </>
      );
    case 'eligible':
      return (
        <p className="text-xs text-base-content/70">
          <fbt desc="Senbazuru box: the ledger confirms the report, the box can receive its crane">
            The ledger confirms the payout this report cites. This box can receive its thank-you
            crane with its passkey.
          </fbt>
        </p>
      );
    case 'none':
      return (
        <p className="text-xs text-base-content/70">
          <fbt desc="Senbazuru box: no cited payout is confirmed on the ledger yet">
            No payout cited in the reports is confirmed on the ledger yet, so the thank-you crane
            cannot be issued.
          </fbt>
        </p>
      );
  }
};

/**
 * The box's thank-you crane (千羽鶴). xrpeco's verifier reads the ledger again; once the box's spending report rests on a
 * payout the ledger shows leaving the box, the verifier issues the credential to the box's account, and the box accepts
 * it with its own passkey. The donors' side is the stamp book: their stamp for this box is marked as reported.
 */
export default function SenbazuruBox({
  boxAccount,
  campaignId,
}: {
  boxAccount: string;
  campaignId: string;
}) {
  const wallet = useWallet();
  const { send } = useSend();
  const { error, pending, run } = useTask();

  const read = useLedger(async () => {
    const res = await fetch(`/api/senbazuru?campaign=${encodeURIComponent(campaignId)}`);

    if (!res.ok) {
      throw new Error(`/api/senbazuru answered ${res.status}`);
    }

    return v.parse(status, await res.json());
  }, campaignId);

  if (read.status !== 'ready' || read.data.verifier === null) {
    return null;
  }

  const { credential, report, verifier } = read.data;
  const { donors, reportTx } = craneReport(
    credential?.link ? parseSenbazuruLink(credential.link) : null,
    report,
  );
  const stage = craneStage({ credential, isBox: wallet?.address === boxAccount, report });

  const receive = () =>
    run(() =>
      receiveCrane({
        accept: async () => {
          await send(senbazuruAcceptTx({ subject: boxAccount, verifier }));
        },
        issue: async () => {
          const proof = await signProof(proofName('senbazuru', campaignId));
          const res = await fetch('/api/senbazuru', {
            body: JSON.stringify({ campaign: campaignId, ...proof }),
            headers: { 'content-type': 'application/json' },
            method: 'POST',
          });

          if (!res.ok) {
            const reason = v.safeParse(errorBody, await res.json().catch(() => null));

            throw new Error(craneRefusal(reason.success ? reason.output.error : undefined));
          }
        },
        reload: read.reload,
      }),
    );

  const accept = () =>
    run(async () => {
      await send(senbazuruAcceptTx({ subject: boxAccount, verifier }));
      read.reload();
    });
  return (
    <div className="flex flex-col gap-2 text-sm">
      {donors !== null ? (
        <p>
          <fbt desc="Senbazuru box: how many donors gave to this box (one crane each)">
            <fbt:plural count={donors} many="donors" showCount="yes">
              donor
            </fbt:plural>{' '}
            gave to this box.
          </fbt>
        </p>
      ) : null}
      {reportTx ? (
        <a className="link self-start" href={`/tx/${reportTx}`}>
          <fbt desc="Senbazuru box: link to the payout the verified report rests on">
            Payout the report rests on
          </fbt>
        </a>
      ) : null}
      <CraneAction onAccept={accept} onReceive={receive} pending={pending} stage={stage} />
      <ErrorText error={error} />
    </div>
  );
}
