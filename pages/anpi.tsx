import { fbs } from 'fbtee';
import { Camera, CircleCheck, House, LifeBuoy, MapPin, Share2 } from 'lucide-react';
import { useId, useState } from 'react';
import * as v from 'valibot';
import cx from '../src/lib/cx.tsx';
import { useStored } from '../src/lib/storage.ts';
import useTask from '../src/lib/useTask.ts';
import { contactKey, useContacts } from '../src/social/contacts.ts';
import AnpiBadge, { anpiLabels, LatestAnpiBadge } from '../src/ui/AnpiStatus.tsx';
import { Button } from '../src/ui/Button.tsx';
import Card from '../src/ui/Card.tsx';
import ErrorText from '../src/ui/ErrorText.tsx';
import Input from '../src/ui/Input.tsx';
import { OfflineLink } from '../src/ui/nav.tsx';
import QrCode from '../src/ui/QrCode.tsx';
import QrScanner from '../src/ui/QrScanner.tsx';
import SafetyNav from '../src/ui/SafetyNav.tsx';
import Section from '../src/ui/Section.tsx';
import WalletBackup, { useNewBackup } from '../src/ui/WalletBackup.tsx';
import {
  ANPI_NOTE_MAX,
  ANPI_STATUSES,
  anpiMessage,
  anpiOutboxAtom,
  anpiRefusedAtom,
  anpiReport,
  checkAnpi,
  flushAnpi,
  queueAnpi,
  type AnpiFields,
  type AnpiReport,
  type AnpiStatus,
} from '../src/xrpl/anpi.ts';
import { utf8 } from '../src/xrpl/hex.ts';
import { parseXrplAddress } from '../src/xrpl/schemas.ts';
import { createWallet, withWallet } from '../src/xrpl/wallet.ts';
import { useWallet } from '../src/xrpl/walletStore.ts';

const now = () => Math.floor(Date.now() / 1000);

const signAnpi = (fields: AnpiFields): Promise<AnpiReport> => {
  const message = anpiMessage(fields);

  return withWallet((wallet) => ({
    k: wallet.publicKey,
    m: message,
    s: wallet.signMessage(utf8(message)),
  }));
};

const statusButtons: Record<AnpiStatus, { className: string; icon: typeof CircleCheck }> = {
  EVACUATED: { className: 'btn-info', icon: House },
  NEED_HELP: { className: 'btn-error', icon: LifeBuoy },
  SAFE: { className: 'btn-success', icon: CircleCheck },
};

const BigQr = ({ onClose, text }: { onClose: () => void; text: string }) => (
  <dialog
    closedby="any"
    aria-label={fbs('Signed safety report QR code', 'Safety: QR alt')}
    className="modal"
    onClose={onClose}
    ref={(node) => {
      if (node && !node.open) {
        node.showModal();
      }
    }}
  >
    <button
      className="fixed inset-0 flex cursor-zoom-out flex-col items-center justify-center gap-4 bg-white p-4 text-black [&_img]:max-w-[min(90vw,80vh)]"
      onClick={onClose}
      type="button"
    >
      <QrCode label={fbs('Signed safety report QR code', 'Safety: QR alt')} text={text} />
      <span className="text-sm">
        <fbt desc="Safety: close the enlarged QR code">Tap to close</fbt>
      </span>
    </button>
  </dialog>
);

const share = async (url: string) => {
  if (navigator.share) {
    try {
      await navigator.share({ url });
    } catch {
      // The person closed the share sheet.
    }
  } else {
    await navigator.clipboard.writeText(url);
  }
};

const Signed = ({
  address,
  onAgain,
  refused,
  report,
  status,
}: {
  address: string;
  onAgain: () => void;
  refused: boolean;
  report: AnpiReport;
  status: AnpiStatus;
}) => {
  const waiting = useStored(anpiOutboxAtom).some((r) => r.s === report.s);
  // A flush that ran in the background (or another tab) may have been refused after this card was drawn; the report
  // then left the outbox without ever being stored.
  const refusedLater = useStored(anpiRefusedAtom).some((r) => r.s === report.s);
  const [big, setBig] = useState(false);
  const url = `${window.location.origin}/anpi/${address}`;
  const text = JSON.stringify(report);

  return (
    <Card title={<fbt desc="Safety: signed report heading">Your report is signed</fbt>}>
      <div className="flex flex-wrap items-center gap-2">
        <AnpiBadge status={status} />
        {refused || refusedLater ? (
          <span className="badge badge-lg badge-error" role="alert">
            <fbt desc="Safety: the server refused the signed report">Refused by the server</fbt>
          </span>
        ) : waiting ? (
          <span
            className="badge h-auto py-1 badge-lg whitespace-normal badge-warning"
            role="status"
          >
            <fbt desc="Safety: report waits in the outbox; on iPhone it is sent only when the app is opened again">
              Waiting for signal. Open this app once the signal is back and it sends (Chrome on
              Android sends even when closed).
            </fbt>
          </span>
        ) : (
          <span className="badge badge-soft badge-lg badge-success" role="status">
            <fbt desc="Safety: report reached the server">Posted</fbt>
          </span>
        )}
      </div>
      {refused || refusedLater ? (
        <p className="text-sm text-error">
          <fbt desc="Safety: why the server refused a signed report and what to do">
            It was not saved: a newer report from this wallet is already posted, or this device’s
            clock is off. Set the date and time to automatic, then report again.
          </fbt>
        </p>
      ) : null}
      <button
        aria-label={fbs('Enlarge the QR code', 'Safety: enlarge QR button label')}
        className="w-fit cursor-zoom-in self-center"
        onClick={() => setBig(true)}
        type="button"
      >
        <QrCode label={fbs('Signed safety report QR code', 'Safety: QR alt')} text={text} />
      </button>
      {big ? <BigQr onClose={() => setBig(false)} text={text} /> : null}
      <p className="text-sm text-base-content/70">
        <fbt desc="Safety: carry explanation">
          Anyone who scans this can carry your report and post it when they get signal. Nobody can
          change it without breaking your signature.
        </fbt>
      </p>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => share(url)} variant="outline">
          <Share2 aria-hidden className="size-4" />
          <fbt desc="Safety: share link to own report page">Share the link</fbt>
        </Button>
        <Button onClick={onAgain} variant="ghost">
          <fbt desc="Safety: report a new status">Report again</fbt>
        </Button>
      </div>
      <a className="link text-sm break-all" href={url}>
        {url}
      </a>
    </Card>
  );
};

const composeAnpiNote = (shelter: string, note: string) => {
  const s = shelter.trim();
  const n = note.trim();
  const joined = s && n ? `${s} / ${n}` : s || n;

  return joined.slice(0, ANPI_NOTE_MAX);
};

const QUICK_NEEDS = [
  () => fbs('Need water/food', 'Safety quick chip: short on water and food'),
  () => fbs('Need medicine', 'Safety quick chip: need medication or medical care'),
  () => fbs('Low battery', 'Safety quick chip: phone battery low or power out'),
  () => fbs('With elderly/infant', 'Safety quick chip: evacuating with elderly or infant'),
  () => fbs('With pet', 'Safety quick chip: evacuating with a pet'),
] as const;

const Report = () => {
  const wallet = useWallet();
  const { error, pending, run } = useTask();
  const [shelter, setShelter] = useState('');
  const [note, setNote] = useState('');
  const [pressed, setPressed] = useState<AnpiStatus | null>(null);
  const fullNote = composeAnpiNote(shelter, note);

  const [signed, setSigned] = useState<{
    address: string;
    refused: boolean;
    report: AnpiReport;
    status: AnpiStatus;
  } | null>(null);

  const [backup, setBackup] = useNewBackup();

  const addQuickNeed = (tag: string) => {
    setNote((current) => {
      const trimmed = current.trim();

      if (trimmed.includes(tag)) {
        return current;
      }

      const next = trimmed ? `${trimmed}・${tag}` : tag;
      const room = Math.max(0, ANPI_NOTE_MAX - (shelter.trim() ? shelter.trim().length + 3 : 0));

      return next.slice(0, room);
    });
  };

  const report = (status: AnpiStatus) => {
    setPressed(status);
    run(async () => {
      let address = wallet?.address;

      if (!address) {
        const created = await createWallet({ kind: 'passkey' });
        // Set before signing: if the second passkey prompt fails, the backup must still be shown once.
        setBackup(created.backup, created.wallet.address);
        address = created.wallet.address;
      }

      const signedReport = await signAnpi({ address, at: now(), note: fullNote, status });
      queueAnpi(signedReport);
      setSigned({ address, refused: false, report: signedReport, status });

      // Offline too: the failed POST is what hands the report to the worker's background sync (src/sw.ts).
      const { refused } = await flushAnpi();

      if (refused.some((r) => r.s === signedReport.s)) {
        setSigned({ address, refused: true, report: signedReport, status });
      }
    });
  };

  return (
    <div className="flex flex-col gap-6">
      {signed ? (
        <Signed
          address={signed.address}
          onAgain={() => setSigned(null)}
          refused={signed.refused}
          report={signed.report}
          status={signed.status}
        />
      ) : null}
      {/* After the result, folded: a passkey wallet shows its backup again on /wallet, so it can wait for calm. */}
      {backup ? (
        <details className="collapse-arrow collapse border border-base-300 bg-base-100">
          <summary className="collapse-title text-sm font-medium">
            <fbt desc="Safety: folded backup after the first report">
              When things are calmer, write down your wallet backup (you can also show it any time
              on the wallet page)
            </fbt>
          </summary>
          <div className="collapse-content">
            <WalletBackup backup={backup} onDone={() => setBackup(null)} />
          </div>
        </details>
      ) : null}
      {signed ? null : (
        <Card title={<fbt desc="Safety: report heading">How are you?</fbt>}>
          <fieldset className="fieldset gap-1">
            <legend className="fieldset-legend flex items-center gap-1.5 text-sm">
              <MapPin aria-hidden className="size-3.5 text-info" />
              <fbt desc="Safety: shelter name field label">
                Evacuation shelter or area (optional)
              </fbt>
            </legend>
            <Input
              aria-label={fbs(
                'Evacuation shelter or area (optional)',
                'Safety: shelter name field label',
              )}
              maxLength={30}
              onChange={(e) => setShelter(e.target.value)}
              placeholder={fbs(
                'e.g. Ryogoku Elementary School, relative’s home',
                'Safety: shelter name placeholder',
              )}
              value={shelter}
            />
            <p className="label text-sm whitespace-normal text-base-content/80">
              <fbt desc="Safety: privacy warning not to post exact home street address">
                Public: write only a shelter or area name, never your exact home street address.
              </fbt>
            </p>
          </fieldset>
          <fieldset className="fieldset gap-1">
            <div className="flex items-center justify-between gap-2">
              <legend className="fieldset-legend text-sm">
                <fbt desc="Safety: short note field label">Short note / needs (optional)</fbt>
              </legend>
              <span className="font-mono text-xs text-base-content/60 tabular-nums">
                {fullNote.length} / {ANPI_NOTE_MAX}
              </span>
            </div>
            <Input
              aria-label={fbs('A short note', 'Safety: note label')}
              maxLength={ANPI_NOTE_MAX}
              onChange={(e) => setNote(e.target.value)}
              placeholder={fbs(
                'Note: where you are, what you need (public)',
                'Safety: note placeholder',
              )}
              value={note}
            />
            <div className="mt-1 flex flex-wrap gap-1.5">
              {QUICK_NEEDS.map((labelFn, idx) => {
                const label = labelFn();

                return (
                  <button
                    className="btn btn-outline btn-sm max-sm:min-h-11"
                    // react-doctor-disable-next-line react-doctor/no-array-index-as-key -- QUICK_NEEDS is a fixed module constant that never reorders, grows or shrinks
                    key={idx}
                    onClick={() => addQuickNeed(label)}
                    type="button"
                  >
                    + {label}
                  </button>
                );
              })}
            </div>
          </fieldset>
          <div className="flex flex-col gap-3">
            {ANPI_STATUSES.map((status) => {
              const { className, icon: Icon } = statusButtons[status];

              return (
                <button
                  className={cx('btn h-20 w-full justify-start gap-4 btn-xl', className)}
                  disabled={pending}
                  key={status}
                  onClick={() => report(status)}
                  type="button"
                >
                  {pending && pressed === status ? (
                    <span aria-hidden className="loading loading-lg loading-spinner" />
                  ) : (
                    <Icon aria-hidden className="size-8" />
                  )}
                  {anpiLabels[status]()}
                </button>
              );
            })}
          </div>
          <p className="text-sm text-base-content/70">
            {wallet ? (
              <fbt desc="Safety: what pressing a status does with a wallet">
                Signs with your passkey and posts it. Works without signal too.
              </fbt>
            ) : (
              <fbt desc="Safety: what pressing a status does without a wallet">
                First time: this makes a wallet with a passkey on this device, then signs. Works
                without signal too.
              </fbt>
            )}
          </p>
          <p className="text-sm">
            <fbt desc="Safety: one wallet per device; family members on the same phone report through the proxy page">
              Sharing this phone with family? This device reports for one person only. Register the
              others by name on{' '}
              <fbt:param name="link">
                <OfflineLink className="link font-medium" href="/proxy">
                  <fbt desc="Safety: link to the proxy page for family members">Proxy</fbt>
                </OfflineLink>
              </fbt:param>.
            </fbt>
          </p>
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-box border border-base-300 bg-base-200/40 px-3 py-2 text-xs text-base-content/75">
            <span className="flex items-center gap-1.5">
              <Camera aria-hidden className="size-4 shrink-0 text-primary" />
              <fbt desc="Safety: why photos live on the board instead of offline QR">
                To share a shelter photo (EXIF GPS auto-stripped when online), post on the Board.
                Safety QR stays text-only so it scans reliably offline.
              </fbt>
            </span>
            <OfflineLink className="link font-medium whitespace-nowrap link-primary" href="/board">
              <fbt desc="Safety: link to board for photo posts">Open Board →</fbt>
            </OfflineLink>
          </div>
          <ErrorText error={error} />
          {error ? (
            <p className="text-sm">
              <fbt desc="Safety: shown under a signing error (e.g. passkey without PRF); someone else can report by name">
                Can’t sign on this phone? Family or people nearby can report your safety by name on{' '}
                <fbt:param name="link">
                  <OfflineLink className="link font-medium" href="/proxy">
                    <fbt desc="Safety: link to the proxy page after a signing error">Proxy</fbt>
                  </OfflineLink>
                </fbt:param>.
              </fbt>
            </p>
          ) : null}
          {wallet ? (
            <a className="link text-sm" href={`/anpi/${wallet.address}`}>
              <fbt desc="Safety: link to own published report">
                See or delete your published report
              </fbt>
            </a>
          ) : null}
        </Card>
      )}
    </div>
  );
};

const Family = () => {
  const contacts = useContacts();

  return (
    <Card
      stretch={false}
      title={<fbt desc="Safety: family and contacts heading">Family and contacts</fbt>}
    >
      {contacts.length > 0 ? (
        <ul className="list">
          {contacts.map((contact) => (
            <li className="list-row items-center px-0" key={contactKey(contact)}>
              <span
                className={cx(
                  'list-col-grow min-w-0 truncate',
                  !contact.name && 'font-mono text-xs',
                )}
                title={contact.address}
              >
                {contact.name || contact.address}
              </span>
              <LatestAnpiBadge address={contact.address} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-base-content/70">
          <fbt desc="Safety: no contacts yet">
            Save family and friends to see their latest status here.
          </fbt>
        </p>
      )}
      <OfflineLink className="link text-sm" href="/contacts">
        <fbt desc="Safety: link to manage contacts">Manage contacts</fbt>
      </OfflineLink>
    </Card>
  );
};

const Carry = () => {
  const [result, setResult] = useState<AnpiFields | 'invalid' | null>(null);

  const read = (text: string) => {
    let parsed: AnpiReport | null;

    try {
      const candidate = v.safeParse(anpiReport, JSON.parse(text));
      parsed = candidate.success ? candidate.output : null;
    } catch {
      parsed = null;
    }

    const fields = parsed ? checkAnpi(parsed, now()) : null;

    if (parsed && fields) {
      queueAnpi(parsed);
      // Offline too: the failed POST is what hands the report to the worker's background sync (src/sw.ts).
      void flushAnpi();
    }

    setResult(fields ?? 'invalid');
  };

  return (
    <Card title={<fbt desc="Safety: carry heading">Carry a report for someone</fbt>}>
      <QrScanner onScan={read} />
      {result === 'invalid' ? (
        <div className="alert alert-soft alert-error" role="alert">
          <fbt desc="Safety: invalid report">This is not a valid signed report.</fbt>
        </div>
      ) : result ? (
        <div className="alert flex flex-col items-start alert-soft alert-success" role="status">
          <fbt desc="Safety: verified report">
            Signature verified. It will be posted when you have signal.
          </fbt>
          <AnpiBadge status={result.status} />
          <span className="font-mono text-xs break-all">{result.address}</span>
          {result.note ? <span>{result.note}</span> : null}
        </div>
      ) : null}
    </Card>
  );
};

const Lookup = () => {
  const [address, setAddress] = useState('');
  const errorId = useId();
  const invalid = address.trim() !== '' && !parseXrplAddress(address);

  return (
    <Card title={<fbt desc="Safety: lookup heading">Look someone up</fbt>}>
      <form
        className="join w-full"
        onSubmit={(event) => {
          event.preventDefault();

          const parsed = parseXrplAddress(address);

          if (parsed) {
            window.location.assign(`/anpi/${parsed.address}`);
          }
        }}
      >
        <Input
          aria-describedby={invalid ? errorId : undefined}
          aria-invalid={invalid || undefined}
          aria-label={fbs('Wallet address', 'Safety: lookup address label')}
          autoCapitalize="off"
          autoCorrect="off"
          className={cx('join-item font-mono', invalid && 'input-error')}
          onChange={(e) => setAddress(e.target.value)}
          placeholder="r…"
          spellCheck={false}
          value={address}
        />
        <button className="btn join-item" type="submit">
          <fbt desc="Safety: lookup button">Look up</fbt>
        </button>
      </form>
      {invalid ? (
        <p className="text-sm text-error" id={errorId}>
          <fbt desc="Safety: lookup address is not valid">
            Not a valid XRP Ledger address (starts with r).
          </fbt>
        </p>
      ) : null}
    </Card>
  );
};

export default function AnpiPage() {
  return (
    <Section title={<fbt desc="Safety: page heading">Safety check</fbt>}>
      <SafetyNav />
      <div className="grid gap-6 lg:grid-cols-2">
        <Report />
        <Family />
      </div>
      <section className="flex flex-col gap-4">
        <h2 className="text-xl font-semibold">
          <fbt desc="Safety: heading for helping others with their reports">Help others</fbt>
        </h2>
        <div className="grid gap-6 lg:grid-cols-2">
          <Carry />
          <Lookup />
        </div>
      </section>
    </Section>
  );
}
