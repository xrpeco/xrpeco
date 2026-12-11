import { fbs } from 'fbtee';
import { useState } from 'react';
import {
  type BonusRecipient,
  bonusCheckTx,
  bonusRecipients,
  checkCancelTx,
  checkCashTx,
  readBonusChecks,
  readExpiredBonusChecks,
  BONUS_MIN_PLEDGE_DROPS,
  readPledges,
} from '../../campaign/bonus.ts';
import useTask from '../../lib/useTask.ts';
import { batchFailure } from '../../ui/batchFailure.ts';
import { Button } from '../../ui/Button.tsx';
import ErrorText from '../../ui/ErrorText.tsx';
import Input from '../../ui/Input.tsx';
import { OWNER_RESERVE_DROPS } from '../../xrpl/account.ts';
import { mayHaveLanded, sendInBatches } from '../../xrpl/batch.ts';
import { formatXrp, parseXrp, useClient } from '../../xrpl/network.ts';
import { useSend } from '../../xrpl/send.ts';
import useLedger from '../../xrpl/useLedger.ts';
import { useWallet } from '../../xrpl/walletStore.ts';
import { bonusRule, parseBonusForm } from './bonusForm.ts';

/** A donor's bonus checks for this box, each cashed with their own passkey. */
function BonusCheques({ boxAccount }: { boxAccount: string }) {
  const wallet = useWallet();
  const client = useClient();
  const { send } = useSend();
  const { error, pending, run } = useTask();

  const checks = useLedger(
    wallet ? () => readBonusChecks(client, wallet.address) : null,
    wallet?.address ?? '',
  );

  if (!wallet || checks.status !== 'ready') {
    return null;
  }

  const mine = checks.data.filter(({ bonus }) => bonus.box === boxAccount);

  if (mine.length === 0) {
    return null;
  }

  return (
    <div className="flex flex-col gap-2 text-sm">
      {mine.map((check) => (
        <div className="flex flex-wrap items-center gap-3" key={check.id}>
          <span>
            <fbt desc="Bonus: a bonus check waiting for the donor; params are the amount in XRP and the rank">
              Early-pledge bonus <fbt:param name="xrp">{formatXrp(check.drops)}</fbt:param> XRP (No.{' '}
              <fbt:param name="rank">{check.bonus.rank}</fbt:param>)
            </fbt>
          </span>
          <Button
            disabled={pending}
            onClick={() =>
              run(async () => {
                await send(
                  checkCashTx({
                    account: wallet.address,
                    checkId: check.id,
                    drops: check.drops,
                  }),
                );
                checks.reload();
              })
            }
            size="sm"
          >
            <fbt desc="Bonus: cash the check button">Receive the bonus</fbt>
          </Button>
        </div>
      ))}
      <ErrorText error={error} />
    </div>
  );
}

const BonusInputs = ({
  bonus,
  days,
  onChange,
  topN,
}: {
  bonus: string;
  days: string;
  onChange: (field: 'bonus' | 'days' | 'topN', value: string) => void;
  topN: string;
}) => (
  <div className="grid gap-2 sm:grid-cols-3">
    <Input
      aria-label={fbs('Earliest donors', 'Bonus: how many early donors earn it')}
      inputMode="numeric"
      onChange={(event) => onChange('topN', event.target.value)}
      placeholder={fbs('Earliest donors', 'Bonus: how many early donors earn it')}
      value={topN}
    />
    <Input
      aria-label={fbs('Bonus each (XRP)', 'Bonus: the bonus per donor in XRP')}
      inputMode="decimal"
      onChange={(event) => onChange('bonus', event.target.value)}
      placeholder={fbs('Bonus each (XRP)', 'Bonus: the bonus per donor in XRP')}
      value={bonus}
    />
    <Input
      aria-label={fbs('Days to receive', 'Bonus: days the donor has to cash the Check')}
      inputMode="numeric"
      onChange={(event) => onChange('days', event.target.value)}
      placeholder={fbs('Days to receive', 'Bonus: days the donor has to cash the Check')}
      value={days}
    />
  </div>
);

const RecipientList = ({ recipients }: { recipients: Array<BonusRecipient> }) =>
  recipients.length === 0 ? (
    <p>
      <fbt desc="Bonus: nobody pledged before the deadline">
        No pledges made before the deadline are still held.
      </fbt>
    </p>
  ) : (
    <ol className="list rounded-box border border-base-300 bg-base-200/40 font-mono text-xs">
      {recipients.map((recipient, index) => (
        <li className="list-row items-center gap-3 px-3 py-2" key={recipient.hash}>
          <span className="text-base-content/70 tabular-nums">{index + 1}.</span>
          <span className="min-w-0 break-all">{recipient.donor}</span>
        </li>
      ))}
    </ol>
  );

const ExpiredChecks = ({
  count,
  onCancel,
  pending,
}: {
  count: number;
  onCancel: () => void;
  pending: boolean;
}) => (
  <div className="flex flex-col gap-2 border-t border-base-300 pt-3">
    <p>
      <fbt desc="Bonus: sponsor's uncashed expired checks; the param is how many">
        <fbt:param name="count">{count}</fbt:param> Checks were not cashed in time.
      </fbt>
    </p>
    <p className="text-xs text-base-content/70">
      <fbt desc="Bonus: cancelling expired checks returns the reserve; the param is the total in XRP">
        Each Check holds a reserve on your account until it is cancelled. Cancelling these returns{' '}
        <fbt:param name="reserve">{formatXrp(OWNER_RESERVE_DROPS * BigInt(count))}</fbt:param> XRP
        to you.
      </fbt>
    </p>
    <div>
      <Button disabled={pending} onClick={onCancel} size="sm" variant="soft">
        <fbt desc="Bonus: cancel the expired checks">Cancel them and get the reserve back</fbt>
      </Button>
    </div>
  </div>
);

/**
 * The sponsor's side. After the box's deadline the pledges still held are the confirmed ones: the first `topN`
 * donors by pledge time earn a Check from the sponsor's own account. The rule is the box's public one, and every
 * Check's memo names the pledge and the rank, so anyone can audit it.
 */
function SponsorBonus({
  boxAccount,
  condition,
  deadlineMs,
}: {
  boxAccount: string;
  condition: string | null;
  deadlineMs: number;
}) {
  const wallet = useWallet();
  const client = useClient();
  const { sendBatch } = useSend();
  const { error, pending, run } = useTask();
  const [topN, setTopN] = useState('10');
  const [bonus, setBonus] = useState('');
  const [days, setDays] = useState('30');
  const [recipients, setRecipients] = useState<Array<BonusRecipient> | null>(null);

  // Past their expiry nobody can cash these; each still holds a reserve on the sponsor's account.
  const expired = useLedger(
    wallet
      ? () =>
          readExpiredBonusChecks(client, wallet.address, boxAccount, Math.floor(Date.now() / 1000))
      : null,
    `${wallet?.address ?? ''}:${boxAccount}`,
  );

  const bonusDrops = parseXrp(bonus);
  const { cashDays, ready, top } = parseBonusForm({
    bonusDrops,
    days,
    hasWallet: wallet !== null,
    topN,
  });

  const rule = (nowUnix: number) =>
    bonusRule({ bonusDrops, cashDays, deadlineMs, nowUnix, topN: top });

  const setters = { bonus: setBonus, days: setDays, topN: setTopN };
  const onChange = (field: 'bonus' | 'days' | 'topN', value: string) => {
    setters[field](value);
    setRecipients(null);
  };

  const preview = () =>
    run(async () => {
      const pledges = await readPledges(client, boxAccount, condition);

      setRecipients(
        bonusRecipients(pledges, { deadlineUnix: Math.floor(deadlineMs / 1000), topN: top }),
      );
    });

  const sendChecks = () =>
    run(async () => {
      if (!wallet || !recipients) {
        return;
      }

      const settings = rule(Math.floor(Date.now() / 1000));

      const txs = recipients.map((recipient) =>
        bonusCheckTx({ box: boxAccount, recipient, rule: settings, sponsor: wallet.address }),
      );

      // Independent: a donor whose Check cannot be created never holds back the others. Whoever got a Check leaves
      // the list, so a second press can never pay the same donor twice.
      const { error: thrown, results } = await sendInBatches(sendBatch, txs);
      const left = recipients.filter((_, index) => !mayHaveLanded(results, index));

      setRecipients(left.length === 0 ? null : left);

      if (thrown || left.length > 0) {
        throw thrown ?? batchFailure(results, txs.length);
      }
    });

  const cancelExpired = () =>
    run(async () => {
      if (!wallet || expired.status !== 'ready') {
        return;
      }

      const txs = expired.data.map((check) =>
        checkCancelTx({ account: wallet.address, checkId: check.id }),
      );

      // Independent: a Check someone cashed meanwhile never holds back the rest.
      const { error: thrown, results } = await sendInBatches(sendBatch, txs);

      expired.reload();

      if (thrown) {
        throw thrown;
      }

      const failure = batchFailure(results, txs.length);

      if (failure) {
        throw failure;
      }
    });

  return (
    <div className="flex flex-col gap-3 text-sm">
      <p className="text-xs text-base-content/70">
        <fbt desc="Bonus: sponsor explanation">
          Thank the donors who pledged earliest. Each one gets a Check from your account that they
          cash themselves; nothing is sent automatically, and the ledger refuses a Check you cannot
          cover. Only XRP pledges of{' '}
          <fbt:param name="min">{formatXrp(BONUS_MIN_PLEDGE_DROPS)}</fbt:param> XRP or more count.
        </fbt>
      </p>
      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();

          if (!pending && ready) {
            preview();
          }
        }}
      >
        <BonusInputs bonus={bonus} days={days} onChange={onChange} topN={topN} />
        <div className="flex flex-wrap items-center gap-2">
          <Button disabled={pending || !ready} size="sm" type="submit" variant="soft">
            <fbt desc="Bonus: list who earns it">Show who earns it</fbt>
          </Button>
          {recipients && recipients.length > 0 ? (
            <Button disabled={pending || !ready} onClick={sendChecks} size="sm" type="button">
              <fbt desc="Bonus: send the checks; the param is how many">
                Send <fbt:param name="count">{recipients.length}</fbt:param> Checks
              </fbt>
            </Button>
          ) : null}
        </div>
      </form>
      {recipients ? <RecipientList recipients={recipients} /> : null}
      {expired.status === 'ready' && expired.data.length > 0 ? (
        <ExpiredChecks count={expired.data.length} onCancel={cancelExpired} pending={pending} />
      ) : null}
      <ErrorText error={error} />
    </div>
  );
}

/**
 * 早い寄付への返金ボーナス on a disaster fund whose deadline has passed: the donor's checks, and the sponsor's form.
 * Only the fund's own escrows of at least BONUS_MIN_PLEDGE_DROPS count (`readPledges`); a box with no condition has none.
 */
export default function BonusPanel({
  boxAccount,
  condition,
  deadlineMs,
}: {
  boxAccount: string;
  condition: string | null;
  deadlineMs: number | null;
}) {
  // Read once when the panel mounts: whether the deadline has passed does not change while the page is open.
  const [now] = useState(() => Date.now());

  if (deadlineMs === null || deadlineMs > now) {
    return null;
  }

  return (
    <div className="flex flex-col gap-4">
      <h3 className="font-medium">
        <fbt desc="Bonus: heading, shown once the deadline has passed">Early-pledge bonus</fbt>
      </h3>
      <BonusCheques boxAccount={boxAccount} />
      <SponsorBonus boxAccount={boxAccount} condition={condition} deadlineMs={deadlineMs} />
    </div>
  );
}
