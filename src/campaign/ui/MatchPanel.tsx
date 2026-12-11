import { fbs } from 'fbtee';
import { useState } from 'react';
import { fetch as fetchRoute } from 'void/client';
import type { Campaign } from '../../fate/server.ts';
import { ledgerResultText } from '../../lib/formatError.ts';
import useTask from '../../lib/useTask.ts';
import { batchSizes, cancelAfterMs, MAX_UNITS } from '../../match/lockPlan.ts';
import {
  countMatchReleases,
  matchEscrowTx,
  matchFinishTx,
  nextRelease,
  tooLateToFinish,
} from '../../match/match.ts';
import { Button } from '../../ui/Button.tsx';
import Card from '../../ui/Card.tsx';
import ErrorText from '../../ui/ErrorText.tsx';
import { BATCH_MAX } from '../../xrpl/batch.ts';
import { escrowDrops, readEscrows } from '../../xrpl/escrow.ts';
import { type Flow, MAX_PAGES, readAccountTx } from '../../xrpl/ledger.ts';
import { formatXrp, parseXrp, useClient } from '../../xrpl/network.ts';
import { useSend } from '../../xrpl/send.ts';
import useLedger from '../../xrpl/useLedger.ts';
import { useWallet } from '../../xrpl/walletStore.ts';
import MatchLockForm from './MatchLockForm.tsx';
import { explained } from './matchRequest.ts';

// The most recent gifts of the visitor that are checked against the server's used list.
const MINE_MAX = 50;

/**
 * Matching gifts on a donation box: a sponsor locks units in escrows only this box can receive, and each gift of at
 * least one unit releases one of them. The fulfillment comes from /api/match after it sees the gift on the ledger.
 */
export default function MatchPanel({
  campaign,
  deadlineMs,
  gifts,
}: {
  campaign: Pick<Campaign, 'account' | 'condition' | 'id'>;
  deadlineMs: number | null;
  gifts: ReadonlyArray<Flow>;
}) {
  const client = useClient();
  const wallet = useWallet();
  const { send, sendBatch } = useSend();
  const { error, pending, run } = useTask();
  const [unit, setUnit] = useState('10');
  const [units, setUnits] = useState('8');
  const [days, setDays] = useState('30');
  const [nowUnix, setNowUnix] = useState(() => Math.floor(Date.now() / 1000));
  const unitDrops = parseXrp(unit);
  const unitCount = Number(units);

  // A sponsor's unit: someone else's conditional XRP escrow to this box. A disaster fund's own escrows share the box's
  // published condition, so they are left out.
  const escrows = useLedger(
    () =>
      readEscrows(
        client,
        campaign.account,
        (escrow) =>
          escrow.Account !== campaign.account &&
          escrow.Condition !== undefined &&
          escrow.Condition !== campaign.condition &&
          escrowDrops(escrow.Amount) > 0n,
      ),
    `${campaign.account}:match`,
  );

  // Released units are counted from the box's own history: a fulfillment handed out may never have been used.
  // `more` marks a history longer than readAccountTx reads, so the count is a lower bound.
  const history = useLedger(async () => {
    let more = false;
    const entries = await readAccountTx(client, campaign.account, MAX_PAGES, (_entries, next) => {
      more = next;
    });

    return { entries, more };
  }, `${campaign.account}:match-history`);
  const released =
    history.status === 'ready' ? countMatchReleases(history.data.entries, campaign.account) : 0;

  // The visitor's own gifts to this box, newest first; the server says which of them an earlier release already used.
  const mine = wallet
    ? gifts
        .filter((item) => item.direction === 'in' && item.counterparty === wallet.address)
        .toSorted((a, b) => (b.closedAt ?? 0) - (a.closedAt ?? 0))
        .slice(0, MINE_MAX)
    : [];

  const mineKey = mine.map((item) => item.hash).join(',');

  const match = useLedger(
    () =>
      fetchRoute('/api/match', { query: { campaign: campaign.id, gifts: mineKey } }).then(
        (result) => {
          setNowUnix(Math.floor(Date.now() / 1000));

          return result;
        },
      ),
    `${campaign.id}:${mineKey}`,
  );
  const status = match.status === 'ready' ? match.data : null;

  // A unit the ledger is about to stop letting anyone open is not offered (the server would refuse it too).
  const open = (escrows.status === 'ready' ? escrows.data : [])
    .filter((escrow) => !tooLateToFinish(escrow.CancelAfter, nowUnix))
    .toSorted((a, b) => a.sequence - b.sequence);

  const lockedDrops = open.reduce((sum, escrow) => sum + escrowDrops(escrow.Amount), 0n);
  const refresh = () => {
    escrows.reload();
    history.reload();
    match.reload();
  };

  // A unit already asked for with the visitor's gifts is finished with those same gifts; otherwise the first free unit
  // their unused gifts can open: one big gift, or several small ones together.
  const next = nextRelease(
    open,
    (escrow) => escrowDrops(escrow.Amount),
    mine,
    status?.used ?? [],
    status?.taken ?? [],
  );

  const lock = () =>
    run(async () => {
      if (
        !wallet ||
        !unitDrops ||
        !Number.isInteger(unitCount) ||
        unitCount < 1 ||
        unitCount > MAX_UNITS
      ) {
        return;
      }

      const now = new Date();
      const cancelAfter = new Date(cancelAfterMs(deadlineMs, Number(days), now.getTime()));

      // One passkey confirmation per Batch of 8, so the batches go one after another; ALL_OR_NOTHING, so a sponsor
      // short of reserve locks none of them. `.finally`, not try/finally: the React Compiler cannot compile that.
      const lockAll = async () => {
        for (const size of batchSizes(unitCount, BATCH_MAX)) {
          // react-doctor-disable-next-line react-doctor/async-await-in-loop
          const { slots } = await explained(() =>
            fetchRoute('/api/match', {
              query: { campaign: campaign.id, count: String(size), sponsor: wallet.address },
            }),
          );

          const results = await sendBatch(
            slots.map(({ condition, slot }) =>
              matchEscrowTx({
                box: campaign.account,
                campaign: campaign.id,
                cancelAfter,
                condition,
                now,
                slot,
                sponsor: wallet.address,
                unitDrops,
              }),
            ),
            'ALL_OR_NOTHING',
          );

          const failed = results.find((result) => result.result !== 'tesSUCCESS');

          if (failed) {
            throw new Error(
              failed.result
                ? ledgerResultText(failed.result, 'inner')
                : fbs(
                    'None of the units in this group were locked, so no XRP left your wallet except the network fee. Units locked before stay locked. Check that you have enough XRP for the amount and the reserve, then try again.',
                    'Matching: an all-or-nothing Batch of unit escrows applied none of them',
                  ),
            );
          }
        }
      };

      await lockAll().finally(refresh);
    });

  const release = () =>
    run(async () => {
      if (!wallet || !next) {
        return;
      }

      const hashes = next.picked.map((item) => item.hash.toUpperCase());

      const { fulfillment } = await explained(() =>
        fetchRoute('/api/match', {
          body: {
            campaign: campaign.id,
            gifts: hashes,
            owner: next.escrow.Account,
            sequence: next.escrow.sequence,
          },
          method: 'POST',
        }),
      );

      await send(matchFinishTx(wallet.address, next.escrow, fulfillment, hashes)).finally(refresh);
    });

  if (!status?.configured && open.length === 0) {
    return null;
  }

  return (
    <Card title={<fbt desc="Matching: card heading">Matching gifts</fbt>}>
      <p className="text-sm">
        {open.length > 0 ? (
          <fbt desc="Matching: how much a sponsor has locked for this box">
            A sponsor has locked <fbt:param name="xrp">{formatXrp(lockedDrops)}</fbt:param> XRP in{' '}
            <fbt:param name="units">{open.length}</fbt:param> escrows that only this box can
            receive. Each gift of at least one unit releases one of them.
          </fbt>
        ) : (
          <fbt desc="Matching: no sponsor yet">No sponsor has locked a match for this box yet.</fbt>
        )}{' '}
        {history.status === 'ready' && history.data.more ? (
          <fbt desc="Matching: units released so far, counted from the newest part of a box history too long to read whole">
            Released so far: at least <fbt:param name="released">{released}</fbt:param>
          </fbt>
        ) : (
          <fbt desc="Matching: how many units were released so far">
            Released so far: <fbt:param name="released">{released}</fbt:param>
          </fbt>
        )}
      </p>
      <p className="text-xs text-base-content/70">
        <fbt desc="Matching: trust note">
          xrpeco holds no money and no account keys, only the secret that opens one unit after it
          sees a gift on the ledger. A unit can only ever go to this box, and the ones never
          released go back to the sponsor after the deadline.
        </fbt>
      </p>

      {wallet && wallet.address !== campaign.account && open.length > 0 ? (
        next ? (
          <Button
            className="h-auto min-h-10 w-full py-2 text-balance"
            disabled={pending}
            onClick={release}
          >
            <fbt desc="Matching: release the sponsor unit for the visitor's own latest gift">
              Release the match for my gift of{' '}
              <fbt:param name="xrp">
                {formatXrp(next.picked.reduce((sum, item) => sum + item.drops, 0n))}
              </fbt:param>{' '}
              XRP
            </fbt>
          </Button>
        ) : (
          <p className="text-sm text-base-content/70">
            <fbt desc="Matching: hint when the visitor has no gift large enough yet">
              Give at least one unit to this box, then release the sponsor&apos;s match here.
            </fbt>
          </p>
        )
      ) : null}

      {wallet && wallet.address !== campaign.account && status?.configured ? (
        <MatchLockForm
          days={days}
          deadlineMs={deadlineMs}
          onDaysChange={setDays}
          onSubmit={lock}
          onUnitChange={setUnit}
          onUnitsChange={setUnits}
          submitDisabled={pending || !unitDrops}
          unit={unit}
          units={units}
        />
      ) : null}

      <ErrorText error={error} />
    </Card>
  );
}
