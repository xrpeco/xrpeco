import { fbs } from 'fbtee';
import { CircleCheck, House, LifeBuoy } from 'lucide-react';
import * as v from 'valibot';
import { newestSafety } from '../social/contacts.ts';
import { ANPI_STATUSES, type AnpiStatus } from '../xrpl/anpi.ts';
import useLedger from '../xrpl/useLedger.ts';

// Strings, not elements: callers also need them for `aria-label`.
export const anpiLabels: Record<AnpiStatus, () => string> = {
  EVACUATED: () => fbs('Evacuated', 'Safety status: evacuated'),
  NEED_HELP: () => fbs('Needs help', 'Safety status: needs help'),
  SAFE: () => fbs('Safe', 'Safety status: safe'),
};

const badges: Record<AnpiStatus, string> = {
  EVACUATED: 'badge badge-lg badge-info gap-1.5',
  NEED_HELP: 'badge badge-lg badge-error gap-1.5',
  SAFE: 'badge badge-lg badge-success gap-1.5',
};

// An icon beside the word, so the status never rests on colour alone.
const statusIcon = { EVACUATED: House, NEED_HELP: LifeBuoy, SAFE: CircleCheck } as const;

export default function AnpiBadge({ status }: { status: AnpiStatus }) {
  const Icon = statusIcon[status];

  return (
    <span className={badges[status]}>
      <Icon aria-hidden className="size-4" />
      {anpiLabels[status]()}
    </span>
  );
}

// `at` is in every stored row; optional so an answer without it still shows the status (it then never outranks a post).
const anpiStatus = v.object({ at: v.optional(v.number(), 0), status: v.picklist(ANPI_STATUSES) });

const readStatus = async (address: string) => {
  const response = await fetch(`/api/anpi?${new URLSearchParams({ address })}`);

  if (response.status === 404) {
    return null;
  }

  if (!response.ok) {
    throw new Error(String(response.status));
  }

  return v.parse(anpiStatus, await response.json());
};

/**
 * The latest published status of an address, or "Unknown" when none was posted or it cannot be fetched. A SAFE
 * board post newer than the report (`safePostAt`, Unix seconds) counts as "Safe".
 */
export const LatestAnpiBadge = ({
  address,
  safePostAt,
}: {
  address: string;
  safePostAt?: number;
}) => {
  const status = useLedger(() => readStatus(address), address);
  const shown = status.status === 'ready' ? newestSafety(status.data, safePostAt) : null;

  if (shown) {
    return <AnpiBadge status={shown} />;
  }

  if (status.status === 'error') {
    // A failed lookup is not "no report": the family member may well have posted one.
    return (
      <button className="btn btn-soft btn-warning" onClick={status.reload} type="button">
        <fbt desc="Contacts: safety lookup failed, tap to retry">Could not check. Tap to retry</fbt>
      </button>
    );
  }

  return (
    <span className="badge badge-ghost badge-lg">
      {status.status === 'loading' ? (
        <span
          aria-label={fbs('Loading', 'Contacts: safety loading')}
          className="loading loading-xs loading-dots"
          role="status"
        />
      ) : (
        <fbt desc="Contacts: safety unknown">Unknown</fbt>
      )}
    </span>
  );
};
