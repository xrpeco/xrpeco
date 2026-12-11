import { CircleAlert, CircleCheck } from 'lucide-react';
import type { ReactNode } from 'react';
import LedgerState from '../../ui/LedgerState.tsx';
import { isMissing } from '../../xrpl/account.ts';
import { type ControlCheck, crossCheckControl } from '../../xrpl/crossCheck.ts';
import { explorerAccount, useNetwork, useNodeClients } from '../../xrpl/network.ts';
import useLedger from '../../xrpl/useLedger.ts';

const AccountLink = ({ address }: { address: string }) => (
  <a
    className="link font-mono text-xs break-all"
    href={explorerAccount(useNetwork(), address)}
    rel="noreferrer"
    target="_blank"
  >
    {address}
  </a>
);

// A box nobody has given to yet has no account on the ledger: that is an empty box, not a failed read.
const readControlOrUnopened = (nodes: Parameters<typeof crossCheckControl>[0], account: string) =>
  crossCheckControl(nodes, account).catch((error: Error) => {
    if (isMissing(error)) {
      return null;
    }

    throw error;
  });

// Read from the ledger, not from us: anyone can check who is able to move a donation box's money. Every node we know
// is asked for the same ledger, and a node that answers differently is shown rather than hidden behind a failover.
export default function AccountControl({ account }: { account: string }) {
  const nodes = useNodeClients();
  const check = useLedger(() => readControlOrUnopened(nodes, account), account);

  return (
    <LedgerState read={check} rows={3}>
      {(data) =>
        data ? (
          <ControlReport check={data} />
        ) : (
          <p className="text-sm text-base-content/70">
            <fbt desc="Account control: the box's account does not exist on the ledger yet">
              This account is not on the ledger yet: it opens with the first gift. Until then there
              is nothing for any key to move.
            </fbt>
          </p>
        )
      }
    </LedgerState>
  );
}

const Row = ({ badge, children }: { badge: ReactNode; children: ReactNode }) => (
  <li className="list-row">
    {badge}
    <div className="flex flex-col gap-1">{children}</div>
  </li>
);

function ControlReport({ check }: { check: ControlCheck }) {
  const master = check.controllers.find(({ kind }) => kind === 'master');
  const regular = check.controllers.find(({ kind }) => kind === 'regular');
  const signers = check.controllers.filter(({ kind }) => kind === 'signer');
  const agreed = check.mismatches.length === 0 && check.nodes.agreeing > 1;

  return (
    <div className="flex flex-col gap-3">
      <ul className="list text-sm">
        {master ? (
          <Row
            badge={
              <span className="badge badge-soft badge-sm">
                <fbt desc="Account control: master key badge">Own key</fbt>
              </span>
            }
          >
            <fbt desc="Account control: master key">This address’s own key.</fbt>
          </Row>
        ) : null}
        {regular ? (
          <Row
            badge={
              <span className="badge badge-soft badge-sm badge-warning">
                <fbt desc="Account control: regular key badge">Second key</fbt>
              </span>
            }
          >
            <span>
              <fbt desc="Account control: regular key">Another key can also move the money:</fbt>{' '}
              <AccountLink address={regular.account} />
            </span>
          </Row>
        ) : null}
        {signers.length > 0 ? (
          <Row
            badge={
              <span className="badge badge-soft badge-sm">
                <fbt desc="Account control: multisign badge">Multi-sign</fbt>
              </span>
            }
          >
            {signers.map(({ account: signer }) => (
              <AccountLink address={signer} key={signer} />
            ))}
          </Row>
        ) : null}
        {check.delegates.map((delegation) => (
          <Row
            badge={
              <span className="badge badge-soft badge-sm badge-info">
                <fbt desc="Account control: delegate badge">Acting for</fbt>
              </span>
            }
            key={delegation.delegate}
          >
            <span>
              <fbt desc="Account control: delegate">
                This account may do{' '}
                <fbt:param name="permissions">{delegation.permissions.join(', ')}</fbt:param> for
                the box:
              </fbt>{' '}
              <AccountLink address={delegation.delegate} />
            </span>
          </Row>
        ))}
        {check.controllers.length === 0 ? (
          <Row
            badge={
              <span className="badge badge-soft badge-sm">
                <fbt desc="Account control: blackholed badge">No key</fbt>
              </span>
            }
          >
            <fbt desc="Account control: blackholed">Nobody can move this money any more.</fbt>
          </Row>
        ) : null}
      </ul>

      {check.mismatches.length > 0 ? (
        <div className="alert items-start alert-soft py-2 text-xs alert-warning" role="status">
          <CircleAlert aria-hidden className="size-4 shrink-0" />
          <span>
            <fbt desc="Account control: nodes disagree">
              <fbt:param name="count">{check.nodes.disagreeing}</fbt:param> of the servers we asked
              answered differently for this ledger. Check the address on an explorer before giving.
            </fbt>
          </span>
        </div>
      ) : null}

      <p className="flex items-start gap-1.5 text-xs text-base-content/70">
        {agreed ? <CircleCheck aria-hidden className="size-3.5 shrink-0 text-success" /> : null}
        <span>
          <fbt desc="Account control: provenance of this answer">
            Read from ledger{' '}
            <fbt:param name="ledger">{check.ledger.index.toLocaleString('en-US')}</fbt:param> on{' '}
            <fbt:param name="agreeing">{check.nodes.agreeing}</fbt:param> of{' '}
            <fbt:param name="asked">{check.nodes.asked}</fbt:param> servers. It says nothing about
            any later ledger.
          </fbt>
        </span>
      </p>
    </div>
  );
}
