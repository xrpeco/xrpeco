import { fbs } from 'fbtee';
import { parseAsString, useQueryState } from 'nuqs';
import { useState } from 'react';
import { listedRefusal } from '../directory/curated.ts';
import { useStored } from '../lib/storage.ts';
import useOnline from '../lib/useOnline.ts';
import useTask from '../lib/useTask.ts';
import { DestinationError, preflight, SimulationError } from '../xrpl/destination.ts';
import { formatXrp, isMainnet, parseXrp, useClient, useNetwork } from '../xrpl/network.ts';
import {
  buildOfflineMptPayment,
  buildOfflinePayment,
  buildOfflineRlusdPayment,
  cachedTickets,
  OFFLINE_MAX_DROPS,
  OFFLINE_MAX_MPT,
  OFFLINE_MAX_RLUSD_MICRO,
  offlineBudget,
  type OutboxEntry,
  outboxAtom,
  payAssetsAtom,
  queueSigned,
  readOutbox,
  spendableAtom,
  withTicketLock,
} from '../xrpl/offline.ts';
import { formatMicro, rlusdIssuer, toMicro } from '../xrpl/rlusd.ts';
import { parseXrplAddress } from '../xrpl/schemas.ts';
import { withWallet } from '../xrpl/wallet.ts';
import type { StoredWallet } from '../xrpl/walletStore.ts';
import { useOfflineFee } from './OfflineFeeSelect.tsx';
import { assetBudget, type PayAsset } from './payAsset.ts';
import { signBlockReason } from './payBlock.ts';

/**
 * The offline Payment on one Ticket for whichever asset the amount parsed as, with the amount the outbox records and
 * the label shown next to the QR; null when no asset amount parsed.
 */
export const buildPayment = ({
  account,
  destination,
  drops,
  fee,
  issuer,
  mptUnits,
  rlusdMicro,
  selectedMpt,
  ticket,
}: {
  account: string;
  destination: { address: string; tag: number | null };
  drops: bigint | null;
  fee?: string;
  issuer: string | null;
  mptUnits: bigint | null;
  rlusdMicro: bigint | null;
  selectedMpt: string | null;
  ticket: number;
}) => {
  const target = {
    account,
    destination: destination.address,
    destinationTag: destination.tag,
    fee,
    ticket,
  };

  if (drops) {
    return {
      drops: String(drops),
      label: `${formatXrp(drops)} XRP`,
      payment: buildOfflinePayment({ ...target, drops }),
    };
  }

  if (issuer && rlusdMicro) {
    const value = formatMicro(rlusdMicro);

    return {
      asset: { kind: 'rlusd', value } as const,
      drops: '0',
      label: `${value} RLUSD`,
      payment: buildOfflineRlusdPayment({ ...target, issuer, value }),
    };
  }

  if (selectedMpt && mptUnits) {
    const value = String(mptUnits);

    return {
      asset: { issuanceId: selectedMpt, kind: 'mpt', value } as const,
      drops: '0',
      label: `${value} MPT`,
      payment: buildOfflineMptPayment({ ...target, issuanceId: selectedMpt, value }),
    };
  }

  return null;
};

/** The offline payment form: the asset and amount typed, what the wallet can still spend and the signed blob. */
export default function usePayForm({
  tickets,
  wallet,
}: {
  tickets: Array<number>;
  wallet: StoredWallet;
}) {
  const client = useClient();
  const preset = useNetwork();
  const online = useOnline();
  const { error, pending, run } = useTask();

  // Contacts link here as `/pay?to=<address>`; the field and the URL stay one value.
  const [destination, setDestination] = useQueryState('to', parseAsString.withDefault(''));

  const [assetChoice, setAssetChoice] = useState<PayAsset>('xrp');
  const [amount, setAmount] = useState('');
  const [fee, setFee] = useOfflineFee();
  const [signed, setSigned] = useState<{ blob: string; label: string } | null>(null);
  const payAssets = useStored(payAssetsAtom);
  useStored(spendableAtom);
  const outbox = useStored(outboxAtom);
  const issuer = rlusdIssuer(preset.key);
  const selectedMpt = assetChoice.startsWith('mpt:') ? assetChoice.slice(4) : null;
  const drops = assetChoice === 'xrp' ? parseXrp(amount) : null;
  const rlusdMicro = assetChoice === 'rlusd' ? toMicro(amount.trim()) : null;

  const mptUnits =
    selectedMpt !== null && /^[1-9]\d*$/.test(amount.trim()) ? BigInt(amount.trim()) : null;

  const budget = offlineBudget(wallet.address);

  const requested = assetChoice === 'rlusd' ? rlusdMicro : mptUnits;
  const assetLeft = assetBudget(assetChoice, payAssets, outbox, wallet.address);
  const leftAmount = assetLeft === null || assetLeft < 0n ? 0n : assetLeft;

  const overAssetBudget = (entries: ReadonlyArray<OutboxEntry>) => {
    const left = assetBudget(assetChoice, payAssets, entries, wallet.address);

    return requested !== null && left !== null && requested > left;
  };

  const overAsset = overAssetBudget(outbox);

  const overBudget = (limit: bigint) =>
    assetChoice === 'xrp' ? !drops || drops + BigInt(fee) > limit : BigInt(fee) > limit;

  const overCap =
    assetChoice === 'xrp'
      ? drops !== null && drops > OFFLINE_MAX_DROPS
      : assetChoice === 'rlusd'
        ? rlusdMicro !== null && rlusdMicro > OFFLINE_MAX_RLUSD_MICRO
        : mptUnits !== null && mptUnits > OFFLINE_MAX_MPT;

  const amountValid =
    assetChoice === 'xrp'
      ? drops !== null && drops > 0n
      : assetChoice === 'rlusd'
        ? issuer !== null && rlusdMicro !== null && rlusdMicro > 0n
        : selectedMpt !== null && mptUnits !== null && mptUnits > 0n;

  const parsedDestination = parseXrplAddress(destination);

  const wrongNetwork =
    parsedDestination !== null &&
    parsedDestination.testnet !== null &&
    parsedDestination.testnet !== (preset.key !== 'xrpl:mainnet');

  const validDestination =
    parsedDestination !== null && !wrongNetwork && parsedDestination.address !== wallet.address;

  // A listed main-ledger account: never paid from the test network, and only ever with the tag it asks for.
  const refusal = parsedDestination
    ? listedRefusal(parsedDestination.address, parsedDestination.tag, isMainnet(preset))
    : null;

  // Re-read the Ticket and budget under a cross-tab lock: another tab may have just spent the one this render shows,
  // and two payments on one Ticket means one of them bounces.
  const submit = () =>
    run(() =>
      withTicketLock(async () => {
        const ticket = cachedTickets()[0];

        if (!amountValid || !parsedDestination || ticket === undefined || refusal) {
          return;
        }

        if (overBudget(offlineBudget(wallet.address)) || overAssetBudget(readOutbox())) {
          throw new Error(
            fbs('Another tab already used this budget.', 'Pay error: budget spent in another tab'),
          );
        }

        const built = buildPayment({
          account: wallet.address,
          destination: parsedDestination,
          drops,
          fee,
          issuer,
          mptUnits,
          rlusdMicro,
          selectedMpt,
          ticket,
        });

        if (!built) {
          return;
        }

        // Offline the ledger cannot be asked; the receiver's flush reports a refusal as bounced.
        if (online) {
          try {
            await preflight(client, built.payment);
          } catch (error) {
            // `online` is only what the browser believes: a link that carries nothing is exactly when signing
            // without signal is needed, so only the ledger's own refusal stops it.
            if (error instanceof DestinationError || error instanceof SimulationError) {
              throw error;
            }
          }
        }

        const { hash, tx_blob } = await withWallet((signer) => signer.sign(built.payment));

        // Queuing also starts the flush (`useOutboxFlush`) and burns the Ticket; with signal it settles right away.
        const entry: OutboxEntry = {
          blob: tx_blob,
          drops: built.drops,
          from: wallet.address,
          hash,
          receivedAt: Date.now(),
          status: 'queued',
          ticket,
        };

        if (built.asset) {
          entry.asset = built.asset;
        }

        queueSigned(entry);
        setSigned({ blob: tx_blob, label: built.label });
        setAmount('');
        void setDestination('');
      }),
    );

  return {
    error,
    pending,
    submit,
    destination,
    setDestination,
    assetChoice,
    setAssetChoice,
    amount,
    setAmount,
    fee,
    setFee,
    signed,
    setSigned,
    payAssets,
    drops,
    budget,
    assetLeft,
    leftAmount,
    amountValid,
    signBlock: signBlockReason({ amountValid, overAsset, overBudget: overBudget(budget), overCap }),
    parsedDestination,
    wrongNetwork,
    validDestination,
    refusal,
  };
}
