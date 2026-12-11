import { fbs } from 'fbtee';
import { useId, useState } from 'react';
import * as v from 'valibot';
import cx from '../../lib/cx.tsx';
import { httpStatusText } from '../../lib/formatError.ts';
import { useStored } from '../../lib/storage.ts';
import useTask from '../../lib/useTask.ts';
import DeleteItem from '../../social/DeleteItem.tsx';
import AnpiBadge, { anpiLabels } from '../../ui/AnpiStatus.tsx';
import { Button } from '../../ui/Button.tsx';
import Card from '../../ui/Card.tsx';
import ErrorText from '../../ui/ErrorText.tsx';
import Input, { NO_ZOOM } from '../../ui/Input.tsx';
import { ANPI_NOTE_MAX, ANPI_STATUSES, type AnpiStatus } from '../../xrpl/anpi.ts';
import { utf8 } from '../../xrpl/hex.ts';
import { withWallet } from '../../xrpl/wallet.ts';
import {
  flushProxyAnpi,
  PROXY_NAME_MAX,
  proxyAnpiMessage,
  proxyOutboxAtom,
  queueProxyAnpi,
  RELATIONS,
  type Relation,
  storedProxyReport,
  type StoredProxyReport,
} from '../anpi.ts';
const now = () => Math.floor(Date.now() / 1000);
const relationLabels: Record<Relation, () => string> = {
  CAREGIVER: () => fbs('Caregiver', 'Proxy relation: caregiver'),
  FAMILY: () => fbs('Family', 'Proxy relation: family'),
  FRIEND: () => fbs('Friend', 'Proxy relation: friend'),
  NEIGHBOR: () => fbs('Neighbor', 'Proxy relation: neighbor'),
  OTHER: () => fbs('Other', 'Proxy relation: other'),
};

const ProxyBadge = () => (
  <span className="badge badge-warning">
    <fbt desc="Proxy: badge marking a report made by someone else on a person's behalf">
      Proxy report
    </fbt>
  </span>
);

export const ProxyReport = ({ address }: { address: string }) => {
  const nameHintId = useId();
  const { error, pending, run } = useTask();
  const [name, setName] = useState('');
  const [relation, setRelation] = useState<Relation>('FAMILY');
  const [status, setStatus] = useState<AnpiStatus>('SAFE');
  const [note, setNote] = useState('');
  const [done, setDone] = useState<'queued' | 'sent' | null>(null);
  // Follows the outbox, so a report that went out later (timer, other tab) stops saying "Saved".
  const waiting = useStored(proxyOutboxAtom).length > 0;
  const shown = waiting ? 'queued' : done === 'sent' ? 'sent' : null;

  return (
    <Card title={<fbt desc="Proxy: report heading">Report for someone without a phone</fbt>}>
      <fieldset className="fieldset">
        <legend className="fieldset-legend">{fbs('Their name', 'Proxy: name label')}</legend>
        <Input
          aria-describedby={nameHintId}
          aria-label={fbs('Their name', 'Proxy: name label')}
          maxLength={PROXY_NAME_MAX}
          onChange={(e) => setName(e.target.value)}
          placeholder={fbs('Full name, as family would search for it', 'Proxy: name placeholder')}
          value={name}
        />
        <p className="label text-sm whitespace-normal" id={nameHintId}>
          <fbt desc="Proxy: hint under the name field; kanji and kana spellings do not match each other">
            Kanji and kana spellings do not match each other. Writing the name in hiragana makes it
            easier for family to find.
          </fbt>
        </p>
      </fieldset>
      <fieldset className="fieldset">
        <legend className="fieldset-legend">
          {fbs('Your relation to them', 'Proxy: relation label')}
        </legend>
        <select
          aria-label={fbs('Your relation to them', 'Proxy: relation label')}
          className={cx('select w-full', NO_ZOOM)}
          onChange={(e) => setRelation(v.parse(v.picklist(RELATIONS), e.target.value))}
          value={relation}
        >
          {RELATIONS.map((value) => (
            <option key={value} value={value}>
              {relationLabels[value]()}
            </option>
          ))}
        </select>
      </fieldset>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {ANPI_STATUSES.map((value) => (
          <input
            aria-label={anpiLabels[value]()}
            checked={status === value}
            className="btn w-full btn-sm sm:btn-md"
            key={value}
            name="proxy-status"
            onChange={() => setStatus(value)}
            type="radio"
          />
        ))}
      </div>
      <fieldset className="fieldset">
        <legend className="fieldset-legend">{fbs('A short note', 'Proxy: note label')}</legend>
        <Input
          aria-label={fbs('A short note', 'Proxy: note label')}
          maxLength={ANPI_NOTE_MAX}
          onChange={(e) => setNote(e.target.value)}
          placeholder={fbs('Where they are, what they need (public)', 'Proxy: note placeholder')}
          value={note}
        />
      </fieldset>
      <Button
        disabled={pending || !name.trim()}
        onClick={() =>
          run(async () => {
            const message = proxyAnpiMessage({
              address,
              at: now(),
              name: name.trim(),
              note: note.trim(),
              relation,
              status,
            });

            const report = await withWallet((wallet) => ({
              k: wallet.publicKey,
              m: message,
              s: wallet.signMessage(utf8(message)),
            }));

            queueProxyAnpi(report);
            setDone(null);

            // Offline too: the failed POST is what hands the report to the worker's background sync (src/sw.ts).
            const flushed = await flushProxyAnpi();

            if (flushed.refused.some((r) => r.s === report.s)) {
              throw new Error(
                fbs(
                  [
                    'Could not post this report. ',
                    fbs.param('reason', httpStatusText(400, { signed: true })),
                  ],
                  'Proxy: the server refused a signed report; the param says why and what to do',
                ),
              );
            }

            setDone(flushed.waiting === 0 ? 'sent' : 'queued');
          })
        }
      >
        <fbt desc="Proxy: button that confirms with the passkey (the device may ask for fingerprint, face or PIN) and posts the report">
          Confirm with your passkey and post
        </fbt>
      </Button>
      <ErrorText error={error} />
      {shown ? (
        <div className="alert alert-soft alert-success" role="status">
          {shown === 'sent' ? (
            <fbt desc="Proxy: report posted">Posted. It shows as a proxy report signed by you.</fbt>
          ) : (
            <fbt desc="Proxy: report queued; it posts once there is signal and the app is opened (Android Chrome posts even when closed)">
              Saved. Once you have signal, open this app and it is posted (Chrome on Android posts
              it even when the app is closed).
            </fbt>
          )}
        </div>
      ) : null}
    </Card>
  );
};

export const ProxyLookup = () => {
  const [name, setName] = useState('');
  const lookupHintId = useId();
  const [found, setFound] = useState<Array<StoredProxyReport> | null>(null);
  const { error, pending, run } = useTask();

  return (
    <Card title={<fbt desc="Proxy: lookup heading">Find proxy reports by name</fbt>}>
      <form
        className="join w-full"
        onSubmit={(event) => {
          event.preventDefault();
          run(async () => {
            const response = await fetch(`/api/proxy-anpi?name=${encodeURIComponent(name.trim())}`);

            if (!response.ok) {
              throw new Error(`HTTP ${response.status}`);
            }

            setFound(v.parse(v.array(storedProxyReport), await response.json()));
          });
        }}
      >
        <Input
          aria-describedby={lookupHintId}
          aria-label={fbs('Name', 'Proxy: lookup name label')}
          className="join-item"
          maxLength={PROXY_NAME_MAX}
          onChange={(e) => setName(e.target.value)}
          value={name}
        />
        <button className="btn join-item" disabled={pending || !name.trim()} type="submit">
          <fbt desc="Proxy: lookup button">Look up</fbt>
        </button>
      </form>
      <p className="text-sm text-base-content/70" id={lookupHintId}>
        <fbt desc="Proxy: hint under the lookup field; kanji and kana spellings do not match each other">
          Not found? Try the name in hiragana too: kanji and kana spellings do not match each other.
        </fbt>
      </p>
      <ErrorText error={error} />
      <div aria-live="polite" className="flex flex-col gap-4">
        {found?.length === 0 ? (
          <p className="text-sm text-base-content/70">
            <fbt desc="Proxy: nothing found">No proxy reports for this name yet.</fbt>
          </p>
        ) : null}
        {found?.map((report) => (
          <div
            className="card border-base-300 bg-base-100 card-sm card-border"
            key={report.address}
          >
            <div className="card-body">
              <div className="flex flex-wrap items-center gap-2">
                <ProxyBadge />
                <AnpiBadge status={report.status} />
                <span className="font-semibold">{report.name}</span>
              </div>
              {report.note ? <p>{report.note}</p> : null}
              <p className="text-xs text-base-content/70">
                <fbt desc="Proxy: who reported; relation is the proxy's relation to the person, e.g. Family, Other">
                  Reported by a proxy (
                  <fbt:param name="relation">{relationLabels[report.relation]()}</fbt:param>) at{' '}
                  <fbt:param name="time">{new Date(report.at * 1000).toLocaleString()}</fbt:param>
                </fbt>
              </p>
              <a className="link font-mono text-xs break-all" href={`/anpi/${report.address}`}>
                {report.address}
              </a>
              <details className="text-xs">
                <summary>
                  <fbt desc="Proxy: signature details">Signature (anyone can verify)</fbt>
                </summary>
                <pre className="overflow-x-auto break-all whitespace-pre-wrap">
                  {JSON.stringify({ k: report.k, m: report.m, s: report.s }, null, 2)}
                </pre>
              </details>
              <DeleteItem
                id={report.name}
                kind="proxy-anpi"
                onDeleted={() => setFound((list) => list?.filter((r) => r !== report) ?? null)}
                owner={report.address}
              />
            </div>
          </div>
        ))}
      </div>
    </Card>
  );
};
