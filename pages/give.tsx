import { Link } from '@void/react';
import { fbs } from 'fbtee';
import { useRef, useState } from 'react';
import {
  basketDrops,
  basketReady,
  basketSum,
  batchFeeDrops,
  exceedsBalance,
  initialSelection,
  sharedAmount,
  splitEvenly,
} from '../src/give/basket.ts';
import DirectGive from '../src/give/ui/DirectGive.tsx';
import MonthlyReminder from '../src/give/ui/MonthlyReminder.tsx';
import { ledgerResultText } from '../src/lib/formatError.ts';
import useTask from '../src/lib/useTask.ts';
import { faucetActivation } from '../src/ui/balanceView.ts';
import { Button } from '../src/ui/Button.tsx';
import Card from '../src/ui/Card.tsx';
import ErrorText from '../src/ui/ErrorText.tsx';
import Faucet from '../src/ui/Faucet.tsx';
import Input, { CheckBox } from '../src/ui/Input.tsx';
import IrreversibleNote from '../src/ui/IrreversibleNote.tsx';
import { PrefectureName } from '../src/ui/PrefectureSelect.tsx';
import Section from '../src/ui/Section.tsx';
import WalletRequired from '../src/ui/WalletRequired.tsx';
import XrpInput from '../src/ui/XrpInput.tsx';
import { readAccount, spendable } from '../src/xrpl/account.ts';
import { BATCH_MAX, type InnerResult, UNKNOWN_RESULT } from '../src/xrpl/batch.ts';
import { giftPayment } from '../src/xrpl/gift.ts';
import { MESSAGE_MAX } from '../src/xrpl/ledger.ts';
import { explorerTx, formatXrp, parseXrp, useClient, useNetwork } from '../src/xrpl/network.ts';
import { useSend } from '../src/xrpl/send.ts';
import useLedger from '../src/xrpl/useLedger.ts';
import { useWallet } from '../src/xrpl/walletStore.ts';
import type { Props } from './give.server.ts';

type Sent = { campaignId: string; drops: bigint } & InnerResult;
type Campaign = Props['campaigns'][number];

function GiveResult({
  preset,
  sent,
  titleOf,
}: {
  preset: ReturnType<typeof useNetwork>;
  sent: Array<Sent>;
  titleOf: Map<string, string>;
}) {
  return (
    <Card title={<fbt desc="Give page: results heading">Result</fbt>}>
      {sent.some(({ result }) => result === null) ? (
        <p className="alert alert-soft alert-error" role="alert">
          <fbt desc="Give page: the all-or-nothing basket failed, so no box received anything; what was charged and what to do">
            No gift reached any box (either every box receives its share, or none does). Only a very
            small network fee was charged. Remove a box or lower the amounts, then try again.
          </fbt>
        </p>
      ) : null}
      <ul className="list">
        {sent.map((row) => (
          <li className="list-row" key={row.hash}>
            <div className="list-col-grow flex min-w-0 flex-col gap-1">
              <span className="font-semibold">{titleOf.get(row.campaignId)}</span>
              {row.result !== null &&
              row.result !== 'tesSUCCESS' &&
              row.result !== UNKNOWN_RESULT ? (
                <span className="text-sm text-error">{ledgerResultText(row.result, 'inner')}</span>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="tabular-nums">{formatXrp(row.drops)} XRP</span>
              <span
                className={
                  row.result === 'tesSUCCESS'
                    ? 'badge badge-soft badge-success'
                    : row.result === UNKNOWN_RESULT
                      ? 'badge h-auto badge-soft whitespace-normal badge-warning'
                      : 'badge badge-soft badge-error'
                }
              >
                {row.result === 'tesSUCCESS'
                  ? fbs('Arrived', 'Give page: badge for a gift the box received')
                  : row.result === UNKNOWN_RESULT
                    ? fbs(
                        'Not confirmed yet: check before giving again',
                        'Give page: no node answered whether this payment of the Batch landed; check before giving again',
                      )
                    : fbs('Did not arrive', 'Give page: badge for a gift the box did not receive')}
              </span>
              {row.result === 'tesSUCCESS' ? (
                <Link className="link" href={`/tx/${row.hash}`}>
                  <fbt desc="Give page: receipt link">Receipt</fbt>
                </Link>
              ) : null}
              {row.result === 'tesSUCCESS' || row.result === UNKNOWN_RESULT ? (
                <a
                  className="link"
                  href={explorerTx(preset, row.hash)}
                  rel="noreferrer"
                  target="_blank"
                >
                  <fbt desc="Give page: link to this payment on a public ledger website (explorer)">
                    See it on the public ledger site
                  </fbt>
                </a>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function BoxList({
  amounts,
  campaigns,
  hasWallet,
  isSelected,
  selectedCount,
  setAmount,
  toggle,
}: {
  amounts: Record<string, string>;
  campaigns: Array<Campaign>;
  hasWallet: boolean;
  isSelected: Set<string>;
  selectedCount: number;
  setAmount: (id: string, value: string) => void;
  toggle: (id: string) => void;
}) {
  if (campaigns.length === 0) {
    return (
      <div className="flex flex-col gap-2 text-sm text-base-content/70">
        <p>
          <fbt desc="Give page: no boxes">There are no donation boxes yet.</fbt>
        </p>
        <div className="flex flex-wrap gap-3">
          <Link className="link" href="/directory">
            <fbt desc="Give page: empty state link to the directory">See all donation boxes</fbt>
          </Link>
          <Link className="link" href="/new">
            <fbt desc="Give page: empty state link to create a box">Open a donation box</fbt>
          </Link>
        </div>
      </div>
    );
  }

  return (
    <ul className="list">
      {campaigns.map((campaign) => {
        const checked = isSelected.has(campaign.id);
        const atLimit = !checked && selectedCount >= BATCH_MAX;

        return (
          <li
            className={checked ? 'list-row items-center bg-primary/5' : 'list-row items-center'}
            key={campaign.id}
          >
            {/* The label pads the 20 px box to a 44 px tap area without moving the row. */}
            <label className="-m-3 flex cursor-pointer p-3">
              <CheckBox
                aria-label={campaign.title}
                checked={checked}
                disabled={!hasWallet || atLimit}
                title={
                  hasWallet && atLimit
                    ? fbs(
                        ['Up to ', fbs.param('max', BATCH_MAX), ' boxes at a time'],
                        'Give page: batch limit reached',
                      )
                    : undefined
                }
                onChange={() => toggle(campaign.id)}
              />
            </label>
            <div className="list-col-grow flex min-w-0 flex-col">
              <Link
                className="link font-semibold break-words link-hover"
                href={`/c/${campaign.id}`}
              >
                {campaign.title}
              </Link>
              {campaign.prefecture ? (
                <span className="text-xs text-base-content/70">
                  <PrefectureName name={campaign.prefecture} />
                </span>
              ) : null}
            </div>
            {checked && hasWallet ? (
              <XrpInput
                className="list-col-wrap w-full sm:w-40"
                label={fbs(
                  ['Amount in XRP for ', fbs.param('title', campaign.title)],
                  'Give page: amount for one box, named by its title',
                )}
                onChange={(value) => setAmount(campaign.id, value)}
                placeholder="1"
                value={amounts[campaign.id] ?? ''}
              />
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

function BasketStats({ basketCount, sum }: { basketCount: number; sum: bigint }) {
  return (
    <div className="stats w-full stats-vertical border border-base-300 bg-base-200/50 min-[420px]:stats-horizontal">
      <div className="stat min-w-0">
        <div className="stat-title whitespace-normal">
          <fbt desc="Give page: basket stat, boxes chosen">Boxes chosen</fbt>
        </div>
        <div className="stat-value font-display text-2xl tabular-nums">
          {basketCount} <span className="text-base text-base-content/70">/ {BATCH_MAX}</span>
        </div>
      </div>
      <div className="stat min-w-0">
        <div className="stat-title whitespace-normal">
          <fbt desc="Give page: basket stat, total to give">Total</fbt>
        </div>
        <div className="stat-value font-display text-2xl break-all tabular-nums">
          {formatXrp(sum)} <span className="text-base">XRP</span>
        </div>
      </div>
    </div>
  );
}

function BasketPanel({
  amounts,
  available,
  basketCount,
  error,
  message,
  onGive,
  onSplit,
  pending,
  ready,
  reminderAmount,
  selected,
  setMessage,
  setTotal,
  sum,
  tooMuch,
  total,
  vapidPublicKey,
}: {
  amounts: Record<string, string>;
  available: bigint | null;
  basketCount: number;
  error: string | null;
  message: string;
  onGive: () => void;
  onSplit: () => void;
  pending: boolean;
  ready: boolean;
  reminderAmount: string;
  selected: Array<string>;
  setMessage: (value: string) => void;
  setTotal: (value: string) => void;
  sum: bigint;
  tooMuch: boolean;
  total: string;
  vapidPublicKey: string | null;
}) {
  return (
    <div className="lg:sticky lg:top-20">
      <Card>
        <BasketStats basketCount={basketCount} sum={sum} />
        <p
          aria-live="polite"
          className={tooMuch ? 'text-sm text-error' : 'text-sm text-base-content/70'}
          role={tooMuch ? 'alert' : undefined}
        >
          {available === null ? (
            <span aria-hidden className="inline-block h-4 w-32 skeleton" />
          ) : (
            <fbt desc="Donate: spendable balance, with a link to what the reserve is">
              You can send up to{' '}
              <fbt:param name="xrp">{formatXrp(available > 0n ? available : 0n)}</fbt:param> XRP
              (the rest is the{' '}
              <fbt:param name="reserve">
                <Link className="link" href="/wallet#reserve">
                  <fbt desc="Link to the explanation of the reserve on the Wallet page">
                    reserve
                  </fbt>
                </Link>
              </fbt:param>
              ).
            </fbt>
          )}
        </p>
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();

            if (!pending && ready && !tooMuch) {
              onGive();
            }
          }}
        >
          <div className="flex flex-wrap items-end gap-2">
            <XrpInput
              className="w-full sm:w-48"
              label={fbs('Total to split in XRP', 'Give page: total label')}
              onChange={setTotal}
              placeholder="10"
              value={total}
            />
            <Button
              disabled={basketCount === 0 || !parseXrp(total)}
              onClick={onSplit}
              variant="outline"
            >
              <fbt desc="Give page: split total evenly button">Split evenly</fbt>
            </Button>
          </div>
          <fieldset className="fieldset">
            <legend className="fieldset-legend">
              <fbt desc="Give page: message legend">Message for every box (optional, public)</fbt>
            </legend>
            <Input
              aria-label={fbs('Message for the guestbooks', 'Give page: message label')}
              maxLength={MESSAGE_MAX}
              onChange={(event) => setMessage(event.target.value)}
              value={message}
            />
          </fieldset>
          <IrreversibleNote />
          <div className="flex flex-wrap items-center gap-2">
            <Button className="w-full" disabled={pending || !ready || tooMuch} type="submit">
              {pending ? <span aria-hidden className="loading loading-xs loading-spinner" /> : null}
              <fbt desc="Give page: submit">
                Give <fbt:param name="xrp">{formatXrp(sum)}</fbt:param> XRP to{' '}
                <fbt:param name="count">{basketCount}</fbt:param> boxes
              </fbt>
            </Button>
          </div>
        </form>
        <ErrorText error={error} />
        <MonthlyReminder amount={reminderAmount} boxes={selected} vapidPublicKey={vapidPublicKey} />
      </Card>
    </div>
  );
}

export default function GivePage({ amount, campaigns, to, vapidPublicKey }: Props) {
  const wallet = useWallet();
  const preset = useNetwork();
  const client = useClient();
  const { sendBatch } = useSend();
  const { error, pending, run } = useTask();

  const [selected, setSelected] = useState(() => initialSelection(campaigns, to));

  const [amounts, setAmounts] = useState<Record<string, string>>(() =>
    parseXrp(amount) === null ? {} : Object.fromEntries(selected.map((id) => [id, amount])),
  );

  const [total, setTotal] = useState('');
  const [message, setMessage] = useState('');
  // One per basket, so the ledger can tell a repeated copy of these gifts from new ones.
  const nonce = useRef<string | null>(null);
  const [sent, setSent] = useState<Array<Sent> | null>(null);

  const titleOf = new Map(campaigns.map(({ id, title }) => [id, title]));
  const isSelected = new Set(selected);
  const basket = campaigns.filter(({ id }) => isSelected.has(id));
  const drops = basketDrops(
    basket.map(({ id }) => id),
    amounts,
  );
  const ready = basketReady(drops);
  const sum = basketSum(drops);

  // The batch is all or nothing: over the spendable balance, every payment in it fails at the ledger.
  const mine = useLedger(
    wallet ? () => readAccount(client, wallet.address) : null,
    wallet?.address ?? '',
  );

  const available = mine.status === 'ready' ? spendable(mine.data) : null;
  const tooMuch = exceedsBalance(sum, batchFeeDrops(basket.length), available);

  const toggle = (id: string) =>
    setSelected((current) =>
      current.includes(id) ? current.filter((other) => other !== id) : [...current, id],
    );

  const splitTotal = () => {
    const whole = parseXrp(total);

    if (!whole || basket.length === 0) {
      return;
    }

    setAmounts(
      splitEvenly(
        basket.map(({ id }) => id),
        whole,
      ),
    );
  };

  const give = () =>
    run(async () => {
      if (!wallet || !ready) {
        return;
      }

      const note = message.trim();

      const payments = basket.map(({ account, id }, index) =>
        giftPayment({
          account: wallet.address,
          box: id,
          destination: account,
          drops: drops[index]!,
          message: note,
          nonce: nonce.current ?? (nonce.current = crypto.randomUUID()),
        }),
      );

      const results = await sendBatch(payments, 'ALL_OR_NOTHING');

      setSent(
        results.map((result, index) => ({
          ...result,
          campaignId: basket[index]!.id,
          drops: drops[index]!,
        })),
      );

      // The fee is spent either way.
      mine.reload();

      if (results.every(({ result }) => result === 'tesSUCCESS')) {
        setSelected([]);
        setAmounts({});
        setTotal('');
        setMessage('');
        nonce.current = null;
      }
    });

  return (
    <Section
      lead={
        <fbt desc="Give page: explanation">
          Pick up to <fbt:param name="max">{BATCH_MAX}</fbt:param> donation boxes and give to all of
          them with one passkey confirmation. The payments go out together: either every box
          receives its share, or none does.
        </fbt>
      }
      title={<fbt desc="Give page: title">Donation basket</fbt>}
    >
      <ul className="steps w-full text-sm">
        <li className={basket.length > 0 ? 'step step-primary' : 'step'}>
          <fbt desc="Give steps: choose the boxes">Choose boxes</fbt>
        </li>
        <li className={ready ? 'step step-primary' : 'step'}>
          <fbt desc="Give steps: set an amount for each box">Set amounts</fbt>
        </li>
        <li
          className={
            sent?.some(({ result }) => result === 'tesSUCCESS') ? 'step step-primary' : 'step'
          }
        >
          <fbt desc="Give steps: confirm once with the passkey">Confirm once</fbt>
        </li>
      </ul>
      <p className="text-xs text-base-content/70">
        <fbt desc="Give page: RLUSD is given from a box page">
          This basket sends XRP. To give RLUSD, open a donation box and choose RLUSD there.
        </fbt>
      </p>
      {/* `contents` keeps the always-present live region out of the section's gap until a result shows. */}
      <div aria-live="polite" className="contents">
        {sent ? <GiveResult preset={preset} sent={sent} titleOf={titleOf} /> : null}
      </div>

      {wallet ? (
        <Faucet
          activation={faucetActivation(mine)}
          address={wallet.address}
          onFunded={mine.reload}
        />
      ) : (
        <WalletRequired>
          <fbt desc="Give page: wallet needed">Create a wallet to give from this page.</fbt>
        </WalletRequired>
      )}

      <div
        className={
          wallet ? 'grid gap-6 lg:grid-cols-[minmax(0,1fr)_26rem] lg:items-start' : 'grid gap-6'
        }
      >
        <Card
          title={
            <fbt desc="Give page: boxes heading">
              Donation boxes (<fbt:param name="count">{selected.length}</fbt:param> /{' '}
              <fbt:param name="max">{BATCH_MAX}</fbt:param>)
            </fbt>
          }
        >
          <BoxList
            amounts={amounts}
            campaigns={campaigns}
            hasWallet={Boolean(wallet)}
            isSelected={isSelected}
            selectedCount={selected.length}
            setAmount={(id, value) => setAmounts((current) => ({ ...current, [id]: value }))}
            toggle={toggle}
          />
        </Card>

        {wallet ? (
          <BasketPanel
            amounts={amounts}
            available={available}
            basketCount={basket.length}
            error={error}
            message={message}
            onGive={give}
            onSplit={splitTotal}
            pending={pending}
            ready={ready}
            // The reminder repeats the amount only when every chosen box has the same one.
            reminderAmount={sharedAmount(selected, amounts)}
            selected={selected}
            setMessage={setMessage}
            setTotal={setTotal}
            sum={sum}
            tooMuch={tooMuch}
            total={total}
            vapidPublicKey={vapidPublicKey}
          />
        ) : null}
      </div>
      <DirectGive />
    </Section>
  );
}
