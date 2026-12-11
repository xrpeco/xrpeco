import { Link, useRouter } from '@void/react';
import { fbs } from 'fbtee';
import { useRef, useState } from 'react';
import { paymentUri, xamanLink } from '../../directory/curated.ts';
import type { BookCampaign, Crane } from '../../hanko/hanko.ts';
import useTask from '../../lib/useTask.ts';
import { faucetActivation } from '../../ui/balanceView.ts';
import { Button, buttonClasses } from '../../ui/Button.tsx';
import CopyText from '../../ui/CopyText.tsx';
import ErrorText from '../../ui/ErrorText.tsx';
import Faucet from '../../ui/Faucet.tsx';
import IrreversibleNote from '../../ui/IrreversibleNote.tsx';
import QrCode from '../../ui/QrCode.tsx';
import { readAccount, spendable } from '../../xrpl/account.ts';
import { compareDecimal } from '../../xrpl/decimal.ts';
import { RLUSD_CURRENCY } from '../../xrpl/escrow.ts';
import { giftPayment } from '../../xrpl/gift.ts';
import type { Flow } from '../../xrpl/ledger.ts';
import type { GiftPurpose } from '../../xrpl/meaning.ts';
import { formatXrp, useClient, useNetwork } from '../../xrpl/network.ts';
import { formatMicro, readRlusdLine, rlusdGiftPayment, rlusdIssuer } from '../../xrpl/rlusd.ts';
import { type Conversion, quotePayment } from '../../xrpl/rlusdQuote.ts';
import { useSend } from '../../xrpl/send.ts';
import { type Asset, assetKey, assetName, type HeldToken, heldTokens } from '../../xrpl/tokens.ts';
import useLedger from '../../xrpl/useLedger.ts';
import { useWallet } from '../../xrpl/walletStore.ts';
import {
  donationPlan,
  type DonationPlan,
  giftSubmission,
  quoteTarget,
  type Target,
} from '../donation.ts';
import AcceptRlusd from './AcceptRlusd.tsx';
import DonateAmount from './DonateAmount.tsx';
import DonateCurrency, { type PayOption } from './DonateCurrency.tsx';
import DonateDetails from './DonateDetails.tsx';
import DonateResult from './DonateResult.tsx';

// Both links mean the main ledger: neither format can name a test network, and opened from a testnet box they would
// send real XRP to an account that only holds test money.
const WalletLinks = ({ account }: { account: string }) => {
  const box = { address: account, requireTag: false };

  return useNetwork().key === 'xrpl:mainnet' ? (
    <>
      <span className="text-xs text-base-content/70">
        <fbt desc="Donate: note above the links that open another wallet app, which always pay on the main network">
          Mainnet: these links send real XRP.
        </fbt>
      </span>
      <a className="link" href={paymentUri(box)}>
        <fbt desc="Donate: link opening the box address in any XRPL wallet app">
          Open in an XRPL wallet
        </fbt>
      </a>
      <a className="link" href={xamanLink(box)} rel="noreferrer" target="_blank">
        <fbt desc="Donate: link opening the box address in the Xaman wallet">Open in Xaman</fbt>
      </a>
    </>
  ) : null;
};

const OtherWallet = ({ account }: { account: string }) => (
  <details className="text-sm">
    <summary className="cursor-pointer text-base-content/75 transition-colors hover:text-base-content">
      <fbt desc="Donate: disclosure with the box address and QR for other wallets">
        Pay from another wallet
      </fbt>
    </summary>
    <div className="flex w-56 max-w-full flex-col gap-2 pt-3">
      <WalletLinks account={account} />
      <QrCode label={fbs('Donation address QR code', 'Donate: QR alt')} text={account} />
      <CopyText text={account} />
    </div>
  </details>
);

const NoWallet = ({ account }: { account: string }) => {
  const { path, url } = useRouter();

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-base-content/70">
        <fbt desc="Donate: no wallet">
          Create a wallet on this device to give in two taps, or pay from any XRPL wallet.
        </fbt>
      </p>
      {/* /wallet sends them back to this box once the backup is written down (pages/wallet.tsx). */}
      <Link
        className={buttonClasses({ className: 'w-full' })}
        href={`/wallet?next=${encodeURIComponent(`${path}${url.search}`)}`}
      >
        <fbt desc="Donate: create wallet link">Create a wallet</fbt>
      </Link>
      <OtherWallet account={account} />
    </div>
  );
};

// The ledger refuses a payment to oneself; the organizer here needs the address to share, not a form.
const OwnBox = ({ account, issuer }: { account: string; issuer: string | null }) => (
  <div className="flex flex-col gap-3">
    <p className="text-sm text-base-content/70">
      <fbt desc="Donate: the visitor's own wallet is this box">
        This box pays into your own wallet, so you cannot donate to it from this wallet. Share this
        address or QR code to collect donations.
      </fbt>
    </p>
    <div className="flex w-56 max-w-full flex-col gap-2">
      <QrCode label={fbs('Donation address QR code', 'Donate: QR alt')} text={account} />
      <CopyText text={account} />
    </div>
    {issuer ? <AcceptRlusd account={account} issuer={issuer} /> : null}
  </div>
);

const DonateSubmit = ({
  disabled,
  pending,
  plan,
}: {
  disabled: boolean;
  pending: boolean;
  plan: DonationPlan;
}) => (
  <Button className="w-full" disabled={disabled} type="submit">
    {pending ? <span aria-hidden className="loading loading-xs loading-spinner" /> : null}
    {plan.rlusd ? (
      plan.micro ? (
        <fbt desc="Donate: submit with the chosen RLUSD amount">
          Donate <fbt:param name="rlusd">{formatMicro(plan.micro)}</fbt:param> RLUSD
        </fbt>
      ) : (
        <fbt desc="Donate: submit">Donate</fbt>
      )
    ) : plan.drops ? (
      <fbt desc="Donate: submit with the chosen amount">
        Donate <fbt:param name="xrp">{formatXrp(plan.drops)}</fbt:param> XRP
      </fbt>
    ) : (
      <fbt desc="Donate: submit">Donate</fbt>
    )}
  </Button>
);

// Official RLUSD is named once; any other token shows its issuer, since anyone can issue a token named RLUSD.
const assetLabel = (asset: Asset, issuer: string | null): string => {
  if (!('issuer' in asset)) {
    return 'XRP';
  }

  if (asset.currency === RLUSD_CURRENCY && asset.issuer === issuer) {
    return 'RLUSD';
  }

  return `${assetName(asset)} (${asset.issuer.slice(0, 8)}…)`;
};

// The amount the ledger must deliver: drops for XRP, an issued amount for RLUSD (null without the official issuer).
const destinationOf = (target: { amount: bigint; currency: Target }, issuer: string | null) => {
  if (target.currency === 'XRP') {
    return target.amount.toString();
  }

  return issuer === null
    ? null
    : { currency: RLUSD_CURRENCY, issuer, value: formatMicro(target.amount) };
};

// A converted payment carries the ledger's price: SendMax caps what the donor spends and Paths is the route found.
// Built on the plain builders so their signature stays as it is; a plain payment gets neither field.
const withRoute = <T extends object>(tx: T, conversion: Conversion | null) => {
  if (conversion === null) {
    return tx;
  }

  const routed = { ...tx, SendMax: conversion.sendMax };

  return conversion.paths ? { ...routed, Paths: conversion.paths } : routed;
};

// `gifts` are the box's loaded gifts; the visitor's own among them fill the hanko stamp shown after a gift.
export default function DonateForm({
  campaign,
  gifts,
  onDonated,
}: {
  campaign: BookCampaign;
  gifts: ReadonlyArray<Flow>;
  onDonated: () => void;
}) {
  const wallet = useWallet();
  const client = useClient();
  const issuer = rlusdIssuer(useNetwork().key);
  const { send } = useSend();
  const { error, pending, run } = useTask();
  const [amount, setAmount] = useState('');
  const [message, setMessage] = useState('');
  const [purpose, setPurpose] = useState<GiftPurpose>('general');
  // One per donation attempt, so the ledger can tell a repeated copy of this gift from a second gift.
  const nonce = useRef<string | null>(null);
  const [donated, setDonated] = useState<Crane | null>(null);
  const [currency, setCurrency] = useState<Target>('XRP');
  // The asset the donor spends. Anything but the box's own asset is converted on the ledger in the same payment.
  const [payWith, setPayWith] = useState<Asset>({ currency: 'XRP' });
  // An RLUSD gift has no hanko crane (the stamp book counts XRP), so it only keeps its receipt.
  const [rlusdReceipt, setRlusdReceipt] = useState<string | null>(null);
  // Set when the price moved past the maximum on screen before the send; nothing was sent.
  const [moved, setMoved] = useState(false);

  const mine = useLedger(
    wallet ? () => readAccount(client, wallet.address) : null,
    wallet?.address ?? '',
  );

  // RLUSD needs a trust line on both ends: the box's (its organizer opens it) and the donor's own.
  const boxLine = useLedger(
    issuer ? () => readRlusdLine(client, campaign.account, issuer) : null,
    `${campaign.account}:${issuer}`,
  );

  const myLine = useLedger(
    issuer && wallet ? () => readRlusdLine(client, wallet.address, issuer) : null,
    `${wallet?.address ?? ''}:${issuer}`,
  );

  // Every trust line the donor holds: the balance of a token they pay with.
  const tokens = useLedger(
    wallet ? () => heldTokens(client, wallet.address) : null,
    wallet?.address ?? '',
  );

  const boxLineData = boxLine.status === 'ready' ? boxLine.data : undefined;
  const target = quoteTarget({ amount, boxLine: boxLineData, currency, issuer, payWith });
  const destinationAmount = target && destinationOf(target, issuer);

  // Re-read on every change of amount, asset or box line; the send re-quotes again before signing.
  const quote = useLedger(
    destinationAmount && wallet
      ? () =>
          quotePayment(client, {
            destination: campaign.account,
            destinationAmount,
            source: wallet.address,
            sourceAsset: payWith,
          })
      : null,
    `${wallet?.address ?? ''}:${assetKey(payWith)}:${JSON.stringify(destinationAmount)}`,
  );

  const heldBalance =
    tokens.status === 'ready'
      ? (tokens.data.find((token) => assetKey(token) === assetKey(payWith))?.balance ?? {
          digits: 0n,
          scale: 0,
        })
      : null;

  const plan = donationPlan({
    amount,
    available: mine.status === 'ready' ? spendable(mine.data) : null,
    balance: heldBalance,
    boxLine: boxLineData,
    currency,
    donorLine: myLine.status === 'ready' ? myLine.data : undefined,
    issuer,
    payWith,
    quote: quote.status === 'ready' ? quote.data : undefined,
  });

  if (!wallet) {
    return <NoWallet account={campaign.account} />;
  }

  if (wallet.address === campaign.account) {
    return <OwnBox account={campaign.account} issuer={issuer} />;
  }

  // Official RLUSD first when the network has one; the donor's other tokens follow, each labelled with its issuer.
  const assets: Array<Asset> = [
    { currency: 'XRP' },
    ...(issuer ? [{ currency: RLUSD_CURRENCY, issuer }] : []),
    ...(tokens.status === 'ready'
      ? tokens.data.filter(
          (token: HeldToken) => !(token.currency === RLUSD_CURRENCY && token.issuer === issuer),
        )
      : []),
  ];
  const options: Array<PayOption> = assets.map((asset) => ({
    asset,
    label: assetLabel(asset, issuer),
  }));

  return (
    <div className="flex flex-col gap-4">
      <DonateResult
        campaign={campaign}
        donated={donated}
        donor={wallet.address}
        gifts={gifts}
        rlusdReceipt={rlusdReceipt}
      />
      {/* A wallet made on the way here is empty: on testnet it can be filled without leaving the box. */}
      <Faucet activation={faucetActivation(mine)} address={wallet.address} onFunded={mine.reload} />
      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          run(async () => {
            setMoved(false);

            // Re-quote before signing. The SendMax signed is the fresher price, but never above the maximum on screen:
            // if the route is gone or the price rose past it, nothing is sent.
            const fresh =
              plan.converted && destinationAmount
                ? await quotePayment(client, {
                    destination: campaign.account,
                    destinationAmount,
                    source: wallet.address,
                    sourceAsset: payWith,
                  })
                : plan.conversion;

            if (
              plan.conversion &&
              (fresh === null || compareDecimal(fresh.max, plan.conversion.max) > 0)
            ) {
              setMoved(true);

              return;
            }

            const submission = giftSubmission({ ...plan, conversion: fresh }, issuer);

            if (!submission) {
              return;
            }

            if (submission.kind === 'rlusd') {
              const result = await send(
                withRoute(
                  rlusdGiftPayment({
                    account: wallet.address,
                    box: campaign.id,
                    destination: campaign.account,
                    issuer: submission.issuer,
                    message,
                    nonce: nonce.current ?? (nonce.current = crypto.randomUUID()),
                    purpose,
                    value: formatMicro(submission.micro),
                  }),
                  submission.conversion,
                ),
              );

              setDonated(null);
              setRlusdReceipt(result.hash);
              setAmount('');
              setMessage('');
              nonce.current = null;
              mine.reload();
              myLine.reload();
              tokens.reload();
              onDonated();

              return;
            }

            const payment = withRoute(
              giftPayment({
                account: wallet.address,
                box: campaign.id,
                destination: campaign.account,
                drops: submission.drops,
                message,
                nonce: nonce.current ?? (nonce.current = crypto.randomUUID()),
                purpose,
              }),
              submission.conversion,
            );

            setDonated(null);
            setRlusdReceipt(null);
            const result = await send(payment);
            setDonated({ date: Date.now(), drops: submission.drops, hash: result.hash });
            setAmount('');
            setMessage('');
            nonce.current = null;
            mine.reload();
            myLine.reload();
            tokens.reload();
            onDonated();
          });
        }}
      >
        <DonateCurrency
          amount={amount}
          currency={currency}
          hasRlusd={issuer !== null}
          options={options}
          payWith={payWith}
          plan={plan}
          setCurrency={setCurrency}
          setPayWith={setPayWith}
        />
        <DonateAmount
          amount={amount}
          currency={currency}
          payWith={payWith}
          plan={plan}
          setAmount={setAmount}
        />
        <DonateDetails
          message={message}
          purpose={purpose}
          setMessage={setMessage}
          setPurpose={setPurpose}
        />
        {plan.boxFull ? (
          <p className="text-sm text-error" role="alert">
            <fbt desc="Donate: the box's RLUSD trust line cannot take this much">
              This box&apos;s RLUSD trust line has no room for that much.
            </fbt>
          </p>
        ) : null}
        {moved ? (
          <p className="text-sm text-error" role="alert">
            <fbt desc="Donate: the price moved past the shown maximum before the send, nothing was sent">
              The price moved past the maximum shown, or no route is open now. Nothing was sent;
              check the new price and donate again.
            </fbt>
          </p>
        ) : null}
        <IrreversibleNote />
        <DonateSubmit
          disabled={pending || plan.tooMuch || plan.boxFull || plan.sendBlocked}
          pending={pending}
          plan={plan}
        />
        <ErrorText error={error} />
      </form>
      <OtherWallet account={campaign.account} />
    </div>
  );
}
