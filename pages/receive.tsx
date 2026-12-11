import { Link } from '@void/react';
import { fbs } from 'fbtee';
import { type ComponentProps, type ReactNode, useEffect, useEffectEvent, useState } from 'react';
import { decode } from 'xrp-dev/codec';
import { formatFriendlyError } from '../src/lib/formatError.ts';
import { useStored } from '../src/lib/storage.ts';
import useOnline from '../src/lib/useOnline.ts';
import useTask from '../src/lib/useTask.ts';
import { Button } from '../src/ui/Button.tsx';
import Card from '../src/ui/Card.tsx';
import ClaimDetails from '../src/ui/ClaimDetails.tsx';
import CopyText from '../src/ui/CopyText.tsx';
import ErrorText from '../src/ui/ErrorText.tsx';
import OfflineAccepted from '../src/ui/OfflineAccepted.tsx';
import OfflineFeeSelect, { useOfflineFee } from '../src/ui/OfflineFeeSelect.tsx';
import OutboxStatus from '../src/ui/OutboxStatus.tsx';
import { voucherCount } from '../src/ui/payAsset.ts';
import QrCode from '../src/ui/QrCode.tsx';
import QrScanner from '../src/ui/QrScanner.tsx';
import Section from '../src/ui/Section.tsx';
import WalletRequired from '../src/ui/WalletRequired.tsx';
import XrpInput from '../src/ui/XrpInput.tsx';
import { readAccount } from '../src/xrpl/account.ts';
import { refreshBaseFee } from '../src/xrpl/ledgerRules.ts';
import { explorerTx, formatXrp, parseXrp, useClient, useNetwork } from '../src/xrpl/network.ts';
import {
  addToOutbox,
  buildOfflineChannelClaim,
  cachedTickets,
  checkOfflinePayment,
  OFFLINE_FEE_MAX_DROPS,
  OFFLINE_MAX_DROPS,
  type OfflineAsset,
  type OfflineCheck,
  type OfflineRejectReason,
  outboxAtom,
  type OutboxEntry,
  outboxTicketKeys,
  paymentRequestUri,
  queueSigned,
  readTickets,
  receiveAssetsAtom,
  saveReceiveAssets,
  ticketsAtom,
  withTicketLock,
} from '../src/xrpl/offline.ts';
import {
  channelsAtom,
  checkChannelClaim,
  type ClaimCheck,
  type ClaimCheckError,
  claimsAtom,
  isClaimQr,
  paymentChannelClaimTx,
  readChannels,
  removeSavedClaim,
  upsertSavedClaim,
} from '../src/xrpl/paychan.ts';
import { readRlusdLine, rlusdIssuer } from '../src/xrpl/rlusd.ts';
import { useSend } from '../src/xrpl/send.ts';
import { readVouchers } from '../src/xrpl/voucher.ts';
import { withWallet } from '../src/xrpl/wallet.ts';
import { useWallet } from '../src/xrpl/walletStore.ts';

const reasons: Record<OfflineRejectReason, () => ReactNode> = {
  bad_signature: () => (
    <fbt desc="Receive: bad signature">The signature does not match. Do not accept it.</fbt>
  ),
  duplicate: () => (
    <fbt desc="Receive: same code scanned again, or another code on an offline payment already used">
      You already scanned this code, or the payer already used this offline payment for another
      code. Do not accept it.
    </fbt>
  ),
  no_ticket: () => (
    <fbt desc="Receive: payment was not prepared for offline use">
      This payment was not prepared for use without signal. Ask the payer to sign it again on their
      Pay page.
    </fbt>
  ),
  fee_too_high: () => (
    <fbt desc="Receive: carried code signs a network fee above the offline cap">
      This code sets a network fee above{' '}
      <fbt:param name="max">{formatXrp(OFFLINE_FEE_MAX_DROPS)}</fbt:param> XRP. Do not accept or
      carry it.
    </fbt>
  ),
  not_destination: () => (
    <fbt desc="Receive: channel claim signed by someone other than the shop the channel pays">
      This channel claim was not signed by the shop the channel pays. Do not carry it.
    </fbt>
  ),
  not_for_me: () => <fbt desc="Receive: not for me">This payment is for someone else.</fbt>,
  not_payment: () => <fbt desc="Receive: not a payment">This code is not a payment.</fbt>,
  unsupported_asset: () => (
    <fbt desc="Receive: unsupported asset offline">
      Only XRP, or RLUSD / vouchers this wallet already accepts, work offline.
    </fbt>
  ),
  over_limit: () => (
    <fbt desc="Receive: over limit">
      Offline payments are limited to{' '}
      <fbt:param name="max">{formatXrp(OFFLINE_MAX_DROPS)}</fbt:param> XRP (or 100 RLUSD / 100,000
      voucher units).
    </fbt>
  ),
  unreadable: () => <fbt desc="Receive: unreadable">This code cannot be read.</fbt>,
};

const claimReasons: Record<ClaimCheckError, () => ReactNode> = {
  bad_signature: () => (
    <fbt desc="Receive: bad signature">The signature does not match. Do not accept it.</fbt>
  ),
  expired: () => (
    <fbt desc="Receive channel: channel expired or ends within a day">
      This payment channel has expired or ends within a day, too soon to redeem safely.
    </fbt>
  ),
  short_settle: () => (
    <fbt desc="Receive channel: the payer can close the channel in under a day">
      The payer can close this channel in under a day, before you could redeem offline payments. Ask
      them to pay directly instead.
    </fbt>
  ),
  stale_cache: () => (
    <fbt desc="Receive channel: the channel was last read too long ago to trust offline">
      This channel was last checked too long ago: the payer may have started closing it. Go online
      once so it can be checked again.
    </fbt>
  ),
  not_for_me: () => (
    <fbt desc="Receive channel: prepaid claim is for another wallet">
      This prepaid claim is for someone else.
    </fbt>
  ),
  not_higher: () => (
    <fbt desc="Receive channel: prepaid code is not higher than what was already received; ask for a new code">
      This code is for the same amount as before or less. Ask them to show a new code.
    </fbt>
  ),
  over_channel: () => (
    <fbt desc="Receive channel: claim exceeds channel deposit">
      This claim exceeds the XRP locked in the channel.
    </fbt>
  ),
  unknown_channel: () => (
    <fbt desc="Receive channel: channel not cached on this device">
      Unknown payment channel. Open this page while online first so the channel can be verified
      offline.
    </fbt>
  ),
  unreadable: () => <fbt desc="Receive: unreadable">This code cannot be read.</fbt>,
};

const formatAsset = (asset: OfflineAsset) =>
  asset.kind === 'rlusd' ? `${asset.value} RLUSD` : voucherCount(asset.value);

const SettleSteps = ({ status }: { status: OutboxEntry['status'] | undefined }) => (
  <ul className="steps w-full text-xs">
    <li className="step step-primary">
      <fbt desc="Receive steps: signature checked">Signature checked</fbt>
    </li>
    <li className={status === 'queued' || status === undefined ? 'step' : 'step step-primary'}>
      <fbt desc="Receive steps: sent to the ledger">Sent to the ledger</fbt>
    </li>
    <li
      className={
        status === 'settled'
          ? 'step step-primary'
          : status === 'bounced'
            ? 'step step-error'
            : 'step'
      }
    >
      {status === 'bounced' ? (
        <fbt desc="Outbox: bounced">Bounced</fbt>
      ) : (
        <fbt desc="Outbox: settled">Settled</fbt>
      )}
    </li>
  </ul>
);

const totalXrp = (list: ReadonlyArray<OutboxEntry>) =>
  formatXrp(list.reduce((sum, entry) => sum + BigInt(entry.drops), 0n));

// A relayed claim moves no XRP of the scanner's: it is the proxy's EscrowFinish or the shop's channel claim passed on.
const Received = ({ check }: { check: Extract<OfflineCheck, { ok: true }> }) =>
  check.kind === 'claim' ? (
    <fbt desc="Receive: headline for a relayed relief claim QR">Relief claim to relay</fbt>
  ) : check.kind === 'channel' ? (
    <fbt desc="Receive: headline for a relayed prepaid channel claim QR">
      Channel claim to relay (<fbt:param name="xrp">{formatXrp(check.balanceDrops)}</fbt:param> XRP)
    </fbt>
  ) : check.asset ? (
    <>+{formatAsset(check.asset)}</>
  ) : (
    <>+{formatXrp(check.drops)} XRP</>
  );

const isChannelClaim = (blob: string) => {
  try {
    return decode(blob).TransactionType === 'PaymentChannelClaim';
  } catch {
    return false;
  }
};

const Outbox = ({ entries, me }: { entries: ReadonlyArray<OutboxEntry>; me: string }) => {
  const preset = useNetwork();

  // The outbox also holds this wallet's own offline payments and relayed relief claims (0 drops, nothing of anyone's
  // XRP moves); the totals are the XRP payments it receives.
  const incoming = entries.filter(
    ({ asset, drops, from }) => from !== me && drops !== '0' && !asset,
  );

  const waiting = incoming.filter(({ status }) => status === 'queued' || status === 'sent');
  const settled = incoming.filter(({ status }) => status === 'settled');

  return entries.length === 0 ? (
    <p className="text-sm text-base-content/70">
      <fbt desc="Outbox: empty">Nothing is waiting. Payments you scan appear here.</fbt>
    </p>
  ) : (
    <>
      <div className="stats w-full stats-vertical border border-base-300 bg-base-200/50 min-[420px]:stats-horizontal">
        <div className="stat min-w-0">
          <div className="stat-title whitespace-normal">
            <fbt desc="Outbox: pending">Pending</fbt>
          </div>
          <div className="stat-value font-display text-2xl break-all tabular-nums">
            {totalXrp(waiting)} <span className="text-base">XRP</span>
          </div>
          <div className="stat-desc tabular-nums">{waiting.length}</div>
        </div>
        <div className="stat min-w-0">
          <div className="stat-title whitespace-normal">
            <fbt desc="Outbox: settled">Settled</fbt>
          </div>
          <div className="stat-value font-display text-2xl break-all tabular-nums">
            {totalXrp(settled)} <span className="text-base">XRP</span>
          </div>
          <div className="stat-desc tabular-nums">{settled.length}</div>
        </div>
      </div>
      <ul className="list rounded-box border border-base-300">
        {entries.toReversed().map((entry) => (
          <li className="list-row flex flex-wrap items-center gap-3" key={entry.hash}>
            <span className="font-semibold tabular-nums">
              {entry.asset ? (
                <>
                  {entry.from === me ? '−' : '+'}
                  {formatAsset(entry.asset)}
                </>
              ) : entry.drops === '0' ? (
                isChannelClaim(entry.blob) ? (
                  <fbt desc="Outbox: a prepaid channel claim waiting to be sent">
                    Channel claim to send
                  </fbt>
                ) : (
                  <fbt desc="Receive: headline for a relayed relief claim QR">
                    Relief claim to relay
                  </fbt>
                )
              ) : (
                <>
                  {entry.from === me ? '−' : '+'}
                  {formatXrp(BigInt(entry.drops))} XRP
                </>
              )}
            </span>
            <a
              className="link font-mono text-xs"
              href={explorerTx(preset, entry.hash)}
              rel="noreferrer"
              target="_blank"
            >
              {entry.hash.slice(0, 10)}…
            </a>
            <OutboxStatus entry={entry} />
          </li>
        ))}
      </ul>
    </>
  );
};

// The row shape `SavedClaims` needs; `paychan.ts` keeps its SavedClaim type private.
type SavedClaimRow = Parameters<typeof upsertSavedClaim>[0];

// Verified claim or offline payment from the last scan, with its settle state once it is in the outbox.
const ScanResult = ({
  claim,
  check,
  entry,
}: {
  claim: ClaimCheck | null;
  check: OfflineCheck | null;
  entry: OutboxEntry | undefined;
}) => (
  <>
    {claim ? (
      claim.ok ? (
        <div className="alert flex flex-col items-start alert-soft alert-success" role="status">
          <span className="text-3xl font-bold tabular-nums">
            +{formatXrp(claim.deltaDrops)} XRP
          </span>
          <span>
            <fbt desc="Receive channel: prepaid claim checked and saved; confirm the receipt on the ledger once back online">
              Prepaid claim checked (total so far{' '}
              <fbt:param name="total">{formatXrp(claim.amountDrops)}</fbt:param> XRP). When you are
              back online, confirm the receipt on the ledger below.
            </fbt>
          </span>
        </div>
      ) : (
        <div className="alert alert-soft alert-error" role="alert">
          {claimReasons[claim.reason]()}
        </div>
      )
    ) : null}
    {check ? (
      check.ok ? (
        <div className="flex flex-col gap-3">
          <SettleSteps status={entry?.status} />
          {check.kind === 'claim' ? <ClaimDetails claim={check} /> : null}
          {entry?.status === 'settled' ? (
            <div className="alert flex flex-col items-start alert-soft alert-success" role="status">
              <span className="text-3xl font-bold tabular-nums">
                <Received check={check} />
              </span>
              <span>
                <fbt desc="Receive: scanned payment settled">Settled. It is on the ledger.</fbt>
              </span>
            </div>
          ) : entry?.status === 'bounced' ? (
            <div className="alert flex flex-col items-start alert-soft alert-error" role="alert">
              <span>
                <fbt desc="Receive: scanned payment or relayed claim bounced">
                  The ledger refused it. The amount did not move.
                </fbt>
              </span>
              <span className="text-sm">{formatFriendlyError(entry.result)}</span>
              <span className="font-semibold">
                <fbt desc="Receive: after a refused offline payment, do not hand over the goods; ask for another way to pay">
                  Do not hand over the goods yet. Ask the payer to pay another way (where there is
                  signal, or in cash).
                </fbt>
              </span>
            </div>
          ) : (
            <OfflineAccepted capped={check.kind === 'payment'}>
              <Received check={check} />
            </OfflineAccepted>
          )}
        </div>
      ) : (
        <div className="alert alert-soft alert-error" role="alert">
          {reasons[check.reason]()}
        </div>
      )
    ) : null}
  </>
);

// Saved claims can be settled on the ledger once back online, or signed on a Ticket for anyone with signal to carry;
// the incoming channel count explains why none are saved yet.
const SavedClaims = ({
  claims,
  error,
  fee,
  incomingCount,
  onRelay,
  onSettle,
  online,
  pending,
  relayBlob,
  settledHash,
  tickets,
}: {
  claims: ReadonlyArray<SavedClaimRow>;
  error: ComponentProps<typeof ErrorText>['error'];
  fee: ReactNode;
  incomingCount: number;
  onRelay: (claim: SavedClaimRow) => void;
  onSettle: (claim: SavedClaimRow) => void;
  online: boolean;
  pending: boolean;
  relayBlob: string | null;
  settledHash: string | null;
  tickets: number;
}) => (
  <Card title={<fbt desc="Receive channel: card heading for prepaid claims">Prepaid claims</fbt>}>
    {settledHash ? (
      <div className="alert flex flex-col items-start alert-soft alert-success" role="status">
        <span>
          <fbt desc="Receive channel: a saved prepaid claim was confirmed on the ledger">
            Received. The claim is confirmed on the ledger.
          </fbt>
        </span>
        <Link className="link font-mono text-xs break-all" href={`/tx/${settledHash}`}>
          {settledHash}
        </Link>
      </div>
    ) : null}
    {relayBlob ? (
      <div className="flex flex-col gap-2">
        <p className="text-sm">
          <fbt desc="Receive channel: signed claim QR for someone with signal to carry">
            Show this to anyone with the app. Whoever reaches signal first sends it to the ledger.
          </fbt>
        </p>
        <QrCode
          label={fbs('Signed channel claim to carry', 'Receive channel: relay QR alt')}
          text={relayBlob}
        />
      </div>
    ) : null}
    {claims.length === 0 ? (
      <p className="text-sm text-base-content/70">
        <fbt desc="Receive channel: incoming channels cached, no claims scanned yet">
          <fbt:plural count={incomingCount} many="incoming channels" showCount="yes">
            incoming channel
          </fbt:plural>{' '}
          saved for checking codes without signal. Scan a claim QR above to accept it.
        </fbt>
      </p>
    ) : (
      <ul className="list rounded-box border border-base-300">
        {claims.map((claim) => (
          <li
            className="list-row flex flex-wrap items-center justify-between gap-3 text-sm"
            key={claim.channelId}
          >
            <div className="min-w-0">
              <p className="font-semibold tabular-nums">
                {formatXrp(BigInt(claim.amountDrops))} XRP
              </p>
              <p className="font-mono text-xs break-all text-base-content/70">{claim.account}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button disabled={pending || !online} onClick={() => onSettle(claim)} size="sm">
                <fbt desc="Receive channel: submit PaymentChannelClaim on ledger to confirm the receipt">
                  Confirm receipt on the ledger
                </fbt>
              </Button>
              <Button
                disabled={pending || tickets === 0}
                onClick={() => onRelay(claim)}
                size="sm"
                variant="outline"
              >
                <fbt desc="Receive channel: sign the claim on a Ticket for someone else to send">
                  Sign for someone to carry
                </fbt>
              </Button>
            </div>
          </li>
        ))}
      </ul>
    )}
    {claims.length > 0 && tickets > 0 ? fee : null}
    {claims.length > 0 && tickets === 0 ? (
      <p className="text-xs text-base-content/70">
        <fbt desc="Receive channel: carrying a claim needs offline payments prepared on Pay">
          To have someone else carry a claim, add offline payments on the Pay page while you have
          signal. Each one is used for one claim.
        </fbt>
      </p>
    ) : null}
    <ErrorText error={error} />
  </Card>
);

export default function ReceivePage() {
  const wallet = useWallet();
  const client = useClient();
  const preset = useNetwork();
  const online = useOnline();
  const { send } = useSend();
  const { error: claimError, pending: claimPending, run: runClaim } = useTask();
  const outbox = useStored(outboxAtom);
  const receiveAssets = useStored(receiveAssetsAtom);
  const channels = useStored(channelsAtom);
  const savedClaims = useStored(claimsAtom);
  const tickets = useStored(ticketsAtom);
  const [amount, setAmount] = useState('');
  const [relayBlob, setRelayBlob] = useState<string | null>(null);
  const [fee, setFee] = useOfflineFee();
  const [last, setLast] = useState<OfflineCheck | null>(null);
  const [lastClaim, setLastClaim] = useState<ClaimCheck | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [settledHash, setSettledHash] = useState<string | null>(null);
  // The first incoming payment that settles activates this wallet: read the account again to drop the warning.
  const settledCount = outbox.filter((entry) => entry.status === 'settled').length;

  const refreshAccount = useEffectEvent(async () => {
    if (!wallet || !online) {
      return;
    }

    try {
      const state = await readAccount(client, wallet.address);

      if (state.status !== 'active') {
        saveReceiveAssets({ activated: false, mpts: [], rlusd: false });

        return;
      }

      const issuer = rlusdIssuer(preset.key);

      const [read, line, vouchers] = await Promise.all([
        readChannels(client, wallet.address),
        issuer ? readRlusdLine(client, wallet.address, issuer) : Promise.resolve(null),
        readVouchers(client, wallet.address),
        // The shop's Tickets sign channel claims for others to carry, at a fee chosen from the base fee.
        readTickets(client, wallet.address),
        refreshBaseFee(client),
      ]);

      // A claim someone carried, or this device settled, shows as the channel's ledger balance.
      const channels = new Map(read.map((item) => [item.channelId, item]));

      for (const claim of savedClaims) {
        const channel = channels.get(claim.channelId);

        if (channel && BigInt(channel.balance) >= BigInt(claim.amountDrops)) {
          removeSavedClaim(claim.channelId);
        }
      }

      saveReceiveAssets({
        activated: true,
        mpts: vouchers.map((item) => item.id),
        rlusd: line !== null && !line.deepFrozen,
      });
    } catch {
      // Offline or flaky signal: keep the last cached capabilities.
    }
  });

  useEffect(() => {
    void refreshAccount();
  }, [online, preset.key, wallet?.address, settledCount]);

  if (!wallet) {
    return (
      <Section title={<fbt desc="Receive: page heading">Receive</fbt>}>
        <WalletRequired>
          <fbt desc="Receive: wallet required">Create a wallet to get an address.</fbt>
        </WalletRequired>
      </Section>
    );
  }

  const issuer = rlusdIssuer(preset.key);
  const incomingChannels = channels.filter((item) => item.destination === wallet.address);

  const receive = (blob: string) => {
    if (isClaimQr(blob)) {
      const claim = checkChannelClaim(blob, {
        channels: incomingChannels,
        me: wallet.address,
        saved: savedClaims,
      });

      if (claim.ok) {
        upsertSavedClaim({
          account: claim.account,
          amountDrops: String(claim.amountDrops),
          channelId: claim.channelId,
          deltaDrops: String(claim.deltaDrops),
          publicKey: claim.publicKey,
          receivedAt: Date.now(),
          signature: claim.signature,
        });
      }

      setLast(null);
      setError(null);
      setLastClaim(claim);

      return;
    }

    const check = checkOfflinePayment(blob.toUpperCase(), {
      allowedMpts: receiveAssets.mpts,
      allowedRlusdIssuer: receiveAssets.rlusd ? issuer : null,
      channels,
      known: outbox.map((entry) => entry.hash),
      me: wallet.address,
      usedTickets: outboxTicketKeys(outbox),
    });

    if (check.ok) {
      try {
        // Queuing also starts the flush (`useOutboxFlush`), so with signal it settles right away.
        const entry: OutboxEntry = {
          blob: blob.toUpperCase(),
          drops: String(check.drops),
          from: check.from,
          hash: check.hash,
          receivedAt: Date.now(),
          status: 'queued',
          ticket: check.ticket,
        };

        if (check.kind === 'payment' && check.asset) {
          entry.asset = check.asset;
        }

        addToOutbox(entry);
      } catch (error_) {
        // Not stored means not pending: say so instead of showing an accepted payment.
        setLast(null);
        setLastClaim(null);
        setError(error_ instanceof Error ? error_.message : String(error_));

        return;
      }
    }

    setError(null);
    setLastClaim(null);
    setLast(check);
  };

  const settleClaim = (claim: SavedClaimRow) =>
    runClaim(async () => {
      const result = await send(
        paymentChannelClaimTx({
          account: wallet.address,
          amountDrops: BigInt(claim.amountDrops),
          channelId: claim.channelId,
          publicKey: claim.publicKey,
          signature: claim.signature,
        }),
      );
      removeSavedClaim(claim.channelId);
      setLastClaim(null);
      setSettledHash(result.hash);
      await readChannels(client, wallet.address);
    });

  const relayClaim = (claim: SavedClaimRow) =>
    runClaim(() =>
      withTicketLock(async () => {
        const ticket = cachedTickets()[0];

        if (ticket === undefined) {
          return;
        }

        const { hash, tx_blob } = await withWallet((signer) =>
          signer.sign(
            buildOfflineChannelClaim({
              account: wallet.address,
              amountDrops: BigInt(claim.amountDrops),
              channelId: claim.channelId,
              fee,
              publicKey: claim.publicKey,
              signature: claim.signature,
              ticket,
            }),
          ),
        );

        // Queued here too, so this device sends it if it reaches signal first; the Ticket is burnt either way.
        queueSigned({
          blob: tx_blob,
          drops: '0',
          from: wallet.address,
          hash,
          receivedAt: Date.now(),
          status: 'queued',
          ticket,
        });
        setRelayBlob(tx_blob);
      }),
    );

  const requested = parseXrp(amount);
  const lastEntry = last?.ok ? outbox.find((entry) => entry.hash === last.hash) : undefined;

  return (
    <Section title={<fbt desc="Receive: page heading">Receive</fbt>}>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title={<fbt desc="Receive: address heading">Your address</fbt>}>
          <XrpInput
            label={fbs('Amount to ask for (optional)', 'Receive: amount to put in the QR')}
            onChange={setAmount}
            placeholder={fbs('Amount to ask for (optional)', 'Receive: amount to put in the QR')}
            value={amount}
          />
          <QrCode
            label={fbs('Your address QR code', 'Receive: QR alt')}
            text={paymentRequestUri(
              wallet.address,
              requested !== null && requested > 0n ? requested : null,
            )}
          />
          <CopyText text={wallet.address} />
          {receiveAssets.activated === false ? (
            <div className="alert alert-soft text-sm alert-warning" role="status">
              <fbt desc="Receive: warning when the wallet is not ready to use yet; the first payment must be at least 1 XRP">
                This wallet is not ready to use yet. Ask for the first payment to be at least 1 XRP.
                Under 1 XRP it does not arrive, and the payer loses one of their “payments without
                signal”.
              </fbt>
            </div>
          ) : null}
        </Card>
        <Card title={<fbt desc="Receive: scan heading">Scan a signed payment</fbt>}>
          <QrScanner onScan={receive} />
          <ScanResult check={last} claim={lastClaim} entry={lastEntry} />
          <ErrorText error={error} />
        </Card>
      </div>
      {savedClaims.length > 0 || incomingChannels.length > 0 || settledHash ? (
        <SavedClaims
          claims={savedClaims}
          error={claimError}
          fee={<OfflineFeeSelect fee={fee} setFee={setFee} />}
          incomingCount={incomingChannels.length}
          onRelay={relayClaim}
          onSettle={settleClaim}
          online={online}
          pending={claimPending}
          relayBlob={relayBlob}
          settledHash={settledHash}
          tickets={tickets.length}
        />
      ) : null}
      <Card title={<fbt desc="Receive: outbox heading">Payments waiting to settle</fbt>}>
        <Outbox entries={outbox} me={wallet.address} />
      </Card>
    </Section>
  );
}
