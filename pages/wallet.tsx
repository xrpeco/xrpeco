import { Link, useRouter } from '@void/react';
import { fbs, useLocaleContext } from 'fbtee';
import { useQueryState } from 'nuqs';
import { useEffect, useId, useReducer, useState } from 'react';
import * as v from 'valibot';
import AcceptRlusd from '../src/campaign/ui/AcceptRlusd.tsx';
import cx from '../src/lib/cx.tsx';
import { ageLabel } from '../src/lib/savedCopy.ts';
import { useStored } from '../src/lib/storage.ts';
import useOnline from '../src/lib/useOnline.ts';
import useTask from '../src/lib/useTask.ts';
import { faucetActivation } from '../src/ui/balanceView.ts';
import { Button, buttonClasses } from '../src/ui/Button.tsx';
import Card from '../src/ui/Card.tsx';
import ConfirmDialog from '../src/ui/ConfirmDialog.tsx';
import CopyText from '../src/ui/CopyText.tsx';
import ErrorText from '../src/ui/ErrorText.tsx';
import Faucet from '../src/ui/Faucet.tsx';
import Illustration from '../src/ui/Illustration.tsx';
import IncomingEscrows from '../src/ui/IncomingEscrows.tsx';
import Input, { CheckBox, NO_ZOOM, TextArea } from '../src/ui/Input.tsx';
import { LedgerTime } from '../src/ui/Ledger.tsx';
import LedgerHoldings from '../src/ui/LedgerHoldings.tsx';
import { LedgerError, LedgerLoading } from '../src/ui/LedgerState.tsx';
import MyEscrows from '../src/ui/MyEscrows.tsx';
import MyVouchers from '../src/ui/MyVouchers.tsx';
import { navGroups, OfflineLink } from '../src/ui/nav.tsx';
import OfflineReadiness from '../src/ui/OfflineReadiness.tsx';
import QrCode from '../src/ui/QrCode.tsx';
import Receivables from '../src/ui/Receivables.tsx';
import ResidencePanel from '../src/ui/ResidencePanel.tsx';
import Section from '../src/ui/Section.tsx';
import WalletBackup, { BackupText, useNewBackup } from '../src/ui/WalletBackup.tsx';
import WalletOutbox from '../src/ui/WalletOutbox.tsx';
import WalletTickets from '../src/ui/WalletTickets.tsx';
import ClearDevice from '../src/user/ClearDevice.tsx';
import { safeNext } from '../src/user/next.ts';
import {
  type AccountState,
  BASE_RESERVE_DROPS,
  isMissing,
  OWNER_RESERVE_DROPS,
  readAccount,
  readObjects,
  spendable,
} from '../src/xrpl/account.ts';
import type { BackupFormat } from '../src/xrpl/backup.ts';
import { readAccountTx, toFlows } from '../src/xrpl/ledger.ts';
import {
  explorerAccount,
  formatXrp,
  isMainnet,
  useClient,
  useNetwork,
} from '../src/xrpl/network.ts';
import { offlineBudget, rememberSpendable, spendableAtom } from '../src/xrpl/offline.ts';
import { exportChannelBackup } from '../src/xrpl/paychan.ts';
import { rlusdIssuer } from '../src/xrpl/rlusd.ts';
import { SENT_EVENT } from '../src/xrpl/sent.ts';
import { tokenName } from '../src/xrpl/tokens.ts';
import useLedger from '../src/xrpl/useLedger.ts';
import {
  backupFormats,
  BackupError,
  createWallet,
  forgetWallet,
  revealBackup,
  type WalletChoice,
} from '../src/xrpl/wallet.ts';
import { useWallet, type StoredWallet } from '../src/xrpl/walletStore.ts';

const formatLabel = (format: BackupFormat) =>
  format === 'secret-numbers'
    ? fbs('Digits (8 groups of 6)', 'Wallet: backup format')
    : format === 'family-seed'
      ? fbs('Text starting with s (for other apps)', 'Wallet: backup format')
      : fbs('Recovery words (12 / 24)', 'Wallet: backup format');

const backupError = (reason: BackupError['reason']) =>
  reason === 'bad_checksum'
    ? fbs('A digit or character is wrong. Check each group again.', 'Wallet: import error')
    : reason === 'bad_words'
      ? fbs('A word is misspelled or not in the English word list.', 'Wallet: import error')
      : fbs('Paste 48 digits, a seed starting with s, or 12–24 words.', 'Wallet: import error');

const walletActions = navGroups.at(-1)?.items.slice(0, 2) ?? [];

const CreateWallet = ({ onCreated }: { onCreated: (backup: string) => void }) => {
  const { error, pending, run } = useTask();
  const errorId = useId();
  const [mode, setMode] = useState<'passkey' | 'words12' | 'words24' | 'import'>('passkey');
  const [text, setText] = useState('');
  const [passphrase, setPassphrase] = useState('');

  const choice = (): WalletChoice =>
    mode === 'passkey'
      ? { kind: 'passkey' }
      : mode === 'import'
        ? { kind: 'import', passphrase, text }
        : { kind: 'new-words', strength: mode === 'words24' ? 24 : 12 };

  const starts = [
    ['passkey', fbs('First time: make a new wallet', 'Wallet: start choice, make a new wallet')],
    [
      'import',
      fbs(
        'New phone or lost phone: restore from a backup',
        'Wallet: start choice, restore a wallet from its backup',
      ),
    ],
  ] as const;

  const formats = [
    [
      'passkey',
      fbs('Digits, 8 groups of 6 (recommended)', 'Wallet: backup format choice for a new wallet'),
    ],
    ['words12', fbs('12 recovery words', 'Wallet: backup format choice for a new wallet')],
    ['words24', fbs('24 recovery words', 'Wallet: backup format choice for a new wallet')],
  ] as const;

  return (
    <Card title={<fbt desc="Wallet: create heading">Create a wallet</fbt>}>
      {/* On a phone the picture goes above the text, which beside it was squeezed to a column of a few words. */}
      <div className="flex flex-col-reverse items-start gap-4 sm:flex-row sm:items-center">
        <div className="flex min-w-0 flex-1 flex-col gap-2 text-sm">
          <p>
            <fbt desc="Wallet: what pressing create does, and the name of the passkey it saves">
              When you press the button, your device asks you to confirm. Allow it with your
              fingerprint, face or screen-lock PIN. A passkey named “xrpeco wallet” is saved, and
              every send asks it again (your device decides whether that shows a fingerprint, face
              or PIN check). The key stays only on this device; xrpeco never sends it to its server.
            </fbt>
          </p>
          <details className="collapse-arrow collapse border border-base-300">
            <summary className="collapse-title min-h-0 py-2 text-sm">
              <fbt desc="Wallet: disclosure with the technical details of how the passkey keeps the key">
                More details
              </fbt>
            </summary>
            <p className="collapse-content text-sm text-base-content/70">
              <fbt desc="Wallet: create explanation">
                A passkey on this device unlocks the key each time you sign. Imported keys are
                stored encrypted under that passkey. No server ever holds them. Signing works
                without a connection when the passkey is on this device; a passkey on a phone
                reached by QR code needs internet on both devices.
              </fbt>
            </p>
          </details>
        </div>
        <Illustration name="fingerprint" />
        <Illustration className="hidden sm:block" name="face" />
      </div>
      <p className="text-sm text-base-content/70">
        <fbt desc="Wallet: a wallet made elsewhere does not come here by itself; restore it from its backup">
          Made a wallet on another device, in another browser or at another xrpeco web address? It
          does not come here by itself. Choose “New phone or lost phone” below and enter that
          wallet’s backup to open the same wallet address. No backup at hand? Open the wallet where
          you made it and press “Show backup”.
        </fbt>
      </p>
      <fieldset className="fieldset">
        <legend className="fieldset-legend">
          <fbt desc="Wallet: create mode legend">How to start</fbt>
        </legend>
        {starts.map(([value, label]) => (
          <label className="label min-h-10 cursor-pointer whitespace-normal" key={value}>
            <input
              checked={value === 'import' ? mode === 'import' : mode !== 'import'}
              className="radio radio-sm"
              name="start"
              onChange={() => setMode(value)}
              type="radio"
            />
            {label}
          </label>
        ))}
      </fieldset>
      {mode === 'import' ? null : (
        <details className="collapse-arrow collapse border border-base-300">
          <summary className="collapse-title min-h-0 py-2 text-sm">
            <fbt desc="Wallet: disclosure to pick another backup format for a new wallet">
              Change the backup format (to match another wallet app)
            </fbt>
          </summary>
          <fieldset className="collapse-content fieldset">
            {formats.map(([value, label]) => (
              <label className="label min-h-10 cursor-pointer whitespace-normal" key={value}>
                <input
                  checked={mode === value}
                  className="radio radio-sm"
                  name="format"
                  onChange={() => setMode(value)}
                  type="radio"
                />
                {label}
              </label>
            ))}
          </fieldset>
        </details>
      )}
      {mode === 'import' ? (
        <fieldset className="fieldset">
          <legend className="fieldset-legend">
            <fbt desc="Wallet: import legend">Your backup</fbt>
          </legend>
          <p className="text-sm text-base-content/70">
            <fbt desc="Wallet: restore explanation, and how to move the money if the lost phone may be unlocked">
              The same backup opens the same address on any phone, so relief and credentials sent to
              it still arrive. A lost phone keeps its own copy behind its passkey: if someone else
              may unlock it, move your money to a new wallet. Make one in another browser, then pay
              its address from this wallet’s Pay page.
            </fbt>
          </p>
          <div role="note" className="alert alert-soft text-sm alert-warning">
            <fbt desc="Wallet: warning not to restore a mainnet wallet holding real money">
              Restore only an xrpeco test wallet. A key that holds real XRP opens the same address
              on the main network, and this test app was not built to guard it.
            </fbt>
          </div>
          <label className="label whitespace-normal" htmlFor="backup-text">
            <fbt desc="Wallet: import hint listing the backup formats a restore accepts">
              The 8 groups of digits, text starting with s, or 12 / 15 / 18 / 21 / 24 words
            </fbt>
          </label>
          <TextArea
            aria-describedby={error ? errorId : undefined}
            aria-invalid={error ? true : undefined}
            autoCapitalize="off"
            autoComplete="off"
            className="font-mono"
            id="backup-text"
            onChange={(event) => setText(event.target.value)}
            rows={3}
            spellCheck={false}
            value={text}
          />
          <label className="label whitespace-normal" htmlFor="backup-passphrase">
            <fbt desc="Wallet: passphrase label">
              Passphrase for the recovery words (if you set one)
            </fbt>
          </label>
          <Input
            autoComplete="off"
            id="backup-passphrase"
            onChange={(event) => setPassphrase(event.target.value)}
            type="password"
            value={passphrase}
          />
        </fieldset>
      ) : null}
      <Button
        disabled={pending || (mode === 'import' && !text.trim())}
        onClick={() =>
          run(async () => {
            try {
              onCreated((await createWallet(choice())).backup);
            } catch (error_) {
              throw error_ instanceof BackupError ? new Error(backupError(error_.reason)) : error_;
            }
          })
        }
      >
        {mode === 'import' ? (
          <fbt desc="Wallet: import button">Restore wallet</fbt>
        ) : (
          <fbt desc="Wallet: create button">Create wallet</fbt>
        )}
      </Button>
      <ErrorText error={error} id={errorId} />
    </Card>
  );
};

// Prepaid channels opened here need more than the wallet: the key nonces and the totals already signed (paychan.ts).
const ChannelBackup = () => {
  const text = exportChannelBackup();

  return text ? (
    <div className="flex flex-col gap-2">
      <p className="text-sm text-base-content/70">
        <fbt desc="Wallet: channel backup shown next to the wallet backup">
          Your prepaid channels also need this line on a new device, to keep signing claims. Paste
          it into the prepaid channel card on Pay there.
        </fbt>
      </p>
      <CopyText text={text} />
    </div>
  ) : null;
};

const ShowBackup = ({ wallet }: { wallet: StoredWallet }) => {
  const { error, pending, run } = useTask();
  const formats = backupFormats(wallet);
  const [format, setFormat] = useState<BackupFormat>(formats[0]);
  const [shown, setShown] = useState<string | null>(null);

  return (
    <>
      <p className="text-sm text-base-content/70">
        <fbt desc="Wallet: this wallet does not follow the account to another device; restore it there">
          This wallet lives only in this browser, at this web address. Signing in on another device
          or opening xrpeco at another web address does not bring it along: there, choose “New phone
          or lost phone” and enter this backup to open the same wallet address.
        </fbt>
      </p>
      {formats.length > 1 ? (
        <label className={cx('select w-full', NO_ZOOM)}>
          <span className="label">
            <fbt desc="Wallet: backup format label">Format</fbt>
          </span>
          <select
            onChange={(event) => {
              setShown(null);
              const next = formats.find((item) => item === event.target.value);

              if (next) {
                setFormat(next);
              }
            }}
            value={format}
          >
            {formats.map((value) => (
              <option key={value} value={value}>
                {formatLabel(value)}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {shown ? (
        <>
          <BackupText text={shown} />
          <ChannelBackup />
          <Button action={() => setShown(null)} variant="outline">
            <fbt desc="Wallet: hide backup button">Hide</fbt>
          </Button>
        </>
      ) : (
        <Button
          disabled={pending}
          onClick={() => run(async () => setShown(await revealBackup(format)))}
          variant="outline"
        >
          <fbt desc="Wallet: reveal backup button">Show backup (asks for your passkey)</fbt>
        </Button>
      )}
      <ErrorText error={error} />
    </>
  );
};

// Removes only this device's record; the backup is the one way back to the funds, so the button waits for a tick.
const ForgetWallet = () => {
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState(false);

  const close = () => {
    setOpen(false);
    setSaved(false);
  };

  return (
    <>
      <Button onClick={() => setOpen(true)} variant="ghost">
        <fbt desc="Wallet: forget wallet button">Forget this wallet on this device</fbt>
      </Button>
      {open ? (
        <ConfirmDialog
          confirm={<fbt desc="Wallet: forget dialog confirm">Forget wallet</fbt>}
          danger
          disabled={!saved}
          onCancel={close}
          onConfirm={forgetWallet}
          title={<fbt desc="Wallet: forget dialog heading">Forget this wallet?</fbt>}
        >
          <p className="text-sm">
            <fbt desc="Wallet: forget dialog explanation">
              This device stops using the wallet. The XRP stays on the ledger, but only your backup
              can bring the wallet back. Without it the funds are lost.
            </fbt>
          </p>
          <label className="flex min-h-10 cursor-pointer items-center gap-2 text-sm">
            <CheckBox checked={saved} onChange={(event) => setSaved(event.target.checked)} />
            <fbt desc="Wallet: forget dialog backup confirmation">
              I have saved the backup somewhere safe.
            </fbt>
          </label>
        </ConfirmDialog>
      ) : null}
    </>
  );
};

const trustLine = v.object({
  Balance: v.object({ currency: v.string(), value: v.string() }),
  HighLimit: v.object({ issuer: v.string(), value: v.string() }),
  LowLimit: v.object({ value: v.string() }),
});

// The tokens this address holds or accepts, with the limit it set. The ledger stores one balance per line, signed
// from the low account's side, so the high side reads it negated.
const TrustLines = ({ address, version }: { address: string; version: number }) => {
  const client = useClient();

  const lines = useLedger(
    async () =>
      v
        .parse(v.array(trustLine), await readObjects(client, address, 'state'))
        .map((line) => {
          const high = line.HighLimit.issuer === address;

          return {
            balance: high ? -Number(line.Balance.value) : Number(line.Balance.value),
            currency: tokenName(line.Balance.currency),
            limit: high ? line.HighLimit.value : line.LowLimit.value,
          };
        })
        .filter((line) => line.balance !== 0 || Number(line.limit) > 0),
    `${address}:${version}`,
  );

  if (lines.status === 'error') {
    return <LedgerError error={lines.error} onRetry={lines.reload} />;
  }

  if (lines.status !== 'ready' || lines.data.length === 0) {
    return null;
  }

  return (
    <div className="flex flex-col gap-2">
      <h2 className="text-xl font-semibold">
        <fbt desc="Wallet: heading of the tokens (such as dollar-based RLUSD) this wallet can receive">
          Money you can receive (such as dollar-based)
        </fbt>
      </h2>
      <ul className="flex flex-col gap-1 text-sm">
        {lines.data.map((line) => (
          <li className="flex flex-wrap gap-3" key={line.currency}>
            <span className="font-semibold">{line.currency}</span>
            <span className="tabular-nums">{line.balance}</span>
            <span className="text-base-content/70">
              <fbt desc="Wallet: the most of one token this wallet accepts">
                Receiving limit <fbt:param name="limit">{line.limit}</fbt:param>
              </fbt>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
};

// Shown once the account exists; the reserve is the part of the balance the ledger holds back from spending.
const BalanceStats = ({
  data,
  preset,
}: {
  data: Extract<AccountState, { status: 'active' }>;
  preset: ReturnType<typeof useNetwork>;
}) => (
  <div className="stats w-full border border-base-300 bg-base-200/50">
    <div className="stat min-w-0">
      <div className="stat-title whitespace-normal">
        <fbt desc="Campaign: balance">Balance</fbt>
        {isMainnet(preset) ? null : (
          <span className="ml-2 badge h-auto badge-soft py-0.5 badge-sm whitespace-normal badge-warning">
            <fbt desc="Wallet: test network badge">Testnet: test XRP has no value</fbt>
          </span>
        )}
      </div>
      <div className="stat-value font-display text-3xl break-all whitespace-normal tabular-nums">
        {formatXrp(data.balance)} <span className="text-lg">XRP</span>
      </div>
      <div className="stat-desc whitespace-normal">
        <fbt desc="Wallet: spendable balance">
          Spendable: <fbt:param name="xrp">{formatXrp(spendable(data))}</fbt:param> XRP
        </fbt>
      </div>
      <div className="stat-desc whitespace-normal">
        <fbt desc="Wallet: the part of the balance the reserve holds back, and how many settings or deposits it is for">
          Can’t be used (reserve):{' '}
          <fbt:param name="xrp">{formatXrp(data.balance - spendable(data))}</fbt:param> XRP (for{' '}
          <fbt:param name="count">{data.ownerCount}</fbt:param> settings or deposits; removing them
          returns it)
        </fbt>
      </div>
    </div>
  </div>
);

// The one place that says what the reserve is; other pages link here with /wallet#reserve.
const ReserveHelp = () => (
  <details className="collapse-arrow collapse border border-base-300" id="reserve">
    <summary className="collapse-title min-h-0 py-2 text-sm">
      <fbt desc="Wallet: disclosure explaining the reserve, the part of the balance that cannot be used">
        What is the part you can’t use (reserve)?
      </fbt>
    </summary>
    <p className="collapse-content text-sm text-base-content/80">
      <fbt desc="Wallet: what the reserve is, how much it is, and that it comes back; params are XRP amounts">
        The XRP Ledger requires every account to keep{' '}
        <fbt:param name="base">{formatXrp(BASE_RESERVE_DROPS)}</fbt:param> XRP, plus{' '}
        <fbt:param name="owner">{formatXrp(OWNER_RESERVE_DROPS)}</fbt:param> XRP for each setting or
        deposit it holds (such as receiving RLUSD, or payments made ready for no signal). This is
        not a fee: the part for a setting or deposit comes back when you remove the setting or the
        deposit is used; the first part stays for as long as the account exists.
      </fbt>
    </p>
  </details>
);

const RECENT = 5;

// The person's own history, so "check before sending again" (formatError.ts) has somewhere to look. XRP payments
// only, from the newest account_tx page. Unlike a box's totals, the payment that activated the wallet is listed.
const RecentPayments = ({ address, version }: { address: string; version: number }) => {
  const client = useClient();

  const read = useLedger(
    () =>
      readAccountTx(client, address, 1).then(
        (entries) => toFlows(address, entries, { keepActivation: true }).slice(0, RECENT),
        (error: Error) => {
          if (isMissing(error)) {
            return [];
          }

          throw error;
        },
      ),
    `${address}:${version}`,
  );

  return (
    <Card
      title={
        <fbt desc="Wallet: heading of the newest XRP payments sent and received; the param is how many at most">
          Recent payments (newest <fbt:param name="count">{RECENT}</fbt:param>)
        </fbt>
      }
    >
      {read.status === 'loading' ? (
        <LedgerLoading rows={2} />
      ) : read.status === 'error' ? (
        <LedgerError error={read.error} onRetry={read.reload} />
      ) : read.data.length === 0 ? (
        <p className="text-sm text-base-content/70">
          <fbt desc="Wallet: the newest page of the account's transactions has no XRP payment sent or received (older ones may exist)">
            No XRP payments among your newest transactions.
          </fbt>
        </p>
      ) : (
        <ul className="list">
          {read.data.map((flow) => (
            <li className="list-row items-center text-sm" key={`${flow.hash}:${flow.direction}`}>
              <span className="font-semibold tabular-nums">
                {flow.direction === 'in' ? '+' : '−'}
                {formatXrp(flow.drops)} XRP
              </span>
              <span className="list-col-grow text-base-content/70">
                <LedgerTime ms={flow.closedAt} />
              </span>
              <Link className="link" href={`/tx/${flow.hash}`}>
                <fbt desc="Give page: receipt link">Receipt</fbt>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
};

const Balance = ({ version, wallet }: { version: number; wallet: StoredWallet }) => {
  const client = useClient();
  const preset = useNetwork();
  const online = useOnline();
  const { locale } = useLocaleContext();
  const remembered = useStored(spendableAtom);
  const [now] = useState(Date.now);

  const account = useLedger(async () => {
    const at = Date.now();
    const state = await readAccount(client, wallet.address);

    // What /pay signs against offline is this same balance, so a visit here keeps it current too.
    if (state.status === 'active') {
      rememberSpendable(spendable(state), at);
    }

    return state;
  }, `${wallet.address}:${version}`);

  const budget = offlineBudget(wallet.address);
  const active = account.status === 'ready' && account.data.status === 'active';

  return (
    <div className="flex flex-col gap-3">
      {account.status !== 'ready' && !online && remembered ? (
        <div className="alert alert-soft text-sm alert-warning" role="status">
          <fbt desc="Wallet: no signal, so this is the balance remembered from the last time there was signal; the params are how long ago and the XRP that can still be signed offline">
            Offline. Balance last seen{' '}
            <fbt:param name="age">{ageLabel(remembered.at, now, locale)}</fbt:param>: you can still
            sign about <fbt:param name="xrp">{formatXrp(budget > 0n ? budget : 0n)}</fbt:param> XRP
            without signal.
          </fbt>
        </div>
      ) : account.status === 'loading' ? (
        <LedgerLoading rows={2} />
      ) : account.status === 'error' ? (
        <LedgerError error={account.error} onRetry={account.reload} />
      ) : account.data.status === 'missing' ? (
        <p className="text-sm text-base-content/70">
          {preset.faucet ? (
            <fbt desc="Wallet: unfunded account on a network with the test XRP button below">
              This wallet cannot be used yet. Press “Get test XRP” below and it is ready right away
              (it is test money, so it costs nothing).
            </fbt>
          ) : (
            <fbt desc="Wallet: unfunded account on a network without test XRP">
              This wallet cannot be used yet. Ask family or an exchange to send at least 1 XRP to
              this address, and it becomes ready to use.
            </fbt>
          )}
        </p>
      ) : (
        <>
          <BalanceStats data={account.data} preset={preset} />
          <ReserveHelp />
        </>
      )}
      <div className="grid grid-cols-2 gap-2">
        {walletActions.map(({ href, icon: Icon, label }, index) => (
          <OfflineLink
            className={buttonClasses({
              className: 'w-full',
              variant: active && index === 0 ? 'default' : 'outline',
            })}
            href={href}
            key={String(href)}
          >
            <Icon aria-hidden className="size-4" />
            {label()}
          </OfflineLink>
        ))}
      </div>
      <Faucet
        activation={faucetActivation(account)}
        address={wallet.address}
        onFunded={account.reload}
      />
    </div>
  );
};

export default function WalletPage() {
  const wallet = useWallet();
  const preset = useNetwork();
  const issuer = rlusdIssuer(preset.key);
  const [backup, setBackup] = useNewBackup();
  // Every send from this page (trust line, tickets, vouchers, receiving…) rereads what the ledger now holds.
  const [holdingsRead, rereadHoldings] = useReducer((count: number) => count + 1, 0);

  useEffect(() => {
    window.addEventListener(SENT_EVENT, rereadHoldings);

    return () => window.removeEventListener(SENT_EVENT, rereadHoldings);
  }, []);
  const router = useRouter();
  // Set by WalletRequired on the page that sent them here (a donation box form, /pay…).
  const [next] = useQueryState('next');

  const done = () => {
    setBackup(null);

    if (next) {
      void router.visit(safeNext(next));
    }
  };

  return (
    <Section title={<fbt desc="Wallet: page heading">Wallet</fbt>}>
      {backup ? (
        <WalletBackup backup={backup} onDone={done} />
      ) : wallet ? (
        <div className="grid gap-6 lg:grid-cols-2 lg:items-start">
          {/* Only a new wallet returns by itself (done); someone who came to add a setting finds the way back here. */}
          {next ? (
            <div className="alert alert-soft text-sm alert-info lg:col-span-2" role="note">
              <Link className="link" href={safeNext(next)}>
                <fbt desc="Wallet: link back to the page that sent the person here">
                  Done here? Go back to the page you came from
                </fbt>
              </Link>
            </div>
          ) : null}
          <div className="flex min-w-0 flex-col gap-6">
            <Card>
              <Balance version={holdingsRead} wallet={wallet} />
            </Card>
            <Card>
              <LedgerHoldings address={wallet.address} key={holdingsRead} />
              <Receivables address={wallet.address} />
              <ResidencePanel address={wallet.address} onChanged={rereadHoldings} />
              <MyEscrows address={wallet.address} />
              <IncomingEscrows address={wallet.address} />
              <MyVouchers address={wallet.address} />
              <TrustLines address={wallet.address} version={holdingsRead} />
              {issuer ? <AcceptRlusd account={wallet.address} issuer={issuer} /> : null}
              <WalletTickets address={wallet.address} />
              <WalletOutbox address={wallet.address} />
            </Card>
          </div>
          <div className="flex min-w-0 flex-col gap-6">
            <Card
              title={
                <fbt desc="Wallet: heading of the address and QR used to receive">
                  Your address for receiving
                </fbt>
              }
            >
              <p className="text-sm text-base-content/70">
                <fbt desc="Wallet: how to use the address and QR to receive money">
                  To receive money, show this QR to the sender, or copy the text below and send it
                  to them.
                </fbt>
              </p>
              <QrCode
                label={fbs('Wallet address QR code', 'Wallet: QR alt')}
                text={wallet.address}
              />
              <CopyText text={wallet.address} />
              <a
                className="w-fit link text-sm"
                href={explorerAccount(preset, wallet.address)}
                rel="noreferrer"
                target="_blank"
              >
                <fbt desc="Wallet: link to this account on a public ledger website (explorer)">
                  See transactions on the public ledger site
                </fbt>
              </a>
            </Card>
            <RecentPayments address={wallet.address} version={holdingsRead} />
            <OfflineReadiness />
            <Card title={<fbt desc="Wallet: show backup heading">Backup</fbt>}>
              <ShowBackup wallet={wallet} />
              <ForgetWallet />
            </Card>
          </div>
        </div>
      ) : (
        <>
          {/* A restore shows no backup (the person already has it), so it returns at once. */}
          <CreateWallet onCreated={(text) => (text ? setBackup(text) : done())} />
          <OfflineReadiness />
        </>
      )}
      <ClearDevice onWalletPage />
    </Section>
  );
}
