import { fbs } from 'fbtee';
import { useStored } from '../src/lib/storage.ts';
import { Button } from '../src/ui/Button.tsx';
import Card from '../src/ui/Card.tsx';
import { ChannelCard } from '../src/ui/ChannelCard.tsx';
import ErrorText from '../src/ui/ErrorText.tsx';
import IrreversibleNote from '../src/ui/IrreversibleNote.tsx';
import OfflineFeeSelect from '../src/ui/OfflineFeeSelect.tsx';
import PayAmountFields from '../src/ui/PayAmountFields.tsx';
import { Prepare, StepLabel } from '../src/ui/PayPrepare.tsx';
import QrCode from '../src/ui/QrCode.tsx';
import QrScanner from '../src/ui/QrScanner.tsx';
import Section from '../src/ui/Section.tsx';
import usePayForm from '../src/ui/usePayForm.ts';
import WalletRequired from '../src/ui/WalletRequired.tsx';
import { ticketsAtom } from '../src/xrpl/offline.ts';
import { parseXrplAddress } from '../src/xrpl/schemas.ts';
import { useWallet, type StoredWallet } from '../src/xrpl/walletStore.ts';

// The QR the sender shows after signing, with what is still left to pay offline.
const PayHandoff = ({
  signed,
  remaining,
  onDone,
}: {
  signed: { blob: string; label: string };
  remaining: number;
  onDone: () => void;
}) => (
  <Card
    title={
      <fbt desc="Pay: show code heading">
        Show this to the receiver: <fbt:param name="amount">{signed.label}</fbt:param>
      </fbt>
    }
  >
    <QrCode label={fbs('Signed payment QR code', 'Pay: QR alt')} text={signed.blob} />
    <ol className="steps steps-vertical text-sm">
      <li className="step text-left">
        <fbt desc="Pay handoff step 1: the receiver scans the QR">
          The receiver scans this code on the Receive page of their app.
        </fbt>
      </li>
      <li className="step text-left">
        <fbt desc="Pay handoff step 2: it shows as pending without signal">
          Until one of you has signal, it shows as Pending. That is normal.
        </fbt>
      </li>
      <li className="step text-left">
        <fbt desc="Pay handoff step 3: it is sent once one of them has signal with the app open, and may bounce">
          It is sent when one of you has signal again with this app open. If your balance or this
          offline payment was already used, it bounces and shows as Bounced.
        </fbt>
      </li>
    </ol>
    <p className="text-sm text-base-content/80">
      <fbt desc="Pay handoff: offline payments still left after this one">
        Payments you can still make without signal: <fbt:param name="count">{remaining}</fbt:param>
      </fbt>
    </p>
    <p className="text-sm text-base-content/80">
      <fbt desc="Pay handoff: the same code can be shown again from the Wallet page after closing this">
        Closed this too soon? Show the same code again with “Show QR” under “Waiting to be sent” on
        the Wallet page. Do not make a new payment for it.
      </fbt>
    </p>
    <Button onClick={onDone} variant="outline">
      <fbt desc="Pay: done button after the receiver scanned the code">Done, they scanned it</fbt>
    </Button>
  </Card>
);

// What one batch locks on the ledger: each Ticket is an owned object holding one owner reserve until it is used.
const PayForm = ({ tickets, wallet }: { tickets: Array<number>; wallet: StoredWallet }) => {
  const {
    error,
    pending,
    submit,
    destination,
    setDestination,
    assetChoice,
    setAssetChoice,
    amount,
    setAmount,
    signed,
    setSigned,
    payAssets,
    drops,
    budget,
    assetLeft,
    leftAmount,
    amountValid,
    signBlock,
    parsedDestination,
    wrongNetwork,
    validDestination,
    refusal,
    fee,
    setFee,
  } = usePayForm({ tickets, wallet });

  if (signed) {
    return <PayHandoff onDone={() => setSigned(null)} remaining={tickets.length} signed={signed} />;
  }

  const ticket = tickets[0];

  return (
    <Card title={<fbt desc="Pay: heading">Pay without signal</fbt>}>
      {ticket === undefined ? (
        <div className="alert alert-soft text-sm alert-warning" role="alert">
          <fbt desc="Pay: cannot pay offline because none are left">
            No offline payments left. While you have signal, add more under “Get ready for no
            signal”.
          </fbt>
        </div>
      ) : null}
      <StepLabel n={1}>
        <fbt desc="Pay step 1: choose the receiver">Scan the receiver’s code</fbt>
      </StepLabel>
      {parsedDestination && validDestination ? (
        <div className="flex flex-wrap items-center gap-2">
          <p className="min-w-0 font-mono text-sm break-all">{parsedDestination.address}</p>
          {parsedDestination.tag !== null ? (
            <span className="badge h-auto badge-soft badge-sm whitespace-normal">
              <fbt desc="Pay: the destination tag the scanned code carries, and what it is">
                Destination tag <fbt:param name="tag">{parsedDestination.tag}</fbt:param> (tells the
                receiver which account or purpose to credit)
              </fbt>
            </span>
          ) : null}
          <Button onClick={() => void setDestination('')} size="sm" variant="ghost">
            <fbt desc="Pay: button to pick a different receiver">Change</fbt>
          </Button>
        </div>
      ) : (
        <>
          <QrScanner
            onScan={(scanned) => {
              const parsed = parseXrplAddress(scanned);

              if (parsed?.amount && !amount) {
                setAmount(parsed.amount);
              }

              void setDestination(scanned);
            }}
          />
          {/* A scan that is not an address (or is this wallet) would otherwise leave the scanner looking unchanged. */}
          {destination ? (
            <div className="alert alert-soft text-sm alert-error" role="alert">
              {parsedDestination?.address === wallet.address ? (
                <fbt desc="Pay: scanned receiver is this wallet">This is your own address.</fbt>
              ) : wrongNetwork ? (
                <fbt desc="Pay: X-Address belongs to a different XRPL network">
                  This X-Address is for a different network.
                </fbt>
              ) : (
                <fbt desc="Pay: scanned receiver is not an address">
                  Not a valid XRP Ledger address (starts with r).
                </fbt>
              )}
            </div>
          ) : null}
        </>
      )}
      {refusal ? (
        <div className="alert alert-soft text-sm alert-error" role="alert">
          {refusal === 'testnet' ? (
            <fbt desc="Pay: a listed main-ledger account cannot be paid from the test network">
              This account is on the main XRP Ledger, and this app runs on the test network. Give
              from your own wallet instead: the directory has the link.
            </fbt>
          ) : (
            <fbt desc="Pay: a listed account needs its destination tag">
              This account needs its destination tag, or the gift does not reach them. Open it from
              the directory, which fills the tag in.
            </fbt>
          )}
        </div>
      ) : null}
      <form
        className="contents"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <StepLabel n={2}>
          <fbt desc="Pay step 2: enter the amount">Enter the amount</fbt>
        </StepLabel>
        <PayAmountFields
          amount={amount}
          assetChoice={assetChoice}
          assetLeft={assetLeft}
          budget={budget}
          drops={drops}
          leftAmount={leftAmount}
          payAssets={payAssets}
          setAmount={setAmount}
          setAssetChoice={setAssetChoice}
        />
        <OfflineFeeSelect fee={fee} setFee={setFee} />
        <StepLabel n={3}>
          <fbt desc="Pay step 3: confirm with the passkey (the device may ask for fingerprint, face or PIN), then show the QR code">
            Confirm with your passkey, then show the code
          </fbt>
        </StepLabel>
        <IrreversibleNote />
        <Button
          disabled={
            pending ||
            !validDestination ||
            refusal !== null ||
            !amountValid ||
            signBlock !== null ||
            ticket === undefined
          }
          type="submit"
        >
          <fbt desc="Pay: button that asks for the passkey (the device may ask for fingerprint, face or PIN) and then shows the payment QR">
            Confirm with your passkey and show the QR
          </fbt>
        </Button>
        {signBlock === 'cap' ? (
          <p className="text-sm text-error">
            <fbt desc="Pay: reason sign button is disabled when over per-payment limit">
              Amount exceeds the per-payment offline limit.
            </fbt>
          </p>
        ) : signBlock === 'budget' ? (
          <p className="text-sm text-error">
            <fbt desc="Pay: reason sign button is disabled when over offline XRP budget">
              Not enough spendable XRP left for this amount and fee.
            </fbt>
          </p>
        ) : signBlock === 'asset' ? (
          <p className="text-sm text-error">
            <fbt desc="Pay: reason the button is disabled when over the offline RLUSD or voucher balance">
              Not enough of this kind of money left for this amount.
            </fbt>
          </p>
        ) : null}
      </form>
      <ErrorText error={error} />
    </Card>
  );
};

export default function PayPage() {
  const wallet = useWallet();
  const tickets = useStored(ticketsAtom);

  return (
    <Section title={<fbt desc="Pay: page heading">Pay</fbt>}>
      <ul className="steps steps-vertical w-full sm:steps-horizontal">
        <li className={wallet ? 'step step-primary' : 'step'}>
          <fbt desc="Pay steps: create a wallet">Create a wallet</fbt>
        </li>
        <li className={wallet && tickets.length > 0 ? 'step step-primary' : 'step'}>
          <fbt desc="Pay steps: reserve tickets while online">Get ready while online</fbt>
        </li>
        <li className="step">
          <fbt desc="Pay steps: confirm with the passkey (the device may ask for fingerprint, face or PIN) and show the QR code">
            Confirm with your passkey, then show the QR
          </fbt>
        </li>
        <li className="step">
          <fbt desc="Pay steps: whoever has signal first with the app open sends it to the ledger">
            Sent when either of you has signal with the app open
          </fbt>
        </li>
      </ul>
      {wallet ? (
        <>
          <div className="grid gap-6 lg:grid-cols-2">
            <Prepare tickets={tickets} wallet={wallet} />
            <div className={tickets.length > 0 ? 'min-w-0 max-lg:order-first' : 'min-w-0'}>
              <PayForm tickets={tickets} wallet={wallet} />
            </div>
          </div>
          <ChannelCard wallet={wallet} />
        </>
      ) : (
        <WalletRequired>
          <fbt desc="Pay: wallet required">Create a wallet before paying.</fbt>
        </WalletRequired>
      )}
    </Section>
  );
}
