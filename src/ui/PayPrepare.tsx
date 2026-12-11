import { fbs } from 'fbtee';
import { type ReactNode, useEffect, useEffectEvent } from 'react';
import type { SubmitAndWaitResult } from 'xrp-dev/client';
import { useStored } from '../lib/storage.ts';
import useOnline from '../lib/useOnline.ts';
import useTask from '../lib/useTask.ts';
import { Button } from '../ui/Button.tsx';
import Card from '../ui/Card.tsx';
import ErrorText from '../ui/ErrorText.tsx';
import { OWNER_RESERVE_DROPS, readAccount, spendable } from '../xrpl/account.ts';
import { refreshBaseFee } from '../xrpl/ledgerRules.ts';
import { formatXrp, useClient, useNetwork } from '../xrpl/network.ts';
import {
  readTickets,
  readTicketsAfter,
  rememberSpendable,
  savePayAssets,
  saveTickets,
  spendableAtom,
  TICKET_BATCH,
  ticketCancelTx,
  ticketCreateTx,
} from '../xrpl/offline.ts';
import { readChannels } from '../xrpl/paychan.ts';
import { readRlusdLine, rlusdIssuer } from '../xrpl/rlusd.ts';
import { useSend } from '../xrpl/send.ts';
import { readVouchers } from '../xrpl/voucher.ts';
import type { StoredWallet } from '../xrpl/walletStore.ts';

const BATCH_RESERVE = OWNER_RESERVE_DROPS * BigInt(TICKET_BATCH);

export const Prepare = ({ tickets, wallet }: { tickets: Array<number>; wallet: StoredWallet }) => {
  const client = useClient();
  const preset = useNetwork();
  const { send } = useSend();
  const online = useOnline();
  const { error, pending, run } = useTask();
  const remembered = useStored(spendableAtom);
  const count = tickets.length;
  const shortOfReserve = remembered !== null && BigInt(remembered.drops) < BATCH_RESERVE;

  // `sent`: the send this refresh follows, so the count is read from the ledger that validated it.
  const refresh = async (sent?: SubmitAndWaitResult) => {
    const at = Date.now();
    const state = await readAccount(client, wallet.address);
    rememberSpendable(spendable(state), at);

    // Both paths write `eco:tickets`, which repaints every view of it through `ticketsAtom`.
    if (state.status === 'active') {
      const issuer = rlusdIssuer(preset.key);

      const [, , line, vouchers] = await Promise.all([
        sent ? readTicketsAfter(client, wallet.address, sent) : readTickets(client, wallet.address),
        readChannels(client, wallet.address),
        issuer ? readRlusdLine(client, wallet.address, issuer) : Promise.resolve(null),
        readVouchers(client, wallet.address),
        // Kept for the fee choice, which must be made before signing without signal.
        refreshBaseFee(client),
      ]);

      savePayAssets({
        mpts: vouchers
          .filter((item) => item.count > 0n)
          .map((item) => ({ count: String(item.count), id: item.id })),
        rlusdMicro: line && !line.frozen && line.balance > 0n ? String(line.balance) : null,
      });
    } else {
      saveTickets([]);
      savePayAssets({ mpts: [], rlusdMicro: null });
    }
  };

  // The offline budget is the balance seen last time there was signal, so record it whenever signal is back.
  const refreshOnSignal = useEffectEvent(() => run(refresh));
  useEffect(() => {
    if (online) {
      refreshOnSignal();
    }
  }, [online]);

  return (
    <Card title={<fbt desc="Pay: prepare heading">Get ready for no signal</fbt>}>
      <div className="stats border border-base-300 bg-base-200/50">
        <div className="stat">
          <div className="stat-title whitespace-normal">
            <fbt desc="Pay: label of the number of payments that can still be made without signal">
              Payments you can make without signal
            </fbt>
          </div>
          <div className="stat-value font-display tabular-nums">{count}</div>
          <div className="stat-desc whitespace-normal">
            <fbt desc="Pay: each offline payment uses up one of the remaining count">
              Each payment uses up one.
            </fbt>
          </div>
        </div>
      </div>
      {count === 1 ? (
        <div className="alert alert-soft text-sm alert-warning" role="status">
          <fbt desc="Pay: only one offline payment left">
            Only one left. Add more while you have signal.
          </fbt>
        </div>
      ) : null}
      <p className="text-sm text-base-content/80">
        <fbt desc="Pay: deposit shown before adding offline payments">
          Adding <fbt:param name="count">{TICKET_BATCH}</fbt:param> sets aside{' '}
          <fbt:param name="xrp">{formatXrp(BATCH_RESERVE)}</fbt:param> XRP of your balance as a
          deposit the ledger requires. It is not a fee:{' '}
          <fbt:param name="each">{formatXrp(OWNER_RESERVE_DROPS)}</fbt:param> XRP comes back each
          time one is used or given back.
        </fbt>
      </p>
      {remembered !== null && shortOfReserve ? (
        <div className="alert alert-soft text-sm alert-error" role="alert">
          <fbt desc="Pay: free balance too small for the deposit">
            Your free balance (<fbt:param name="free">
              {formatXrp(BigInt(remembered.drops))}
            </fbt:param>{' '}
            XRP) is less than the deposit. Add XRP first.
          </fbt>
        </div>
      ) : null}
      <Button
        disabled={pending || !online || shortOfReserve}
        onClick={() =>
          run(async () => {
            await refresh(await send(ticketCreateTx(wallet.address)));
          })
        }
        variant={count === 0 ? 'default' : 'soft'}
      >
        <fbt desc="Pay: button that adds a batch of offline payments">
          Add <fbt:param name="count">{TICKET_BATCH}</fbt:param> payments
        </fbt>
      </Button>
      {online ? null : (
        <p className="text-sm text-base-content/70">
          <fbt desc="Pay: adding offline payments needs signal">
            You can add more once you have signal again.
          </fbt>
        </p>
      )}
      <details className="collapse-arrow collapse border border-base-300">
        <summary className="collapse-title text-sm font-medium">
          <fbt desc="Pay: collapsed section with rarely used options">More options</fbt>
        </summary>
        <div className="collapse-content flex flex-wrap gap-2">
          <Button
            disabled={pending || !online}
            onClick={() => run(refresh)}
            size="sm"
            variant="outline"
          >
            <fbt desc="Pay: button that re-reads the count from the ledger">
              Check the count again
            </fbt>
          </Button>
          {tickets[0] !== undefined ? (
            <Button
              disabled={pending || !online}
              onClick={() => {
                const target = tickets[0];

                if (
                  target === undefined ||
                  !window.confirm(
                    fbs(
                      'Give back one offline payment? You can make one fewer payment without signal. Its deposit returns to your balance, minus one network fee.',
                      'Pay: confirm giving back one offline payment',
                    ),
                  )
                ) {
                  return;
                }

                run(async () => {
                  await refresh(await send(ticketCancelTx(wallet.address, target)));
                });
              }}
              size="sm"
              variant="ghost"
            >
              <fbt desc="Pay: button that gives back one offline payment and returns its deposit">
                Give back one (returns{' '}
                <fbt:param name="xrp">{formatXrp(OWNER_RESERVE_DROPS)}</fbt:param> XRP)
              </fbt>
            </Button>
          ) : null}
        </div>
      </details>
      <ErrorText error={error} />
    </Card>
  );
};

export const StepLabel = ({ children, n }: { children: ReactNode; n: number }) => (
  <p className="flex items-center gap-2 font-semibold">
    <span className="badge badge-sm tabular-nums badge-primary">{n}</span>
    {children}
  </p>
);
