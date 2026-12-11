import { Link } from '@void/react';
import type { ReactNode } from 'react';
import { currentJourneyStep, hasGiven, hasReturned } from '../src/join/journey.ts';
import type { AppArt } from '../src/lib/art.ts';
import cx from '../src/lib/cx.tsx';
import useTask from '../src/lib/useTask.ts';
import { Button, buttonClasses } from '../src/ui/Button.tsx';
import Card from '../src/ui/Card.tsx';
import ErrorText from '../src/ui/ErrorText.tsx';
import Faucet from '../src/ui/Faucet.tsx';
import Illustration from '../src/ui/Illustration.tsx';
import { LedgerError, LedgerLoading } from '../src/ui/LedgerState.tsx';
import Section from '../src/ui/Section.tsx';
import WalletBackup, {
  clearBackupUnconfirmed,
  useBackupUnconfirmed,
  useNewBackup,
} from '../src/ui/WalletBackup.tsx';
import { readAccount } from '../src/xrpl/account.ts';
import { readAccountTx } from '../src/xrpl/ledger.ts';
import { formatXrp, useClient } from '../src/xrpl/network.ts';
import useLedger from '../src/xrpl/useLedger.ts';
import { createWallet } from '../src/xrpl/wallet.ts';
import { useWallet } from '../src/xrpl/walletStore.ts';

// A box from src/demo/prodSeedData.ts.
const DEMO_BOX = '/c/amakusa-meals';

const Step = ({
  art,
  children,
  current,
  done,
  number,
  title,
}: {
  art: AppArt;
  children: ReactNode;
  current: number;
  done: boolean;
  number: number;
  title: ReactNode;
}) => (
  <Card
    title={
      <span className="flex items-center gap-3">
        <span
          className={cx(
            'badge',
            done ? 'badge-soft badge-success' : current === number ? 'badge-primary' : 'badge-soft',
          )}
        >
          {done ? '✓' : number}
        </span>
        {title}
      </span>
    }
  >
    <div className="flex items-start gap-4">
      <div className="flex min-w-0 flex-1 flex-col gap-4">{children}</div>
      <Illustration className="size-14 sm:size-20" name={art} />
    </div>
  </Card>
);

/** A first visit on a phone: a passkey wallet, test XRP, one gift traced through a box, one escrow sent back. */
export default function JoinPage() {
  const wallet = useWallet();
  const client = useClient();
  const { error, pending, run } = useTask();
  const [backup, setBackup] = useNewBackup();
  const backupUnconfirmed = useBackupUnconfirmed(wallet?.address);

  const account = useLedger(
    wallet ? () => readAccount(client, wallet.address) : null,
    wallet?.address ?? '',
  );

  const funded = account.status === 'ready' && account.data.status === 'active';
  // The newest page only: a first visit's gift and return are recent. An unread or failed history leaves steps open.
  const activity = useLedger(
    wallet && funded
      ? () =>
          readAccountTx(client, wallet.address, 1).then((entries) => ({
            given: hasGiven(wallet.address, entries),
            returned: hasReturned(wallet.address, entries),
          }))
      : null,
    `${wallet?.address ?? ''}:${funded}`,
  );
  const current = currentJourneyStep(Boolean(wallet), funded);

  if (backup) {
    return (
      <Section>
        <WalletBackup backup={backup} onDone={() => setBackup(null)} />
      </Section>
    );
  }

  if (backupUnconfirmed) {
    return (
      <Section>
        <Card
          title={
            <fbt desc="Join: heading when the page reloaded before the visitor confirmed their recovery words">
              Save your recovery backup before continuing
            </fbt>
          }
        >
          <p className="text-sm text-base-content/70">
            <fbt desc="Join: the wallet was saved, but the page reloaded before the backup checkbox was confirmed">
              Your wallet is saved on this device, but the backup screen was closed before you
              confirmed writing it down. Open the wallet page to show the backup again, or continue
              if you already wrote it down.
            </fbt>
          </p>
          <div className="flex flex-wrap gap-2">
            <Link className={buttonClasses({ variant: 'default' })} href="/wallet">
              <fbt desc="Join: link to /wallet to show the backup again">
                Show backup on /wallet
              </fbt>
            </Link>
            <Button onClick={clearBackupUnconfirmed} variant="outline">
              <fbt desc="Join: continue after confirming the recovery words were already written down">
                I already wrote it down
              </fbt>
            </Button>
          </div>
        </Card>
      </Section>
    );
  }
  return (
    <Section
      lead={
        <fbt desc="Try-it page: lead under the heading">
          On the XRP Ledger test network: test XRP has no value, so nothing here costs real money.
        </fbt>
      }
      title={<fbt desc="Try-it page: heading">Try xrpeco in four steps</fbt>}
    >
      <ol className="grid w-full max-w-xl gap-4 lg:max-w-none lg:grid-cols-2">
        <li>
          <Step
            art="fingerprint"
            current={current}
            done={Boolean(wallet)}
            number={1}
            title={<fbt desc="Try-it step 1 title">Make a wallet with a passkey</fbt>}
          >
            {wallet ? (
              <p className="font-mono text-xs break-all">{wallet.address}</p>
            ) : (
              <>
                <p className="text-sm text-base-content/70">
                  <fbt desc="Wallet: what pressing create does, and the name of the passkey it saves">
                    When you press the button, your device asks you to confirm. Allow it with your
                    fingerprint, face or screen-lock PIN. A passkey named “xrpeco wallet” is saved,
                    and every send asks it again (your device decides whether that shows a
                    fingerprint, face or PIN check). The key stays only on this device; xrpeco never
                    sends it to its server.
                  </fbt>
                </p>
                <Button
                  className="sm:w-fit"
                  disabled={pending}
                  onClick={() =>
                    run(async () => {
                      const created = await createWallet({ kind: 'passkey' });
                      setBackup(created.backup, created.wallet.address);
                    })
                  }
                >
                  <fbt desc="Try-it step 1 button">Create wallet</fbt>
                </Button>
                <ErrorText error={error} />
              </>
            )}
          </Step>
        </li>
        <li id="step-2">
          <Step
            art="arrived"
            current={current}
            done={funded}
            number={2}
            title={<fbt desc="Try-it step 2 title">Get test XRP</fbt>}
          >
            {!wallet ? (
              <p className="text-sm text-base-content/70">
                <fbt desc="Try-it step 2 before a wallet exists">Make the wallet first.</fbt>
              </p>
            ) : account.status === 'loading' ? (
              <LedgerLoading rows={1} />
            ) : account.status === 'error' ? (
              <LedgerError error={account.error} onRetry={account.reload} />
            ) : account.data.status === 'active' ? (
              <p className="font-mono text-lg tabular-nums">
                {formatXrp(account.data.balance)} XRP
              </p>
            ) : (
              <Faucet activation="unactivated" address={wallet.address} onFunded={account.reload} />
            )}
          </Step>
        </li>
        <li>
          <Step
            art="donationBox"
            current={current}
            done={activity.status === 'ready' && activity.data.given}
            number={3}
            title={<fbt desc="Try-it step 3 title">Give to a donation box</fbt>}
          >
            <p className="text-sm text-base-content/70">
              <fbt desc="Try-it step 3: choose an amount, confirm with the passkey (the device may ask for fingerprint, face or PIN), then find the gift">
                Choose an amount and confirm with your passkey (your device may ask for your
                fingerprint, face or PIN). Then tap “See your gift in the money flow”: your line is
                picked out among the box’s donors and payments.
              </fbt>
            </p>
            <Link
              className={buttonClasses({
                className: 'w-full sm:w-fit',
                variant: current === 3 ? 'default' : 'outline',
              })}
              href={`${DEMO_BOX}#donate`}
            >
              <fbt desc="Try-it step 3 link to a demo relief box">Open the box</fbt>
            </Link>
          </Step>
        </li>
        <li>
          <Step
            art="deadline"
            current={current}
            done={activity.status === 'ready' && activity.data.returned}
            number={4}
            title={
              <fbt desc="Try-it step 4 title: return expired relief money to the donor">
                Send expired relief money back to the donor
              </fbt>
            }
          >
            <p className="text-sm text-base-content/70">
              <fbt desc="Try-it step 4: relief money waits with a deadline; anyone may return what was not received">
                Relief money waits on the ledger with a deadline. Whatever is not received by then,
                anyone may send back to the donor. Press “Return it with my wallet” on an expired
                row, and your wallet sends the return (the xrpeco server is not involved). On a
                local copy without RELIEF_DEMO_SEED, /relief is read-only — if no expired escrow is
                open on testnet right now, try this step on xrp.eco.
              </fbt>
            </p>
            <div className="flex flex-wrap gap-2">
              <a
                className={buttonClasses({ className: 'w-full sm:w-fit', variant: 'outline' })}
                href="/relief#monitor"
              >
                <fbt desc="Try-it step 4 link to the relief escrow monitor">
                  Open the relief escrows
                </fbt>
              </a>
            </div>
          </Step>
        </li>
      </ol>
    </Section>
  );
}
