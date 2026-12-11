import { fbs } from 'fbtee';
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  HeartHandshake,
  PhoneCall,
  Send,
  UserPlus,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import cx from '../src/lib/cx.tsx';
import {
  callLink,
  CONTACT_NAME_MAX,
  CONTACT_NOTE_MAX,
  contactKey,
  decryptAndImportContacts,
  encryptContacts,
  exportContacts,
  importContacts,
  isEncryptedContactsFile,
  parseContactText,
  payLink,
  readContacts,
  shareUri,
  upsertContact,
  useContacts,
  withCallRooms,
  writeContacts,
  type Contact,
} from '../src/social/contacts.ts';
import { fetchPosts } from '../src/social/post.ts';
import PostCard from '../src/social/PostCard.tsx';
import { LatestAnpiBadge } from '../src/ui/AnpiStatus.tsx';
import { Button, buttonClasses } from '../src/ui/Button.tsx';
import Card from '../src/ui/Card.tsx';
import Input from '../src/ui/Input.tsx';
import LedgerState from '../src/ui/LedgerState.tsx';
import { OfflineLink } from '../src/ui/nav.tsx';
import QrCode from '../src/ui/QrCode.tsx';
import QrScanner from '../src/ui/QrScanner.tsx';
import SafetyNav from '../src/ui/SafetyNav.tsx';
import SavedCopyNote from '../src/ui/SavedCopyNote.tsx';
import Section from '../src/ui/Section.tsx';
import WalletRequired from '../src/ui/WalletRequired.tsx';
import useLedger from '../src/xrpl/useLedger.ts';
import { useWallet } from '../src/xrpl/walletStore.ts';

const FEED_AUTHORS_MAX = 100;

const save = (update: (contacts: Array<Contact>) => Array<Contact>) =>
  writeContacts(update(readContacts()));

const ShareMine = ({ address }: { address: string }) => {
  const [name, setName] = useState('');

  return (
    <Card title={<fbt desc="Contacts: share heading">Share my contact</fbt>}>
      <Input
        aria-label={fbs('Name shown to others', 'Contacts: share name label')}
        maxLength={CONTACT_NAME_MAX}
        onChange={(e) => setName(e.target.value)}
        placeholder={fbs('Your name (optional)', 'Contacts: share name placeholder')}
        value={name}
      />
      <QrCode
        label={fbs('My contact QR code', 'Contacts: share QR alt')}
        text={shareUri({ address, name: name.trim() })}
      />
    </Card>
  );
};

const Add = () => {
  const [found, setFound] = useState<ReturnType<typeof parseContactText> | 'invalid'>(null);
  const [note, setNote] = useState('');

  return (
    <Card title={<fbt desc="Contacts: add heading">Add a contact</fbt>}>
      <QrScanner
        onScan={(text) => {
          setNote('');
          setFound(parseContactText(text) ?? 'invalid');
        }}
      />
      {found === 'invalid' ? (
        <div className="alert alert-soft alert-error" role="alert">
          <fbt desc="Contacts: invalid code">This is not a wallet address or contact code.</fbt>
        </div>
      ) : found ? (
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            save((contacts) =>
              upsertContact(contacts, {
                addedAt: Date.now(),
                address: found.address,
                name: found.name.trim(),
                note: note.trim() || undefined,
                tag: found.tag,
              }),
            );
            setFound(null);
          }}
        >
          <span className="font-mono text-xs break-all">
            {found.address}
            {found.tag === undefined
              ? null
              : ` · ${fbs('Tag', 'Contacts: destination tag label')} ${found.tag}`}
          </span>
          <Input
            aria-label={fbs('Name', 'Contacts: name label')}
            maxLength={CONTACT_NAME_MAX}
            onChange={(e) => setFound({ ...found, name: e.target.value })}
            placeholder={fbs('Name', 'Contacts: name placeholder')}
            value={found.name}
          />
          <Input
            aria-label={fbs('Note', 'Contacts: note label')}
            maxLength={CONTACT_NOTE_MAX}
            onChange={(e) => setNote(e.target.value)}
            placeholder={fbs('Note (only on this device)', 'Contacts: note placeholder')}
            value={note}
          />
          <Button type="submit">
            <fbt desc="Contacts: save button">Save contact</fbt>
          </Button>
        </form>
      ) : null}
    </Card>
  );
};

const PAGE_SIZE = 4;

const Row = ({
  contact,
  index,
  safePostAt,
}: {
  contact: Contact;
  index: number;
  safePostAt?: number;
}) => (
  <li className="flex flex-col gap-2 border-b border-dashed border-base-300 py-3 last:border-b-0">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div className="flex min-w-40 flex-1 flex-col gap-1">
        <div className="flex items-center gap-2">
          <span className="badge badge-outline font-mono badge-xs">
            #{String(index + 1).padStart(2, '0')}
          </span>
          <Input
            aria-label={fbs('Contact name', 'Contacts: edit name label')}
            className="w-full input-ghost font-display font-semibold input-sm"
            defaultValue={contact.name}
            maxLength={CONTACT_NAME_MAX}
            onBlur={(e) => {
              const name = e.target.value.trim();
              save((contacts) =>
                contacts.map((c) => (contactKey(c) === contactKey(contact) ? { ...c, name } : c)),
              );
            }}
            placeholder={fbs('Name', 'Contacts: name placeholder')}
          />
        </div>
        <span
          className="truncate font-mono text-[11px] text-base-content/65"
          title={contact.address}
        >
          {contact.address}
          {contact.tag === undefined
            ? null
            : ` · ${fbs('Tag', 'Contacts: destination tag label')} ${contact.tag}`}
        </span>
        {contact.note ? <p className="text-xs text-base-content/80">{contact.note}</p> : null}
      </div>
      <LatestAnpiBadge address={contact.address} safePostAt={safePostAt} />
    </div>
    <div className="flex flex-wrap items-center gap-2">
      <OfflineLink
        className={buttonClasses({ className: 'sm:btn-sm', variant: 'outline' })}
        href={payLink(contact)}
      >
        <Send aria-hidden className="size-3" />
        <fbt desc="Contacts: send money button">Send</fbt>
      </OfflineLink>
      {contact.callRoom ? (
        <OfflineLink
          className={buttonClasses({ className: 'sm:btn-sm', variant: 'soft' })}
          href={
            callLink({
              address: contact.address,
              callRoom: contact.callRoom,
              name: contact.name,
            }).href
          }
        >
          <PhoneCall aria-hidden className="size-3" />
          <fbt desc="Contacts: call button">Call</fbt>
        </OfflineLink>
      ) : null}
      <OfflineLink
        className={buttonClasses({ className: 'sm:btn-sm', variant: 'ghost' })}
        href={`/anpi/${contact.address}`}
      >
        <HeartHandshake aria-hidden className="size-3" />
        <fbt desc="Contacts: safety history link">Safety history</fbt>
      </OfflineLink>
      <Button
        aria-label={fbs('Delete contact', 'Contacts: delete label')}
        onClick={() => {
          if (
            window.confirm(
              fbs(
                'Delete this contact? It is saved only on this device, so it cannot be restored.',
                'Contacts: confirm before deleting',
              ),
            )
          ) {
            save((contacts) => contacts.filter((c) => contactKey(c) !== contactKey(contact)));
          }
        }}
        className="sm:btn-sm"
        variant="ghost"
      >
        <fbt desc="Contacts: delete button">Delete</fbt>
      </Button>
    </div>
  </li>
);

const Feed = ({ contacts }: { contacts: ReadonlyArray<Contact> }) => {
  // ponytail: the feed covers the 100 newest contacts, the server's per-request author cap.
  const authors = contacts.slice(0, FEED_AUTHORS_MAX).map((c) => c.address);

  const posts = useLedger(
    authors.length > 0 ? () => fetchPosts({ author: authors, limit: 100 }) : null,
    authors.join(','),
  );

  const names = new Map(contacts.map((c) => [c.address, c.name]));

  return (
    <Card>
      <LedgerState read={posts} rows={3}>
        {({ posts: list, savedAt }) =>
          list.length === 0 ? (
            <p className="text-sm text-base-content/70">
              <fbt desc="Contacts: feed empty">No posts yet.</fbt>
            </p>
          ) : (
            <>
              <SavedCopyNote at={savedAt} />
              {list.map((post) => (
                <PostCard author={names.get(post.address)} key={post.id} post={post} />
              ))}
            </>
          )
        }
      </LedgerState>
    </Card>
  );
};

// Contacts live only in this browser, and a passkey that syncs to a new phone does not bring them along. A file is
// the way across: optionally AES-GCM encrypted with a passphrase so names and private call rooms stay confidential.
const MoveContacts = ({ contacts }: { contacts: ReadonlyArray<Contact> }) => {
  const [passphrase, setPassphrase] = useState('');
  const [result, setResult] = useState<'bad' | 'ok' | 'need_passphrase' | null>(null);

  const downloadBackup = async () => {
    const encrypted = passphrase.trim().length > 0;
    const payload = encrypted
      ? await encryptContacts(contacts, passphrase.trim())
      : exportContacts(contacts);
    const blob = new Blob([payload], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = encrypted ? 'xrpeco-contacts.enc.json' : 'xrpeco-contacts.json';
    link.click();
    // Revoking right after click can cancel the download in some browsers, so revoke after a delay.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <Card title={<fbt desc="Contacts: move to another device heading">Move to another device</fbt>}>
      <p className="text-sm text-base-content/70">
        <fbt desc="Contacts: contacts do not follow a passkey to a new device">
          Your contacts are saved only on this device, and they do not follow your passkey to a new
          phone. Enter a passphrase to save an encrypted backup, then load it on the other device.
        </fbt>
      </p>
      <Input
        aria-label={fbs('Backup passphrase (optional)', 'Contacts: backup passphrase label')}
        autoComplete="off"
        onChange={(e) => setPassphrase(e.target.value)}
        placeholder={fbs(
          'Passphrase for encrypted backup (recommended)',
          'Contacts: backup passphrase placeholder',
        )}
        type="password"
        value={passphrase}
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={() => void downloadBackup()} size="sm" variant="outline">
          <fbt desc="Contacts: save contacts to a file">Save to a file</fbt>
        </Button>
        <label
          className={cx(
            buttonClasses({ size: 'sm', variant: 'ghost' }),
            'focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-primary',
          )}
        >
          <fbt desc="Contacts: load contacts from a file">Load from a file</fbt>
          <input
            accept="application/json,.json"
            className="sr-only"
            onChange={async (event) => {
              const file = event.target.files?.[0];
              event.target.value = '';

              if (!file) {
                return;
              }

              // A file that cannot be read counts as a bad import, like one that does not parse.
              const text = await file.text().catch(() => null);

              if (text === null) {
                setResult('bad');
                return;
              }

              if (isEncryptedContactsFile(text)) {
                if (!passphrase.trim()) {
                  setResult('need_passphrase');
                  return;
                }

                const merged = await decryptAndImportContacts(
                  readContacts(),
                  text,
                  passphrase.trim(),
                );

                if (merged) {
                  writeContacts(merged);
                }

                setResult(merged ? 'ok' : 'bad');
                return;
              }

              const merged = importContacts(readContacts(), text);

              if (merged) {
                writeContacts(merged);
              }

              setResult(merged ? 'ok' : 'bad');
            }}
            type="file"
          />
        </label>
      </div>
      {result === 'ok' ? (
        <p className="text-sm text-success" role="status">
          <fbt desc="Contacts: file loaded and merged">
            Loaded and merged with the contacts already on this device.
          </fbt>
        </p>
      ) : result === 'need_passphrase' ? (
        <p className="text-sm text-warning" role="alert">
          <fbt desc="Contacts: encrypted backup needs passphrase">
            This backup is encrypted. Enter the passphrase above and load the file again.
          </fbt>
        </p>
      ) : result === 'bad' ? (
        <p className="text-sm text-error" role="alert">
          <fbt desc="Contacts: the file is not a contacts file">
            This file is not a valid contacts backup (or the passphrase did not match).
          </fbt>
        </p>
      ) : null}
    </Card>
  );
};

export default function ContactsPage() {
  const wallet = useWallet();
  const contacts = useContacts();
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [rightTab, setRightTab] = useState<'add' | 'feed'>('add');

  const normalizedQuery = query.trim().toLowerCase();

  const filtered = normalizedQuery
    ? contacts.filter(
        (c) =>
          c.name.toLowerCase().includes(normalizedQuery) ||
          (c.note ?? '').toLowerCase().includes(normalizedQuery) ||
          c.address.toLowerCase().includes(normalizedQuery),
      )
    : contacts;

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages - 1);
  const pageContacts = filtered.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);
  // ponytail: like the feed, only the 100 newest contacts' SAFE posts are read.
  const safeAuthors = contacts.slice(0, FEED_AUTHORS_MAX).map((c) => c.address);
  const safePosts = useLedger(
    safeAuthors.length > 0
      ? () => fetchPosts({ author: safeAuthors, kind: 'SAFE', limit: 100 })
      : null,
    safeAuthors.join(','),
  );
  const safePostAt = new Map<string, number>();

  for (const post of safePosts.status === 'ready' ? safePosts.data.posts : []) {
    safePostAt.set(post.address, Math.max(post.at, safePostAt.get(post.address) ?? 0));
  }

  useEffect(() => {
    const backfilled = withCallRooms(contacts);

    if (backfilled) {
      writeContacts(backfilled);
    }
  }, [contacts]);

  return (
    <Section
      lead={
        <fbt desc="Contacts: privacy note">
          Your contacts stay on this device. Only their addresses are sent, to look up their safety
          reports and posts.
        </fbt>
      }
      title={<fbt desc="Contacts: page heading">Contacts</fbt>}
    >
      <SafetyNav />

      <div className="overflow-hidden rounded-box border border-base-300 bg-base-200/60 shadow-md">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-base-300 bg-base-200/80 px-4 py-2.5">
          <div className="flex items-center gap-2 font-display text-sm font-semibold text-base-content">
            <BookOpen aria-hidden className="size-4 text-primary" />
            <span>
              <fbt desc="Contacts: address book heading">
                xrpeco family address book (saved on this device, works offline)
              </fbt>
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="badge badge-soft font-mono badge-sm badge-primary">
              <fbt desc="Contacts: number of saved contacts">
                <fbt:param name="count">{contacts.length}</fbt:param> saved
              </fbt>
            </span>
            <div className="join">
              <button
                className={cx(
                  'btn join-item btn-sm',
                  rightTab === 'add' ? 'btn-primary' : 'btn-ghost',
                )}
                aria-pressed={rightTab === 'add'}
                onClick={() => setRightTab('add')}
                type="button"
              >
                <UserPlus aria-hidden className="size-3.5" />
                <fbt desc="Contacts: add and share tab">Add and share</fbt>
              </button>
              <button
                className={cx(
                  'btn join-item btn-sm',
                  rightTab === 'feed' ? 'btn-primary' : 'btn-ghost',
                )}
                aria-pressed={rightTab === 'feed'}
                onClick={() => setRightTab('feed')}
                type="button"
              >
                <fbt desc="Contacts: family posts tab">Family posts</fbt>
              </button>
            </div>
          </div>
        </div>

        <div className="grid lg:grid-cols-2 lg:divide-x lg:divide-base-300">
          <div className="flex flex-col justify-between gap-4 bg-base-100 p-5">
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-base-300 pb-2">
                <h2 className="font-display text-base font-semibold">
                  <fbt desc="Contacts: left page heading">Contacts</fbt>
                </h2>
                <Input
                  aria-label={fbs('Search contacts', 'Contacts: search label')}
                  className="input-sm sm:w-44"
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setPage(0);
                  }}
                  placeholder={fbs(
                    'Search name, note or r-address',
                    'Contacts: search placeholder',
                  )}
                  type="search"
                  value={query}
                />
              </div>

              {pageContacts.length > 0 ? (
                <ul className="flex flex-col">
                  {pageContacts.map((contact, idx) => (
                    <Row
                      contact={contact}
                      index={currentPage * PAGE_SIZE + idx}
                      key={contactKey(contact)}
                      safePostAt={safePostAt.get(contact.address)}
                    />
                  ))}
                </ul>
              ) : (
                <div className="rounded-box border border-dashed border-base-300 p-6 text-center text-sm text-base-content/70">
                  {contacts.length > 0 ? (
                    <fbt desc="Contacts: search found nothing">No contacts match your search.</fbt>
                  ) : (
                    <>
                      <fbt desc="Contacts: empty">No contacts yet.</fbt>
                      <p className="mt-1 text-xs">
                        <fbt desc="Contacts: empty hint">
                          Add one from the “Add and share” tab by scanning a QR code or typing an
                          address.
                        </fbt>
                      </p>
                    </>
                  )}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-base-300 pt-3 font-mono text-xs">
              <span className="text-base-content/70">
                <fbt desc="Contacts: list count and page">
                  <fbt:param name="count">{filtered.length}</fbt:param> total · p.
                  <fbt:param name="page">{currentPage + 1}</fbt:param> /{' '}
                  <fbt:param name="pages">{totalPages}</fbt:param>
                </fbt>
              </span>
              <div className="join">
                <button
                  className="btn join-item btn-outline btn-sm"
                  disabled={currentPage <= 0}
                  onClick={() => setPage((p) => Math.max(0, p - 1))}
                  type="button"
                >
                  <ChevronLeft aria-hidden className="size-3.5" />
                  <fbt desc="Contacts: previous page button">Previous</fbt>
                </button>
                <button
                  className="btn join-item btn-outline btn-sm"
                  disabled={currentPage >= totalPages - 1}
                  onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                  type="button"
                >
                  <fbt desc="Contacts: next page button">Next</fbt>
                  <ChevronRight aria-hidden className="size-3.5" />
                </button>
              </div>
            </div>
          </div>

          <div className="flex flex-col gap-4 bg-base-100/95 p-5">
            <div className="border-b border-base-300 pb-2">
              <h2 className="font-display text-base font-semibold">
                {rightTab === 'add' ? (
                  <fbt desc="Contacts: right page heading, add tab">
                    Add a contact and share my QR
                  </fbt>
                ) : (
                  <fbt desc="Contacts: right page heading, feed tab">
                    Latest posts from contacts
                  </fbt>
                )}
              </h2>
            </div>
            {rightTab === 'add' ? (
              <div className="flex flex-col gap-4">
                <Add />
                {wallet ? (
                  <ShareMine address={wallet.address} />
                ) : (
                  <WalletRequired>
                    <fbt desc="Contacts: sharing my QR needs a wallet">
                      Create a wallet to share your own QR code.
                    </fbt>
                  </WalletRequired>
                )}
              </div>
            ) : contacts.length > 0 ? (
              <Feed contacts={contacts} />
            ) : (
              <p className="text-sm text-base-content/70">
                <fbt desc="Contacts: feed needs contacts">
                  Add contacts to see the latest posts from family and neighbours here.
                </fbt>
              </p>
            )}
          </div>
        </div>
      </div>

      <MoveContacts contacts={contacts} />
    </Section>
  );
}
