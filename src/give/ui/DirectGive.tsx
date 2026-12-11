import { fbs } from 'fbtee';
import { ExternalLink } from 'lucide-react';
import { useState } from 'react';
import { NETWORK_PRESETS } from 'xrp-dev/client';
import {
  type CuratedEntry,
  DIRECT_GIVE,
  directPayment,
  paymentUri,
  xamanLink,
  type XrpDestination,
} from '../../directory/curated.ts';
import useTask from '../../lib/useTask.ts';
import { Button } from '../../ui/Button.tsx';
import Card from '../../ui/Card.tsx';
import CopyText from '../../ui/CopyText.tsx';
import ErrorText from '../../ui/ErrorText.tsx';
import IrreversibleNote from '../../ui/IrreversibleNote.tsx';
import QrCode from '../../ui/QrCode.tsx';
import XrpInput from '../../ui/XrpInput.tsx';
import {
  explorerAccount,
  explorerTx,
  isMainnet,
  parseXrp,
  useNetwork,
} from '../../xrpl/network.ts';
import { useSend } from '../../xrpl/send.ts';
import { useWallet } from '../../xrpl/walletStore.ts';

const MAINNET = NETWORK_PRESETS['xrpl:mainnet'];

// Only on a mainnet build: on the test network a payment here would never reach the real account.
const SendHere = ({ xrp }: { xrp: XrpDestination }) => {
  const wallet = useWallet();
  const { send } = useSend();
  const { error, pending, run } = useTask();
  const [amount, setAmount] = useState('');
  const [hash, setHash] = useState<string | null>(null);
  const drops = parseXrp(amount);

  if (!wallet) {
    return null;
  }

  return (
    <div className="flex flex-col gap-2">
      <IrreversibleNote />
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          run(async () => {
            if (!drops) {
              return;
            }

            const result = await send(directPayment({ account: wallet.address, drops, xrp }));
            setHash(result.hash);
            setAmount('');
          });
        }}
      >
        <XrpInput
          className="w-full sm:w-40"
          label={fbs('Amount in XRP', 'Direct give: amount label')}
          onChange={setAmount}
          placeholder="1"
          value={amount}
        />
        <Button disabled={pending || !drops} type="submit">
          <fbt desc="Direct give: send button">Give</fbt>
        </Button>
      </form>
      {hash ? (
        <a
          className="link text-sm"
          href={explorerTx(MAINNET, hash)}
          rel="noreferrer"
          target="_blank"
        >
          <fbt desc="Direct give: sent, link to the payment on a public ledger website (explorer)">
            Sent. See it on the public ledger site
          </fbt>
        </a>
      ) : null}
      <ErrorText error={error} />
    </div>
  );
};

const Row = ({ entry, xrp }: { entry: CuratedEntry; xrp: XrpDestination }) => {
  const mainnet = isMainnet(useNetwork());
  const uri = paymentUri(xrp);

  return (
    <li className="list-row">
      <div className="list-col-grow flex min-w-0 flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold">{entry.name}</span>
          <span className="badge badge-sm">{entry.country}</span>
        </div>
        <p className="text-sm text-base-content/70">{entry.description}</p>
        {xrp.tag === undefined ? null : (
          <p className="text-sm font-semibold">
            <fbt desc="Direct give: the destination tag this account requires, and what a destination tag is">
              Destination tag (required): <fbt:param name="tag">{xrp.tag}</fbt:param>. This number
              tells the receiver which account or purpose to credit. Without it, the gift may not
              reach them.
            </fbt>
          </p>
        )}
        <CopyText label={fbs('Address and tag', 'Direct give: copy field label')} text={uri} />
        <p className="text-xs text-base-content/70">
          {xrp.requireTag ? (
            <fbt desc="Direct give: what the main ledger said about a tag-requiring account">
              Checked on the main XRP Ledger (ledger{' '}
              <fbt:param name="ledger">{xrp.checkedLedger}</fbt:param>): the account exists and
              refuses payments without a destination tag.
            </fbt>
          ) : (
            <fbt desc="Direct give: what the main ledger said about the account">
              Checked on the main XRP Ledger (ledger{' '}
              <fbt:param name="ledger">{xrp.checkedLedger}</fbt:param>): the account exists.
            </fbt>
          )}
        </p>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          <a className="link" href={uri}>
            <fbt desc="Direct give: open the payment in the visitor's own wallet app">
              Open in your wallet
            </fbt>
          </a>
          <a className="link" href={xamanLink(xrp)} rel="noreferrer" target="_blank">
            <fbt desc="Direct give: open the payment request in the Xaman wallet">
              Open in Xaman
            </fbt>
          </a>
          <a
            className="link"
            href={explorerAccount(MAINNET, xrp.address)}
            rel="noreferrer"
            target="_blank"
          >
            <fbt desc="Direct give: link to the account on the main ledger's public website (explorer)">
              Public ledger site
            </fbt>
          </a>
          <a
            className="inline-flex link items-center gap-1"
            href={entry.source}
            rel="noreferrer"
            target="_blank"
          >
            <ExternalLink aria-hidden className="size-3" />
            <fbt desc="Direct give: source link">
              Source (checked <fbt:param name="date">{entry.checkedAt}</fbt:param>)
            </fbt>
          </a>
        </div>
        <details className="text-sm">
          <summary className="cursor-pointer text-base-content/70">
            <fbt desc="Direct give: disclosure with the payment QR code">QR code</fbt>
          </summary>
          <div className="w-56 max-w-full pt-3">
            <QrCode label={fbs('Payment QR code', 'Direct give: QR alt')} text={uri} />
          </div>
        </details>
        {mainnet ? <SendHere xrp={xrp} /> : null}
      </div>
    </li>
  );
};

export default function DirectGive() {
  const mainnet = isMainnet(useNetwork());

  return (
    <Card title={<fbt desc="Direct give: heading">Give XRP directly</fbt>}>
      <p className="text-sm text-base-content/70">
        <fbt desc="Direct give: what these are and what xrpeco does not do">
          Accounts on the main XRP Ledger, copied from each one&apos;s own page and checked on the
          ledger on the date shown. A gift goes straight to them, not through xrpeco, and xrpeco
          does not endorse them.
        </fbt>
      </p>
      {mainnet ? null : (
        <div className="alert alert-soft text-sm alert-info" role="note">
          <fbt desc="Direct give: why this test-network app cannot send to these accounts">
            This app runs on the XRP Ledger test network, so it cannot send real XRP. Give from your
            own wallet: open the payment there, scan the QR code, or copy the address and tag.
          </fbt>
        </div>
      )}
      <ul className="list -mx-4">
        {DIRECT_GIVE.map((entry) => (
          <Row entry={entry} key={entry.xrp.address} xrp={entry.xrp} />
        ))}
      </ul>
    </Card>
  );
}
