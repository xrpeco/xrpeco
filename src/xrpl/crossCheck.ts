import type { RpcClient } from 'xrp-dev/client';
import type { LedgerIndex } from './account.ts';
import { type Control, readControl } from './control.ts';
import { type Delegation, PAYMENT_PERMISSION, readDelegates } from './delegate.ts';

/**
 * Who can move a donation box's money, re-read from the ledger on every node we know, at one ledger both answered
 * for. Keeping the nodes apart instead of failing over is the point: an operator that answers differently is
 * reported, never smoothed over, because one node is one party's word.
 */
export type ControlCheck = {
  /** Every account that may move the money today, master key included as the account itself. */
  controllers: Array<{ account: string; kind: 'delegate' | 'master' | 'regular' | 'signer' }>;
  /** Every delegate with its permissions; only those holding Payment are among `controllers`. */
  delegates: Array<Delegation>;
  /** The ledger every agreeing node answered for. */
  ledger: { hash: string | null; index: number };
  /** Node answers that differ from the first one at the same ledger; empty when they all agree. */
  mismatches: Array<{ field: string; node: number }>;
  /** How many nodes answered at this ledger (agreeing or not), out of how many were asked; and how many of those disagreed. */
  nodes: { agreeing: number; asked: number; disagreeing: number };
};

// Every part of the answer the nodes must agree on, named so the comparison needs no key assertion.
const COMPARED = ['delegated', 'master', 'regularKey', 'signers'] as const;

// Permissions are compared too: a node that reports the same delegate allowed to do more is a different answer.
const delegatedOf = (delegates: ReadonlyArray<Delegation>) =>
  delegates
    .map((d) => `${d.delegate}:${d.permissions.toSorted().join('+')}`)
    .toSorted()
    .join(',');

const fingerprint = (control: Control, delegates: ReadonlyArray<Delegation>) => ({
  delegated: delegatedOf(delegates),
  master: String(control.master),
  regularKey: control.regularKey ?? '',
  signers: control.signers
    ? `${control.signers.quorum}:${[...control.signers.signers]
        .map(({ account, weight }) => `${account}x${weight}`)
        .sort()
        .join(',')}`
    : '',
});

const controllersOf = (control: Control, account: string, delegates: ReadonlyArray<Delegation>) => [
  ...(control.master ? [{ account, kind: 'master' as const }] : []),
  ...(control.regularKey ? [{ account: control.regularKey, kind: 'regular' as const }] : []),
  ...(control.signers?.signers ?? []).map((signer) => ({
    account: signer.account,
    kind: 'signer' as const,
  })),
  ...delegates.flatMap((delegation) =>
    delegation.permissions.includes(PAYMENT_PERMISSION)
      ? [{ account: delegation.delegate, kind: 'delegate' as const }]
      : [],
  ),
];

/**
 * Reads the first node, then asks every other node for the same ledger index so a difference is a difference in what
 * the operators hold, not in when they were asked. A node that cannot answer that ledger is left out of the count.
 */
export const crossCheckControl = async (
  nodes: ReadonlyArray<RpcClient>,
  account: string,
): Promise<ControlCheck> => {
  const [first, ...rest] = nodes;

  if (!first) {
    throw new Error('no node to read from');
  }

  const head = await readControl(first, account);
  const ledgerIndex: LedgerIndex = head.ledger.index ?? 'validated';
  const delegates = await readDelegates(first, account, ledgerIndex);
  const expected = fingerprint(head, delegates);
  const mismatches: Array<{ field: string; node: number }> = [];
  let agreeing = 1;

  const others = await Promise.all(
    rest.map(async (node, index) => {
      try {
        const control = await readControl(node, account, ledgerIndex);

        if (control.ledger.index !== head.ledger.index) {
          return null;
        }

        const theirs = fingerprint(control, await readDelegates(node, account, ledgerIndex));

        return { index: index + 1, theirs };
      } catch {
        return null;
      }
    }),
  );

  for (const other of others) {
    if (!other) {
      continue;
    }

    agreeing += 1;

    for (const field of COMPARED) {
      if (other.theirs[field] !== expected[field]) {
        mismatches.push({ field, node: other.index });
      }
    }
  }

  return {
    controllers: controllersOf(head, account, delegates),
    delegates,
    ledger: { hash: head.ledger.hash, index: head.ledger.index ?? 0 },
    mismatches,
    nodes: {
      agreeing,
      asked: nodes.length,
      disagreeing: new Set(mismatches.map((m) => m.node)).size,
    },
  };
};
