import { fbs } from 'fbtee';
import { NotebookPen, Send } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useFateClient, view } from 'react-fate';
import { fetch as fetchRoute } from 'void/client';
import { signProof, uploadPhoto } from '../../campaign/proof.ts';
import { proofName, reportProofName } from '../../campaign/proofName.ts';
import { UPDATE_TX_MAX } from '../../fate/campaignLimits.ts';
import { unsaved } from '../../fate/client.tsx';
import type { Campaign } from '../../fate/views.ts';
import { MUNICIPALITY_NAMES, type Residence, residenceOf } from '../../identity/residence.ts';
import cx from '../../lib/cx.tsx';
import useTask from '../../lib/useTask.ts';
import { photoUrl, preparePhoto, type Photo } from '../../social/photo.ts';
import { Button } from '../../ui/Button.tsx';
import ErrorText from '../../ui/ErrorText.tsx';
import Input, { NO_ZOOM, TextArea } from '../../ui/Input.tsx';
import { LedgerTime } from '../../ui/Ledger.tsx';
import { methodLabel } from '../../ui/ResidencePanel.tsx';
import { readCredential } from '../../xrpl/credential.ts';
import { shortAddress, useClient } from '../../xrpl/network.ts';
import useLedger from '../../xrpl/useLedger.ts';
import type { SpendingPayout } from '../payout.ts';
import type { reportSignature } from '../proofName.ts';

type CampaignUpdate = {
  body: string;
  /** The IPFS copy with the box key's signature over the contents; null when it was not pinned. */
  cid: string | null;
  createdAt: number;
  id: string;
  photo: string | null;
  signature: ReturnType<typeof reportSignature>;
  txHashes: Array<string>;
};

const UpdateResultView = view<Campaign>()({ id: true });
const BODY_MAX = 1000;

type Residents = ReadonlyMap<string, Residence>;

// ponytail: one ledger read per payee, the first 20 payees only; a box paying hundreds would want the register to
// publish a list instead.
const RESIDENT_LOOKUPS = 20;

/** Which payees hold residence from the municipality's register: what donors can check without learning who they are. */
const useResidents = (addresses: ReadonlyArray<string>) => {
  const client = useClient();
  const key = addresses.slice(0, RESIDENT_LOOKUPS).join(',');

  const read = useLedger(
    key === ''
      ? null
      : async () => {
          const { issuer } = await fetchRoute('/api/authority');

          if (!issuer) {
            return new Map<string, Residence>();
          }

          const found = await Promise.all(
            key.split(',').map(async (subject) => {
              const credential = await readCredential(client, { issuer, kind: 'JUMIN', subject });
              const residence = credential ? residenceOf(credential) : null;

              return residence ? ([subject, residence] as const) : null;
            }),
          );

          return new Map(found.filter((entry) => entry !== null));
        },
    `residents:${key}`,
  );

  return read.status === 'ready' ? read.data : new Map<string, Residence>();
};

const Payee = ({
  address,
  labels,
  residents,
}: {
  address: string;
  labels: ReadonlyMap<string, string>;
  residents: Residents;
}) => {
  const residence = residents.get(address);

  return (
    <span className="flex flex-wrap items-baseline gap-x-2">
      {labels.get(address) ?? (
        <span className="text-base-content/70 italic">
          <fbt desc="Spending timeline: payee without an organizer label">unlabelled</fbt>
        </span>
      )}
      <span className="font-mono text-xs text-base-content/70">{shortAddress(address)}</span>
      {residence ? (
        <span className="badge badge-soft badge-sm badge-success">
          <fbt desc="Spending timeline: the payee holds a residence credential; params are the ward and the document kind">
            Resident of{' '}
            <fbt:param name="place">
              {MUNICIPALITY_NAMES.get(residence.municipality) ?? residence.municipality}
            </fbt:param>{' '}
            (<fbt:param name="method">{methodLabel(residence.method)}</fbt:param>)
          </fbt>
        </span>
      ) : null}
    </span>
  );
};

const Payout = ({
  flow,
  labels,
  residents,
}: {
  flow: SpendingPayout;
  labels: ReadonlyMap<string, string>;
  residents: Residents;
}) => (
  <a
    className="flex flex-wrap items-baseline justify-between gap-2 rounded-field text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
    href={`/tx/${flow.hash}`}
  >
    <Payee address={flow.counterparty} labels={labels} residents={residents} />
    <span className="tabular-nums">
      −{flow.amount} {flow.currency}
    </span>
  </a>
);

// Checked in the browser from the proof D1 keeps, so a reader need not trust the IPFS copy or the server's word.
const ReportSignature = ({ signature }: { signature: CampaignUpdate['signature'] }) =>
  signature === 'checked' ? (
    <span className="badge h-auto w-fit badge-soft badge-sm badge-success">
      <fbt desc="Spending timeline: the report's signature was checked against the box account">
        Signature checked against the box account
      </fbt>
    </span>
  ) : signature === 'failed' ? (
    <span className="badge h-auto w-fit badge-soft badge-sm badge-warning" role="alert">
      <fbt desc="Spending timeline: the report's stored signature does not match the box account">
        Signature does not match the box account
      </fbt>
    </span>
  ) : (
    <span className="text-xs text-base-content/70">
      <fbt desc="Spending timeline: a report posted before signatures were kept">
        No signature kept for this report
      </fbt>
    </span>
  );

type Entry =
  | { at: number; kind: 'update'; update: CampaignUpdate }
  | { at: number; flow: SpendingPayout; kind: 'payout' };

// Reports and payouts in one time line: a payout no report cites stands alone, so silence is visible too.
export function SpendingTimeline({
  labels,
  payouts,
  updates,
}: {
  labels: ReadonlyMap<string, string>;
  payouts: ReadonlyArray<SpendingPayout>;
  updates: ReadonlyArray<CampaignUpdate>;
}) {
  const cited = new Set(updates.flatMap((update) => update.txHashes));
  const byHash = new Map(payouts.map((flow) => [flow.hash, flow]));
  const residents = useResidents([...new Set(payouts.map((flow) => flow.counterparty))]);

  const entries: Array<Entry> = [
    ...updates.map((update) => ({ at: update.createdAt, kind: 'update' as const, update })),
    ...payouts
      .filter((flow) => !cited.has(flow.hash))
      .map((flow) => ({ at: flow.closedAt ?? 0, flow, kind: 'payout' as const })),
  ].sort((a, b) => b.at - a.at);

  if (entries.length === 0) {
    return (
      <p className="rounded-box border border-dashed border-base-300 bg-base-200/30 px-4 py-6 text-center text-sm text-base-content/75">
        <fbt desc="Spending timeline: empty">No payouts or reports yet.</fbt>
      </p>
    );
  }

  return (
    <ul className="timeline timeline-vertical timeline-compact timeline-snap-icon">
      {entries.map((entry, index) => (
        <li key={entry.kind === 'update' ? entry.update.id : entry.flow.hash}>
          {index > 0 ? <hr /> : null}
          <div className="timeline-middle">
            {entry.kind === 'update' ? (
              <NotebookPen aria-hidden className="size-4" />
            ) : (
              <Send aria-hidden className="size-4 text-base-content/70" />
            )}
          </div>
          <div className="timeline-end mb-4 flex w-full min-w-0 flex-col gap-2 timeline-box transition-colors hover:border-base-content/20">
            <span className="text-xs text-base-content/70">
              {entry.kind === 'update' ? (
                <fbt desc="Spending timeline: organizer report label">Organizer report</fbt>
              ) : (
                <fbt desc="Spending timeline: payout without report label">Payout</fbt>
              )}{' '}
              · <LedgerTime ms={entry.at || null} />
            </span>
            {entry.kind === 'update' ? (
              <>
                <p className="whitespace-pre-line">{entry.update.body}</p>
                {entry.update.photo ? (
                  <img
                    alt=""
                    className="max-h-64 w-fit rounded-box object-cover"
                    loading="lazy"
                    src={photoUrl(entry.update.photo)}
                  />
                ) : null}
                {entry.update.txHashes.map((hash) => {
                  const flow = byHash.get(hash);

                  return flow ? (
                    <Payout flow={flow} key={hash} labels={labels} residents={residents} />
                  ) : (
                    <a className="link font-mono text-xs break-all" href={`/tx/${hash}`} key={hash}>
                      {hash}
                    </a>
                  );
                })}
                <ReportSignature signature={entry.update.signature} />
                {entry.update.cid ? (
                  <a
                    className="w-fit link text-xs"
                    href={`https://ipfs.io/ipfs/${entry.update.cid}`}
                    rel="noopener noreferrer"
                    target="_blank"
                  >
                    <fbt desc="Spending timeline: link to the IPFS copy of a report with the box's signature">
                      Signed copy on IPFS
                    </fbt>
                  </a>
                ) : null}
              </>
            ) : (
              <Payout flow={entry.flow} labels={labels} residents={residents} />
            )}
          </div>
          {index < entries.length - 1 ? <hr /> : null}
        </li>
      ))}
    </ul>
  );
}

// Both forms need the organizer's login (the session owns the campaign) and the campaign wallet's passkey.
export function SpendingReportForm({
  campaignId,
  onPosted,
  payouts,
}: {
  campaignId: string;
  onPosted?: () => void;
  payouts: ReadonlyArray<SpendingPayout>;
}) {
  const fate = useFateClient();
  const { error, pending, run } = useTask();
  const [body, setBody] = useState('');
  const [hashes, setHashes] = useState<ReadonlySet<string>>(new Set());
  const [photo, setPhoto] = useState<Photo | null>(null);
  // The file input is uncontrolled: a new key empties its shown file name after the report is posted.
  const [fileKey, setFileKey] = useState(0);
  // `preparePhoto` makes an object URL: release it when the photo changes or the form goes.
  useEffect(() => (photo ? () => URL.revokeObjectURL(photo.url) : undefined), [photo]);

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        run(async () => {
          const photoHash = photo ? await uploadPhoto(photo) : undefined;
          const txHashes = [...hashes];

          const result = await unsaved(fate.mutations.campaign.postUpdate)({
            input: {
              body,
              id: campaignId,
              photo: photoHash,
              txHashes,
              ...(await signProof(
                reportProofName(campaignId, { body, photo: photoHash ?? null, txHashes }),
              )),
            },
            view: UpdateResultView,
          });

          if (result.error) {
            throw new Error(result.error.message);
          }

          setBody('');
          setHashes(new Set());
          setPhoto(null);
          setFileKey((key) => key + 1);
          onPosted?.();
        });
      }}
    >
      <TextArea
        aria-label={fbs('What the money was spent on', 'Spending report: body label')}
        maxLength={BODY_MAX}
        onChange={(event) => setBody(event.target.value)}
        placeholder={fbs('What the money was spent on', 'Spending report: body label')}
        required
        value={body}
      />
      {payouts.length > 0 ? (
        <fieldset className="fieldset">
          <legend className="fieldset-legend">
            <fbt desc="Spending report: cited payouts legend">Payouts this report explains</fbt>
          </legend>
          {payouts.map((flow) => (
            <label className="label gap-2" key={flow.hash}>
              <input
                checked={hashes.has(flow.hash)}
                className="checkbox checkbox-sm"
                disabled={!hashes.has(flow.hash) && hashes.size >= UPDATE_TX_MAX}
                onChange={(event) => {
                  const next = new Set(hashes);

                  if (event.target.checked) {
                    next.add(flow.hash);
                  } else {
                    next.delete(flow.hash);
                  }

                  setHashes(next);
                }}
                type="checkbox"
              />
              <span className="font-mono text-xs">
                {flow.counterparty.slice(0, 8)}… −{flow.amount} {flow.currency}
              </span>
            </label>
          ))}
        </fieldset>
      ) : null}
      <input
        accept="image/*"
        aria-label={fbs('Receipt or photo (optional)', 'Spending report: photo label')}
        className={cx('file-input w-full', NO_ZOOM)}
        key={fileKey}
        onChange={(event) => {
          const file = event.target.files?.[0];

          setPhoto(null);

          if (file) {
            run(async () => setPhoto(await preparePhoto(file)));
          }
        }}
        type="file"
      />
      <Button className="w-fit" disabled={pending || !body.trim()} type="submit">
        {pending ? <span aria-hidden className="loading loading-xs loading-spinner" /> : null}
        <fbt desc="Spending report: submit">Sign and post report</fbt>
      </Button>
      <ErrorText error={error} />
    </form>
  );
}

export function PayeeLabelForm({
  campaignId,
  labels,
  onSaved,
  payouts,
}: {
  campaignId: string;
  labels: ReadonlyMap<string, string>;
  onSaved: () => void;
  payouts: ReadonlyArray<SpendingPayout>;
}) {
  const fate = useFateClient();
  const { error, pending, run } = useTask();
  const addresses = [...new Set(payouts.map((flow) => flow.counterparty))];
  const [address, setAddress] = useState('');
  // Payouts arrive after the first render, so an unset or stale choice falls back to the first payee shown.
  const selected = addresses.includes(address) ? address : (addresses[0] ?? '');
  const [label, setLabel] = useState('');

  if (addresses.length === 0) {
    return null;
  }

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        run(async () => {
          const result = await unsaved(fate.mutations.campaign.labelPayee)({
            input: {
              address: selected,
              id: campaignId,
              label,
              ...(await signProof(proofName('labelPayee', campaignId))),
            },
            view: UpdateResultView,
          });

          if (result.error) {
            throw new Error(result.error.message);
          }

          setLabel('');
          onSaved();
        });
      }}
    >
      <select
        aria-label={fbs('Payee address', 'Payee label: address select')}
        className={cx('select w-full', NO_ZOOM)}
        onChange={(event) => setAddress(event.target.value)}
        value={selected}
      >
        {addresses.map((option) => (
          <option key={option} value={option}>
            {option} {labels.get(option) ? `(${labels.get(option)})` : ''}
          </option>
        ))}
      </select>
      <Input
        aria-label={fbs('Who this is, e.g. "Kumamoto food bank"', 'Payee label: label input')}
        maxLength={40}
        onChange={(event) => setLabel(event.target.value)}
        placeholder={fbs('Who this is, e.g. "Kumamoto food bank"', 'Payee label: label input')}
        value={label}
      />
      <Button className="w-fit" disabled={pending} type="submit" variant="outline">
        {pending ? <span aria-hidden className="loading loading-xs loading-spinner" /> : null}
        <fbt desc="Payee label: submit">Sign and save label</fbt>
      </Button>
      <ErrorText error={error} />
    </form>
  );
}
