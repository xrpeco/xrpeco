import { fbs } from 'fbtee';
import { type ReactNode, useId, useState } from 'react';
import useTask from '../lib/useTask.ts';
import { useContacts } from '../social/contacts.ts';
import { OWNER_RESERVE_DROPS, readAccount, spendable } from '../xrpl/account.ts';
import {
  canPayFor,
  delegatedPaymentTx,
  delegateProblem,
  delegateSetTx,
  isLargePayment,
  PAYMENT_PERMISSION,
  readDelegates,
} from '../xrpl/delegate.ts';
import {
  explorerAccount,
  explorerTx,
  formatXrp,
  parseXrp,
  useClient,
  useNetwork,
} from '../xrpl/network.ts';
import { useSend } from '../xrpl/send.ts';
import useLedger, { type LedgerRead } from '../xrpl/useLedger.ts';
import { useWallet } from '../xrpl/walletStore.ts';
import { Button } from './Button.tsx';
import Card from './Card.tsx';
import ConfirmDialog from './ConfirmDialog.tsx';
import { payableDrops } from './delegationForm.ts';
import ErrorText from './ErrorText.tsx';
import Input from './Input.tsx';
import XrpInput from './XrpInput.tsx';

// Contact name (if saved), the address, and a ledger link, so the person is never just a string of letters.
function Party({ address }: { address: string }) {
  const name = useContacts().find((contact) => contact.address === address)?.name;
  const preset = useNetwork();

  return (
    <span className="flex min-w-0 flex-col">
      {name ? <span className="font-semibold">{name}</span> : null}
      <a
        className="link font-mono text-xs break-all"
        href={explorerAccount(preset, address)}
        rel="noreferrer"
        target="_blank"
      >
        {address}
      </a>
    </span>
  );
}

const permissionLabel = (permission: string) =>
  permission === PAYMENT_PERMISSION
    ? fbs('Send payments', 'Delegation: Payment permission label')
    : permission;

const problemText = (problem: 'invalid' | 'self') =>
  problem === 'self'
    ? fbs('This is your own address.', 'Delegation: delegate is self')
    : fbs('Not a valid XRP Ledger address (starts with r).', 'Delegation: invalid address');

function ReceiptLink({ children, hash }: { children: ReactNode; hash: string }) {
  const preset = useNetwork();

  return (
    <div className="alert alert-soft text-sm alert-success" role="status">
      <span className="min-w-0">
        {children}{' '}
        <a
          className="link font-mono break-all"
          href={explorerTx(preset, hash)}
          rel="noreferrer"
          target="_blank"
        >
          <fbt desc="Delegation: receipt link">View on the ledger</fbt>
        </a>
      </span>
    </div>
  );
}

type Delegates = Awaited<ReturnType<typeof readDelegates>>;
type DelegateRead = LedgerRead<Delegates> & { reload: () => void };

function DelegateList({
  delegates,
  onRevoke,
  pending,
}: {
  delegates: DelegateRead;
  onRevoke: (address: string) => void;
  pending: boolean;
}) {
  if (delegates.status === 'loading') {
    return (
      <p className="flex items-center gap-2 text-sm text-base-content/70" role="status">
        <span aria-hidden className="loading loading-xs loading-spinner" />
        <fbt desc="Delegation: loading delegates">Reading the ledger…</fbt>
      </p>
    );
  }

  if (delegates.status === 'error') {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <ErrorText error={delegates.error} />
        <Button onClick={delegates.reload} size="xs" variant="outline">
          <fbt desc="Delegation: retry reading delegates">Try again</fbt>
        </Button>
      </div>
    );
  }

  if (delegates.data.length === 0) {
    return (
      <p className="text-sm text-base-content/70">
        <fbt desc="Delegation: nobody allowed">Nobody can pay on behalf of this account.</fbt>
      </p>
    );
  }

  return (
    <ul
      aria-label={fbs('Allowed helpers', 'Delegation: delegate list label')}
      className="flex flex-col divide-y divide-base-300"
    >
      {delegates.data.map((entry) => (
        <li className="flex flex-wrap items-center gap-2 py-2" key={entry.delegate}>
          <span className="min-w-0 flex-1">
            <Party address={entry.delegate} />
          </span>
          {entry.permissions.map((permission) => (
            <span className="badge badge-sm" key={permission}>
              {permissionLabel(permission)}
            </span>
          ))}
          <Button
            disabled={pending}
            onClick={() => onRevoke(entry.delegate)}
            size="sm"
            variant="outline"
          >
            <fbt desc="Delegation: revoke button">Revoke</fbt>
          </Button>
        </li>
      ))}
    </ul>
  );
}

function GrantDialog({
  address,
  onCancel,
  onConfirm,
  reserve,
}: {
  address: string;
  onCancel: () => void;
  onConfirm: () => void;
  reserve: string;
}) {
  return (
    <ConfirmDialog
      confirm={<fbt desc="Delegation: confirm grant button">Allow</fbt>}
      onCancel={onCancel}
      onConfirm={onConfirm}
      title={<fbt desc="Delegation: confirm grant heading">Let this person pay for you?</fbt>}
    >
      <Party address={address} />
      <ul className="list text-sm">
        <li className="list-row px-0 py-1.5">
          <fbt desc="Delegation: grant can do">
            They can send XRP or any token this account holds (RLUSD, vouchers) to anyone, any
            amount, as many times as they like, until you revoke. They sign with their own key and
            pay the network fee.
          </fbt>
        </li>
        <li className="list-row px-0 py-1.5">
          <fbt desc="Delegation: grant cannot do">
            They cannot change your keys or settings, or do anything other than send payments.
          </fbt>
        </li>
        <li className="list-row px-0 py-1.5 font-semibold text-warning">
          <fbt desc="Delegation: grant has no cap">
            There is no spending limit. The XRP Ledger has none for helpers, so xrpeco cannot set
            one.
          </fbt>
        </li>
        <li className="list-row px-0 py-1.5">
          <fbt desc="Delegation: grant reserve cost">
            Cost: <fbt:param name="reserve">{reserve}</fbt:param> XRP of this account is held as a
            reserve while they are allowed, and freed when you revoke.
          </fbt>
        </li>
        <li className="list-row px-0 py-1.5">
          <fbt desc="Delegation: how to revoke">
            To stop it, press Revoke in this list. It takes effect within seconds.
          </fbt>
        </li>
      </ul>
    </ConfirmDialog>
  );
}

function RevokeDialog({
  address,
  onCancel,
  onConfirm,
  reserve,
}: {
  address: string;
  onCancel: () => void;
  onConfirm: () => void;
  reserve: string;
}) {
  return (
    <ConfirmDialog
      confirm={<fbt desc="Delegation: confirm revoke button">Revoke</fbt>}
      danger
      onCancel={onCancel}
      onConfirm={onConfirm}
      title={<fbt desc="Delegation: confirm revoke heading">Stop this person paying for you?</fbt>}
    >
      <Party address={address} />
      <p className="text-sm">
        <fbt desc="Delegation: revoke effect">
          They will no longer be able to send from this account. The
          <fbt:param name="reserve">{reserve}</fbt:param> XRP reserve is freed.
        </fbt>
      </p>
    </ConfirmDialog>
  );
}

// Grant, list and revoke on-ledger Payment permission for the connected wallet (`account`).
export function DelegatesEditor({ account, title }: { account: string; title: ReactNode }) {
  const client = useClient();
  const { send } = useSend();
  const { error, pending, run } = useTask();
  const [delegate, setDelegate] = useState('');
  const [asking, setAsking] = useState<{ address: string; grant: boolean } | null>(null);
  const [done, setDone] = useState<{ grant: boolean; hash: string } | null>(null);
  const delegates = useLedger(() => readDelegates(client, account), account);
  const address = delegate.trim();
  const problem = address ? delegateProblem({ address, owner: account }) : null;
  const reserve = formatXrp(OWNER_RESERVE_DROPS);
  const problemId = useId();

  const apply = ({ address: to, grant }: { address: string; grant: boolean }) => {
    setAsking(null);
    run(async () => {
      setDone(null);

      // The dialog above already asked; on mainnet a second, generic prompt would only repeat it.
      const result = await send(delegateSetTx(account, to, grant ? [PAYMENT_PERMISSION] : []), {
        confirmed: true,
      });

      setDone({ grant, hash: result.hash });
      setDelegate('');
      delegates.reload();
    });
  };

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <h3 className="font-semibold">{title}</h3>
      <div className="alert alert-soft text-sm alert-info" role="note">
        <span>
          <fbt desc="Delegation: safer pattern advice">
            The XRP Ledger cannot limit how much a helper sends, so allow only people you trust.
            Safer: keep only what they should spend in this account and move the rest elsewhere, or
            give them a small wallet of their own and send it just what they need.
          </fbt>
        </span>
      </div>
      <form
        className="flex flex-col gap-1"
        onSubmit={(event) => {
          event.preventDefault();

          if (address && !problem) {
            setAsking({ address, grant: true });
          }
        }}
      >
        <div className="flex flex-wrap gap-2">
          <Input
            aria-describedby={problem ? problemId : undefined}
            aria-invalid={problem ? true : undefined}
            aria-label={fbs('Address to allow', 'Delegation: delegate address label')}
            autoCapitalize="off"
            autoComplete="off"
            autoCorrect="off"
            className="min-w-0 flex-1 font-mono"
            onChange={(event) => setDelegate(event.target.value)}
            placeholder="r…"
            spellCheck={false}
            value={delegate}
          />
          <Button disabled={pending || !address || problem !== null} size="sm" type="submit">
            <fbt desc="Delegation: grant button">Allow payments</fbt>
          </Button>
        </div>
        {problem ? (
          <p className="text-sm text-error" id={problemId}>
            {problemText(problem)}
          </p>
        ) : null}
      </form>
      <DelegateList
        delegates={delegates}
        onRevoke={(address) => setAsking({ address, grant: false })}
        pending={pending}
      />
      {pending ? (
        <p className="flex items-center gap-2 text-sm" role="status">
          <span aria-hidden className="loading loading-xs loading-spinner" />
          <fbt desc="Delegation: sending DelegateSet">Sending to the ledger…</fbt>
        </p>
      ) : null}
      {done ? (
        <ReceiptLink hash={done.hash}>
          {done.grant ? (
            <fbt desc="Delegation: granted">Allowed.</fbt>
          ) : (
            <fbt desc="Delegation: revoked">Revoked.</fbt>
          )}
        </ReceiptLink>
      ) : null}
      <ErrorText error={error} />
      {asking?.grant ? (
        <GrantDialog
          address={asking.address}
          onCancel={() => setAsking(null)}
          onConfirm={() => apply(asking)}
          reserve={reserve}
        />
      ) : asking ? (
        <RevokeDialog
          address={asking.address}
          onCancel={() => setAsking(null)}
          onConfirm={() => apply(asking)}
          reserve={reserve}
        />
      ) : null}
    </div>
  );
}

const readDelegateView = async (
  client: ReturnType<typeof useClient>,
  account: string,
  me: string,
) => {
  const [delegations, state] = await Promise.all([
    readDelegates(client, account),
    readAccount(client, account),
  ]);

  return { allowed: canPayFor(delegations, me), available: spendable(state) };
};

type DelegateView = Awaited<ReturnType<typeof readDelegateView>>;

// Shown only when `explain` is set; otherwise the form stays hidden until the wallet is allowed.
function PermissionStatus({ view }: { view: LedgerRead<DelegateView> }) {
  if (view.status === 'loading') {
    return (
      <p className="flex items-center gap-2 text-sm text-base-content/70" role="status">
        <span aria-hidden className="loading loading-xs loading-spinner" />
        <fbt desc="Delegation: checking permission">Checking the ledger…</fbt>
      </p>
    );
  }

  if (view.status === 'error') {
    return <ErrorText error={view.error} />;
  }

  return (
    <p className="text-sm text-base-content/70" role="status">
      <fbt desc="Delegation: not allowed">
        This account has not allowed your wallet to pay for it.
      </fbt>
    </p>
  );
}

function DestinationField({
  onChange,
  problem,
  problemId,
  value,
}: {
  onChange: (value: string) => void;
  problem: ReturnType<typeof delegateProblem>;
  problemId: string;
  value: string;
}) {
  return (
    <div className="flex flex-col gap-1">
      <Input
        aria-describedby={problem ? problemId : undefined}
        aria-invalid={problem ? true : undefined}
        aria-label={fbs('Pay to address', 'Delegation: destination label')}
        autoCapitalize="off"
        autoComplete="off"
        autoCorrect="off"
        className="font-mono"
        onChange={(event) => onChange(event.target.value)}
        placeholder="r…"
        spellCheck={false}
        value={value}
      />
      {problem ? (
        <p className="text-sm text-error" id={problemId}>
          {problem === 'self'
            ? fbs(
                'This is the account the money comes from.',
                'Delegation: destination is the owner',
              )
            : problemText(problem)}
        </p>
      ) : null}
    </div>
  );
}

function LargePaymentDialog({
  drops,
  onCancel,
  onConfirm,
  to,
}: {
  drops: bigint;
  onCancel: () => void;
  onConfirm: () => void;
  to: string;
}) {
  return (
    <ConfirmDialog
      confirm={<fbt desc="Delegation: confirm large payment button">Send</fbt>}
      onCancel={onCancel}
      onConfirm={onConfirm}
      title={<fbt desc="Delegation: large payment heading">This is a large payment</fbt>}
    >
      <p className="text-lg font-semibold">
        <fbt desc="Delegation: large payment amount">
          <fbt:param name="xrp">{formatXrp(drops)}</fbt:param> XRP
        </fbt>
      </p>
      <Party address={to} />
      <p className="text-sm">
        <fbt desc="Delegation: large payment warning">
          This money belongs to someone else and cannot be taken back once sent. Check the address
          and amount with them first.
        </fbt>
      </p>
    </ConfirmDialog>
  );
}

// The money moves from `account`; the connected wallet signs as `Delegate` and pays the network fee. `explain` shows
// why the form is missing (the relative lookup); otherwise nothing renders unless the wallet is allowed.
export function PayOnBehalf({
  account,
  explain = false,
  title,
}: {
  account: string;
  explain?: boolean;
  title: ReactNode;
}) {
  const client = useClient();
  const wallet = useWallet();
  const { send } = useSend();
  const { error, pending, run } = useTask();
  const [destination, setDestination] = useState('');
  const [amount, setAmount] = useState('');
  const [asking, setAsking] = useState(false);
  const problemId = useId();
  const [paid, setPaid] = useState<{ drops: bigint; hash: string; to: string } | null>(null);

  const view = useLedger(
    wallet ? () => readDelegateView(client, account, wallet.address) : null,
    `${account}:${wallet?.address}`,
  );

  const drops = parseXrp(amount);
  const to = destination.trim();
  const toProblem = to ? delegateProblem({ address: to, owner: account }) : null;

  if (!wallet || view.status !== 'ready' || !view.data.allowed) {
    if (!explain || !wallet) {
      return null;
    }

    return (
      <Card title={title}>
        <PermissionStatus view={view} />
      </Card>
    );
  }

  const { available } = view.data;
  const payable = payableDrops({ available, drops, hasProblem: toProblem !== null, to });
  const tooMuch = drops !== null && drops > available;
  const availableXrp = formatXrp(available > 0n ? available : 0n);

  const pay = (confirmed: boolean) => {
    setAsking(false);
    run(async () => {
      if (!drops) {
        return;
      }

      setPaid(null);

      const result = await send(
        delegatedPaymentTx({ account, delegate: wallet.address, destination: to, drops }),
        { confirmed },
      );

      setPaid({ drops, hash: result.hash, to });
      setDestination('');
      setAmount('');
      view.reload();
    });
  };

  return (
    <Card title={title}>
      <form
        className="flex min-w-0 flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();

          if (payable === null) {
            return;
          }

          if (isLargePayment(payable, available)) {
            setAsking(true);
          } else {
            pay(false);
          }
        }}
      >
        <p className="text-sm text-base-content/70">
          <fbt desc="Delegation: on-behalf explanation">
            The money leaves this account; your wallet signs and pays the network fee.
          </fbt>
        </p>
        <Party address={account} />
        <p className="text-sm">
          <fbt desc="Delegation: owner available balance">
            This account can send <fbt:param name="xrp">{availableXrp}</fbt:param> XRP now.
          </fbt>
        </p>
        <DestinationField
          onChange={setDestination}
          problem={toProblem}
          problemId={problemId}
          value={destination}
        />
        <XrpInput
          className="w-full sm:w-48"
          label={fbs('Amount in XRP', 'Delegation: amount label')}
          onChange={setAmount}
          placeholder="1"
          value={amount}
        />
        {tooMuch ? (
          <p className="text-sm text-error" role="alert">
            <fbt desc="Delegation: over available balance">More than this account can send.</fbt>
          </p>
        ) : null}
        <Button disabled={pending || payable === null} size="sm" type="submit">
          <fbt desc="Delegation: pay on behalf button">Pay from this account</fbt>
        </Button>
        {paid ? (
          <ReceiptLink hash={paid.hash}>
            <fbt desc="Delegation: paid on behalf receipt">
              Sent <fbt:param name="xrp">{formatXrp(paid.drops)}</fbt:param> XRP to
              <fbt:param name="to">{paid.to}</fbt:param>.
            </fbt>
          </ReceiptLink>
        ) : null}
        <ErrorText error={error} />
      </form>
      {asking && drops ? (
        <LargePaymentDialog
          drops={drops}
          onCancel={() => setAsking(false)}
          onConfirm={() => pay(true)}
          to={to}
        />
      ) : null}
    </Card>
  );
}

export const BoxStaffPay = ({ account }: { account: string }) => (
  <PayOnBehalf
    account={account}
    title={<fbt desc="Campaign: staff pay from box heading">Pay from the box (staff)</fbt>}
  />
);
