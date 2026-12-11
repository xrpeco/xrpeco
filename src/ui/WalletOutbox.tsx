import { fbs } from 'fbtee';
import { useState } from 'react';
import { useStored } from '../lib/storage.ts';
import useOnline from '../lib/useOnline.ts';
import useTask from '../lib/useTask.ts';
import { explorerTx, formatXrp, useClient, useNetwork } from '../xrpl/network.ts';
import { flushOutbox, outboxAtom, removeFromOutbox } from '../xrpl/offline.ts';
import { Button } from './Button.tsx';
import ErrorText from './ErrorText.tsx';
import OutboxStatus from './OutboxStatus.tsx';
import { voucherCount } from './payAsset.ts';
import QrCode from './QrCode.tsx';

/** Signed offline payments and relayed relief claims this device still owes the ledger, or that bounced. */
export default function WalletOutbox({ address }: { address: string }) {
  const client = useClient();
  const preset = useNetwork();
  const { error, pending, run } = useTask();
  const online = useOnline();
  const outbox = useStored(outboxAtom);
  // The payment's own signed code, so a QR closed too soon on /pay can be shown again instead of signing a second one.
  const [shown, setShown] = useState<string | null>(null);

  const open = outbox.flatMap((entry) => (entry.status === 'settled' ? [] : [entry]));

  if (open.length === 0) {
    return null;
  }

  const waiting = open.some(({ status }) => status === 'queued' || status === 'sent');

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-semibold">
          <fbt desc="Wallet: outbox heading">
            Waiting to be sent (<fbt:param name="count">{open.length}</fbt:param>)
          </fbt>
        </h2>
        {waiting && online ? (
          <Button
            disabled={pending}
            onClick={() => run(() => flushOutbox(client))}
            size="sm"
            variant="outline"
          >
            <fbt desc="Wallet: outbox send now button">Send now</fbt>
          </Button>
        ) : waiting ? (
          <p className="text-sm text-base-content/70" role="status">
            <fbt desc="Wallet: outbox note shown instead of the send now button while the device is offline">
              No signal, so these cannot be sent now. They are sent by themselves when the signal
              returns.
            </fbt>
          </p>
        ) : null}
      </div>
      <ul className="list rounded-box border border-base-300">
        {open.toReversed().map((entry) => (
          <li className="list-row flex flex-wrap items-center gap-3 text-sm" key={entry.hash}>
            <span className="font-semibold tabular-nums" id={`outbox-${entry.hash}`}>
              {entry.asset ? (
                <>
                  {entry.from === address ? '−' : '+'}
                  {entry.asset.kind === 'rlusd'
                    ? `${entry.asset.value} RLUSD`
                    : voucherCount(entry.asset.value)}
                </>
              ) : entry.drops === '0' ? (
                <fbt desc="Receive: headline for a relayed relief claim QR">
                  Relief claim to relay
                </fbt>
              ) : (
                <>
                  {entry.from === address ? '−' : '+'}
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
            {entry.from === address && entry.status !== 'bounced' ? (
              <Button
                aria-describedby={`outbox-${entry.hash}`}
                onClick={() => setShown(shown === entry.hash ? null : entry.hash)}
                size="sm"
                variant="outline"
              >
                {shown === entry.hash ? (
                  <fbt desc="Wallet: outbox button that hides a payment's QR code again">
                    Hide QR
                  </fbt>
                ) : (
                  <fbt desc="Wallet: outbox button that shows a waiting payment's signed QR code again">
                    Show QR
                  </fbt>
                )}
              </Button>
            ) : null}
            <Button
              aria-describedby={`outbox-${entry.hash}`}
              disabled={pending}
              onClick={() => {
                if (
                  window.confirm(
                    fbs(
                      'Remove this from the device? Only this device’s copy is deleted. If you already handed the signed code to someone, it can still be sent.',
                      'Wallet: outbox remove confirm',
                    ),
                  )
                ) {
                  run(() => removeFromOutbox(entry.hash));
                }
              }}
              size="sm"
              variant="ghost"
            >
              <fbt desc="Wallet: outbox remove button">Remove</fbt>
            </Button>
            <OutboxStatus entry={entry} />
            {shown === entry.hash ? (
              <div className="w-full max-w-64">
                <QrCode label={fbs('Signed payment QR code', 'Pay: QR alt')} text={entry.blob} />
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      <ErrorText error={error} />
    </div>
  );
}
