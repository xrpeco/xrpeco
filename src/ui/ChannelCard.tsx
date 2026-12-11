import { fbs } from 'fbtee';
import { useState } from 'react';
import cx from '../lib/cx.tsx';
import { useStored } from '../lib/storage.ts';
import useOnline from '../lib/useOnline.ts';
import useTask from '../lib/useTask.ts';
import { Button } from '../ui/Button.tsx';
import Card from '../ui/Card.tsx';
import ConfirmDialog from '../ui/ConfirmDialog.tsx';
import ErrorText from '../ui/ErrorText.tsx';
import Input, { NO_ZOOM } from '../ui/Input.tsx';
import QrCode from '../ui/QrCode.tsx';
import QrScanner from '../ui/QrScanner.tsx';
import XrpInput from '../ui/XrpInput.tsx';
import { BASE_RESERVE_DROPS, OWNER_RESERVE_DROPS } from '../xrpl/account.ts';
import { formatXrp, parseXrp, useClient } from '../xrpl/network.ts';
import { spendableAtom } from '../xrpl/offline.ts';
import {
  channelKeyChallenge,
  channelsAtom,
  DEFAULT_CHANNEL_TTL_SECONDS,
  DEFAULT_SETTLE_DELAY_SECONDS,
  deriveChannelKey,
  encodeClaimQr,
  LONG_SETTLE_DELAY_SECONDS,
  paymentChannelCloseTx,
  paymentChannelCreateTx,
  readChannelNonce,
  readChannels,
  lastClaimsAtom,
  recordSentClaimDrops,
  restoreChannelBackup,
  saveChannelNonce,
  sentClaimsAtom,
  signChannelClaim,
  type CachedChannel,
} from '../xrpl/paychan.ts';
import { rippleDate } from '../xrpl/rippleTime.ts';
import { rippleTime } from '../xrpl/rippleTime.ts';
import { parseXrplAddress } from '../xrpl/schemas.ts';
import { useSend } from '../xrpl/send.ts';
import { withWallet } from '../xrpl/wallet.ts';
import type { StoredWallet } from '../xrpl/walletStore.ts';

// The claim key is wiped however signing ends. Outside the component: the React Compiler cannot compile `finally`.
const signWithChannelKey = ({
  channelId,
  signature,
  total,
}: {
  channelId: string;
  signature: string;
  total: bigint;
}) => {
  const key = deriveChannelKey(signature);

  try {
    return signChannelClaim(key.privateKey, channelId, total);
  } finally {
    key.destroy();
  }
};

export const ChannelCard = ({ wallet }: { wallet: StoredWallet }) => {
  const client = useClient();
  const { send } = useSend();
  const online = useOnline();
  const channels = useStored(channelsAtom);
  const sentMap = useStored(sentClaimsAtom);
  const lastClaims = useStored(lastClaimsAtom);
  const { error, pending, run } = useTask();
  const [dest, setDest] = useState('');
  // The channel's own reserve comes out of the same spendable XRP as the deposit.
  const remembered = useStored(spendableAtom);
  const maxDepositDrops = remembered ? BigInt(remembered.drops) - OWNER_RESERVE_DROPS : null;
  // Untouched (null), the deposit follows the stored balance, which is read after the first render.
  const [typedDeposit, setDeposit] = useState<string | null>(null);
  const deposit =
    typedDeposit ??
    (maxDepositDrops !== null && maxDepositDrops < 50_000_000n
      ? String(maxDepositDrops > 0n ? maxDepositDrops / 1_000_000n : 0n)
      : '50');
  const [settleDelay, setSettleDelay] = useState(DEFAULT_SETTLE_DELAY_SECONDS);
  const [backup, setBackup] = useState('');
  const [backupRefused, setBackupRefused] = useState(false);
  const [addAmounts, setAddAmounts] = useState<Record<string, string>>({});
  const [closing, setClosing] = useState<string | null>(null);

  const closeChannel = (channelId: string) => {
    setClosing(null);
    run(async () => {
      await send(paymentChannelCloseTx({ account: wallet.address, channelId }));
      await readChannels(client, wallet.address);
    });
  };

  const [claimQr, setClaimQr] = useState<{
    channel: CachedChannel;
    deltaDrops: bigint;
    qr: string;
    totalDrops: bigint;
  } | null>(null);

  const outgoing = channels.filter((item) => item.account === wallet.address);
  const parsedDest = parseXrplAddress(dest);
  const depositDrops = parseXrp(deposit);
  const overSpendable =
    depositDrops !== null && maxDepositDrops !== null && depositDrops > maxDepositDrops;

  const openChannel = () =>
    run(async () => {
      if (!parsedDest || !depositDrops || depositDrops < BASE_RESERVE_DROPS) {
        return;
      }

      const nonce = crypto.randomUUID();

      const signature = await withWallet((signer) =>
        signer.signMessage(channelKeyChallenge(parsedDest.address, nonce)),
      );

      const key = deriveChannelKey(signature);
      const publicKey = key.publicKey;
      key.destroy();
      saveChannelNonce(publicKey, nonce);

      await send(
        paymentChannelCreateTx({
          account: wallet.address,
          amountDrops: depositDrops,
          cancelAfterRipple: rippleTime(new Date(Date.now() + DEFAULT_CHANNEL_TTL_SECONDS * 1000)),
          destination: parsedDest.address,
          publicKey,
          settleDelay,
        }),
      );
      await readChannels(client, wallet.address);
      setDest('');
    });

  const usedDrops = (channel: CachedChannel) => {
    const ledgerBalance = BigInt(channel.balance);
    const sentRaw = sentMap[channel.channelId];
    const sentDrops = sentRaw && /^\d+$/.test(sentRaw) ? BigInt(sentRaw) : 0n;

    return sentDrops > ledgerBalance ? sentDrops : ledgerBalance;
  };

  const signIncrement = (channel: CachedChannel) =>
    run(async () => {
      const addDrops = parseXrp(addAmounts[channel.channelId] ?? '');
      const nonce = readChannelNonce(channel.publicKey);

      if (!addDrops || !nonce) {
        return;
      }

      const nextTotal = usedDrops(channel) + addDrops;

      if (nextTotal > BigInt(channel.amount)) {
        throw new Error(
          fbs(
            'This exceeds the XRP locked in the channel.',
            'Pay channel: claim exceeds locked deposit',
          ),
        );
      }

      const signature = await withWallet((signer) =>
        signer.signMessage(channelKeyChallenge(channel.destination, nonce)),
      );

      const claimSig = signWithChannelKey({
        channelId: channel.channelId,
        signature,
        total: nextTotal,
      });
      const qr = encodeClaimQr({
        amountDrops: nextTotal,
        channelId: channel.channelId,
        signature: claimSig,
      });
      // Recorded before the shop scans: it may already hold the QR, so the next claim must not sign below it.
      recordSentClaimDrops(channel.channelId, nextTotal, { deltaDrops: addDrops, qr });
      setClaimQr({ channel, deltaDrops: addDrops, qr, totalDrops: nextTotal });
      setAddAmounts((prev) => ({ ...prev, [channel.channelId]: '' }));
    });

  return (
    <Card
      title={
        <fbt desc="Pay channel: card heading">Prepaid channel for larger offline payments</fbt>
      }
    >
      <p className="text-sm text-base-content/80">
        <fbt desc="Pay channel: explanation of Payment Channel offline claims">
          Lock XRP for one shop or partner while you have signal. Without signal you can then pay it
          more than the 20 XRP cap on a single offline payment: each code you sign states the
          running total. The locked XRP cannot be spent elsewhere, so the shop is paid as long as it
          claims before the channel closes.
        </fbt>
      </p>
      {claimQr ? (
        <div className="flex flex-col gap-3 rounded-box border border-base-300 bg-base-200/40 p-4">
          <p className="font-semibold tabular-nums">
            <fbt desc="Pay channel: signed claim QR summary">
              Claim QR: +<fbt:param name="delta">{formatXrp(claimQr.deltaDrops)}</fbt:param> XRP
              (cumulative <fbt:param name="total">{formatXrp(claimQr.totalDrops)}</fbt:param> XRP)
            </fbt>
          </p>
          <QrCode
            label={fbs('Signed payment channel claim QR code', 'Pay channel: claim QR alt')}
            text={claimQr.qr}
          />
          <p className="text-sm text-base-content/80">
            <fbt desc="Pay channel: a shown claim counts as paid; show the same code again if not scanned">
              This amount counts as paid once shown. If they did not scan it, show this same code
              again; do not sign a new one.
            </fbt>
          </p>
          <Button onClick={() => setClaimQr(null)} size="sm" variant="outline">
            <fbt desc="Pay: done button after the receiver scanned the code">
              Done, they scanned it
            </fbt>
          </Button>
        </div>
      ) : null}
      {outgoing.length > 0 ? (
        <ul className="flex flex-col gap-3">
          {outgoing.map((channel) => {
            const used = usedDrops(channel);
            const remaining = BigInt(channel.amount) - used;
            // Above the ledger Balance: signed and shown, but the partner has not redeemed it on the ledger yet.
            const unredeemed = used - BigInt(channel.balance);
            const lastClaim = lastClaims[channel.channelId.toUpperCase()];
            const hasKey = readChannelNonce(channel.publicKey) !== null;
            const rawAdd = addAmounts[channel.channelId] ?? '';
            const addDrops = parseXrp(rawAdd);

            return (
              <li
                className="flex flex-col gap-2 rounded-box border border-base-300 bg-base-100 p-3"
                key={channel.channelId}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span className="font-mono text-xs break-all">{channel.destination}</span>
                  <span className="badge badge-soft badge-sm whitespace-nowrap tabular-nums badge-primary">
                    {formatXrp(remaining > 0n ? remaining : 0n)} /{' '}
                    {formatXrp(BigInt(channel.amount))} XRP
                  </span>
                </div>
                {/* Also with neither date (a channel another wallet opened): tfClose still starts its SettleDelay. */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-base-content/70">
                  <span>
                    {channel.expiration !== undefined ? (
                      <fbt desc="Pay channel: scheduled close date">
                        Closing after{' '}
                        <fbt:param name="date">
                          {rippleDate(channel.expiration).toLocaleString()}
                        </fbt:param>
                      </fbt>
                    ) : channel.cancelAfter !== undefined ? (
                      <fbt desc="Pay channel: expiry date">
                        Expires{' '}
                        <fbt:param name="date">
                          {rippleDate(channel.cancelAfter).toLocaleDateString()}
                        </fbt:param>
                      </fbt>
                    ) : null}
                  </span>
                  <Button
                    disabled={pending || !online}
                    onClick={() => setClosing(channel.channelId)}
                    size="xs"
                    variant="ghost"
                  >
                    <fbt desc="Pay channel: close or reclaim button">Close / reclaim</fbt>
                  </Button>
                </div>
                {unredeemed > 0n && lastClaim ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="tabular-nums">
                      <fbt desc="Pay channel: signed claims the ledger has not seen redeemed yet">
                        Signed, not yet received on the ledger:{' '}
                        <fbt:param name="amount">{formatXrp(unredeemed)}</fbt:param> XRP
                      </fbt>
                    </span>
                    <Button
                      onClick={() =>
                        setClaimQr({
                          channel,
                          deltaDrops: BigInt(lastClaim.deltaDrops),
                          qr: lastClaim.qr,
                          totalDrops: used,
                        })
                      }
                      size="xs"
                      variant="outline"
                    >
                      <fbt desc="Pay channel: show the last signed claim QR again">
                        Show the last code again
                      </fbt>
                    </Button>
                  </div>
                ) : null}
                {hasKey ? (
                  <div className="flex flex-wrap items-end gap-2">
                    <div className="min-w-40 flex-1">
                      <XrpInput
                        className="w-full"
                        label={fbs('Add to claim (XRP)', 'Pay channel: incremental amount label')}
                        onChange={(value) =>
                          setAddAmounts((prev) => ({ ...prev, [channel.channelId]: value }))
                        }
                        placeholder="25"
                        value={rawAdd}
                      />
                    </div>
                    <Button
                      disabled={pending || !addDrops || addDrops > remaining}
                      onClick={() => signIncrement(channel)}
                      size="sm"
                    >
                      <fbt desc="Pay channel: sign cumulative claim QR">Sign claim QR</fbt>
                    </Button>
                  </div>
                ) : (
                  <p className="text-xs text-base-content/70">
                    <fbt desc="Pay channel: channel opened on another device">
                      Opened on another device; its dedicated signing key is not in this browser.
                    </fbt>
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      ) : null}
      {outgoing.some((channel) => readChannelNonce(channel.publicKey) === null) ? (
        <form
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            setBackupRefused(!restoreChannelBackup(backup));
            setBackup('');
          }}
        >
          <Input
            aria-label={fbs('Channel backup', 'Pay channel: channel backup field label')}
            className="w-full font-mono text-xs"
            onChange={(event) => setBackup(event.target.value)}
            placeholder="eco:paychan-backup:…"
            value={backup}
          />
          <p className="text-xs text-base-content/70">
            <fbt desc="Pay channel: where the channel backup comes from">
              To sign here, paste the channel backup shown with the wallet backup on the device that
              opened the channel.
            </fbt>
          </p>
          <Button disabled={!backup.trim()} size="xs" type="submit" variant="outline">
            <fbt desc="Pay channel: restore channel backup button">Restore</fbt>
          </Button>
          {backupRefused ? (
            <p className="text-xs text-error" role="alert">
              <fbt desc="Pay channel: pasted text is not a channel backup">
                This is not a channel backup.
              </fbt>
            </p>
          ) : null}
        </form>
      ) : null}
      <details className="collapse-arrow collapse border border-base-300">
        <summary className="collapse-title text-sm font-medium">
          <fbt desc="Pay channel: open new channel heading">
            Open a prepaid channel (while online)
          </fbt>
        </summary>
        <div className="collapse-content flex flex-col gap-3">
          <fieldset className="fieldset">
            <legend className="fieldset-legend text-xs">
              <fbt desc="Pay channel: destination address label">Partner address (r…)</fbt>
            </legend>
            <Input
              aria-label={fbs('Partner address (r…)', 'Pay channel: destination address label')}
              className="w-full font-mono text-xs"
              onChange={(event) => setDest(event.target.value)}
              placeholder="r…"
              value={dest}
            />
          </fieldset>
          <QrScanner
            onScan={(text) => {
              const scanned = parseXrplAddress(text);

              if (scanned) {
                setDest(scanned.address);
              }
            }}
          />
          <XrpInput
            className="w-full"
            label={fbs('XRP to lock in channel', 'Pay channel: deposit label')}
            onChange={setDeposit}
            placeholder="50"
            value={deposit}
          />
          <fieldset className="fieldset">
            <legend className="fieldset-legend text-xs">
              <fbt desc="Pay channel: selector of how long closing waits (the settle delay)">
                Waiting time before closing
              </fbt>
            </legend>
            <select
              aria-label={fbs(
                'Waiting time before closing',
                'Pay channel: selector of how long closing waits (the settle delay)',
              )}
              className={cx('select w-full select-sm', NO_ZOOM)}
              onChange={(event) => setSettleDelay(Number(event.target.value))}
              value={settleDelay}
            >
              <option value={DEFAULT_SETTLE_DELAY_SECONDS}>
                {fbs('3 days', 'Pay channel: default settle delay option')}
              </option>
              <option value={LONG_SETTLE_DELAY_SECONDS}>
                {fbs(
                  '7 days (long blackout expected)',
                  'Pay channel: long settle delay option for long blackouts',
                )}
              </option>
            </select>
          </fieldset>
          <p className="text-xs text-base-content/70">
            <fbt desc="Pay channel: how long the partner can accept codes offline, closing wait, and expiry">
              The partner can accept your codes without signal for this waiting time less a day;
              closing also waits that long. The channel expires after 30 days. Expired or not,
              unused XRP comes back only when you press Close / reclaim.
            </fbt>
          </p>
          <p className="text-xs text-base-content/70">
            <fbt desc="Pay channel: XRP reserve the open channel holds back in the payer's wallet">
              The channel itself keeps{' '}
              <fbt:param name="reserve">{formatXrp(OWNER_RESERVE_DROPS)}</fbt:param> XRP of your
              balance aside until it closes.
            </fbt>
          </p>
          {overSpendable ? (
            <p className="text-xs text-error" role="alert">
              <fbt desc="Pay channel: the deposit plus the channel reserve is more than the wallet can spend">
                Not enough spendable XRP: you can lock at most{' '}
                <fbt:param name="max">
                  {formatXrp(maxDepositDrops > 0n ? maxDepositDrops : 0n)}
                </fbt:param>{' '}
                XRP.
              </fbt>
            </p>
          ) : null}
          <p className="text-xs text-base-content/70">
            <fbt desc="Pay channel: after opening, the receiver must open the Receive page once with signal so their device can check codes offline">
              After the channel opens, ask the partner to open the Receive page once while they have
              signal. Until then their device cannot check your codes without signal.
            </fbt>
          </p>
          <Button
            disabled={
              pending ||
              !online ||
              !parsedDest ||
              parsedDest.address === wallet.address ||
              !depositDrops ||
              depositDrops < BASE_RESERVE_DROPS ||
              overSpendable
            }
            onClick={openChannel}
            size="sm"
            variant="outline"
          >
            <fbt desc="Pay channel: submit PaymentChannelCreate">Open channel</fbt>
          </Button>
        </div>
      </details>
      <ErrorText error={error} />
      {closing ? (
        <ConfirmDialog
          confirm={<fbt desc="Pay channel: confirm closing button">Close the channel</fbt>}
          disabled={pending || !online}
          onCancel={() => setClosing(null)}
          onConfirm={() => closeChannel(closing)}
          title={<fbt desc="Pay channel: closing dialog heading">Close this channel?</fbt>}
        >
          <p className="text-sm">
            <fbt desc="Pay channel: what closing a channel does">
              Closing starts the channel’s settle delay of{' '}
              <fbt:param name="days">
                {Math.ceil(
                  (channels.find((item) => item.channelId === closing)?.settleDelay ??
                    DEFAULT_SETTLE_DELAY_SECONDS) / 86_400,
                )}
              </fbt:param>{' '}
              day(s). Once it has passed (or the channel has expired), press Close / reclaim again
              and the unused XRP comes back to your wallet.
            </fbt>
          </p>
        </ConfirmDialog>
      ) : null}
    </Card>
  );
};
