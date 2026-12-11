import * as v from 'valibot';
import { isValidClassicAddress } from 'xrp-dev/address';
import { newRoomCode } from '../call/roomCode.ts';
import { notifyStored, storedAtom, useStored } from '../lib/storage.ts';
import type { AnpiStatus } from '../xrpl/anpi.ts';
import { fromBase64Url, toBase64Url } from '../xrpl/hex.ts';
import { parseXrplAddress } from '../xrpl/schemas.ts';

const STORAGE_KEY = 'eco:contacts';
const CONTACTS_MAX = 500;
export const CONTACT_NAME_MAX = 40;
export const CONTACT_NOTE_MAX = 200;
const SHARE_PREFIX = 'xrp.eco:contact?';
const ROOM_RE = /^[a-z0-9-]{8,32}$/;
const PBKDF2_ITERATIONS = 600_000;
// Iterations used by v1 backups, which store no count; kept so those backups still open.
const LEGACY_PBKDF2_ITERATIONS = 210_000;

const address = v.pipe(v.string(), v.check(isValidClassicAddress));
const callRoom = v.pipe(v.string(), v.regex(ROOM_RE));

const contact = v.object({
  addedAt: v.number(),
  address,
  // 64-bit random call room shared privately between contacts (never derived from the public XRPL address).
  callRoom: v.optional(callRoom),
  name: v.pipe(v.string(), v.maxLength(CONTACT_NAME_MAX)),
  note: v.optional(v.pipe(v.string(), v.maxLength(CONTACT_NOTE_MAX))),
  // An exchange or custodian credits a payment by this tag; without it the money reaches nobody's balance.
  tag: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(4_294_967_295))),
});

export type Contact = v.InferOutput<typeof contact>;

export const parseContacts = (raw: string | null): Array<Contact> => {
  try {
    const parsed = v.safeParse(v.array(contact), JSON.parse(raw ?? '[]'));

    return parsed.success ? parsed.output : [];
  } catch {
    return [];
  }
};

export const readContacts = () => parseContacts(localStorage.getItem(STORAGE_KEY));

export const writeContacts = (contacts: ReadonlyArray<Contact>) => {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(contacts));
  notifyStored(STORAGE_KEY);
};

// One contact per (address, tag): an exchange tells the people behind one deposit address apart by tag.
export const contactKey = ({ address, tag }: Pick<Contact, 'address' | 'tag'>) =>
  tag === undefined ? address : `${address}:${tag}`;

// Newest first; re-adding a known contact keeps its place and only updates the name and note it brings.
export const upsertContact = (contacts: ReadonlyArray<Contact>, next: Contact): Array<Contact> => {
  const key = contactKey(next);
  const existing = contacts.find((c) => contactKey(c) === key);

  if (existing) {
    return contacts.map((c) => {
      if (c !== existing) {
        return c;
      }

      // A contact's room is kept on re-add: callers were already given it, so a new one would split the room.
      return {
        ...c,
        callRoom: c.callRoom ?? next.callRoom,
        name: next.name || c.name,
        note: next.note || c.note,
      };
    });
  }

  // The only place a room is generated: a brand-new contact gets one here, and never again.
  return [{ ...next, callRoom: next.callRoom ?? newRoomCode() }, ...contacts].slice(
    0,
    CONTACTS_MAX,
  );
};

/** Gives contacts saved before rooms existed one room each; null when every contact already has one. */
export const withCallRooms = (contacts: ReadonlyArray<Contact>): Array<Contact> | null => {
  if (contacts.every((c) => c.callRoom)) {
    return null;
  }

  return contacts.map((c) => (c.callRoom ? c : { ...c, callRoom: newRoomCode() }));
};

/**
 * Contacts read from a file `exportContacts` wrote, merged into `current` as if each were added again (oldest first,
 * so the file's order is kept). Null when the text is not such a file, so nothing is half-imported.
 */
export const importContacts = (
  current: ReadonlyArray<Contact>,
  text: string,
): Array<Contact> | null => {
  let parsed;

  try {
    parsed = v.safeParse(v.array(contact), JSON.parse(text));
  } catch {
    return null;
  }

  return parsed.success ? parsed.output.toReversed().reduce(upsertContact, [...current]) : null;
};

// The device is the only copy: a new phone starts empty unless this file is carried over.
export const exportContacts = (contacts: ReadonlyArray<Contact>) =>
  `${JSON.stringify(contacts, null, 2)}\n`;

// v1 backups carry no iteration count and were derived with LEGACY_PBKDF2_ITERATIONS; v2 stores its count.
const encryptedEnvelope = v.variant('v', [
  v.object({
    alg: v.literal('PBKDF2-AES-GCM'),
    ct: v.string(),
    iv: v.string(),
    salt: v.string(),
    v: v.literal(1),
  }),
  v.object({
    alg: v.literal('PBKDF2-AES-GCM'),
    ct: v.string(),
    iterations: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(10_000_000)),
    iv: v.string(),
    salt: v.string(),
    v: v.literal(2),
  }),
]);

// seal's toBase64Url passes every byte as one call argument, which overflows on a large backup's ciphertext; only the
// short iv and salt use it. Decoding goes through fromBase64Url, which reads both this encoding and base64url.
const toBase64 = (bytes: Uint8Array) => {
  let binary = '';

  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }

  return btoa(binary);
};

const deriveBackupKey = async (passphrase: string, salt: Uint8Array, iterations: number) => {
  const base = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey'],
  );

  return crypto.subtle.deriveKey(
    { hash: 'SHA-256', iterations, name: 'PBKDF2', salt: salt as BufferSource },
    base,
    { length: 256, name: 'AES-GCM' },
    false,
    ['encrypt', 'decrypt'],
  );
};

export const isEncryptedContactsFile = (text: string): boolean => {
  try {
    return v.safeParse(encryptedEnvelope, JSON.parse(text)).success;
  } catch {
    return false;
  }
};

/** Encrypts a contacts backup with AES-256-GCM + PBKDF2-SHA256 so names and private call rooms stay confidential. */
export const encryptContacts = async (
  contacts: ReadonlyArray<Contact>,
  passphrase: string,
): Promise<string> => {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveBackupKey(passphrase, salt, PBKDF2_ITERATIONS);
  const plain = new TextEncoder().encode(exportContacts(contacts));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ iv, name: 'AES-GCM' }, key, plain));

  return `${JSON.stringify(
    {
      alg: 'PBKDF2-AES-GCM',
      ct: toBase64(ct),
      iterations: PBKDF2_ITERATIONS,
      iv: toBase64Url(iv),
      salt: toBase64Url(salt),
      v: 2,
    },
    null,
    2,
  )}\n`;
};

/** Decrypts and merges an encrypted contacts backup; returns null if passphrase is wrong or file is invalid. */
export const decryptAndImportContacts = async (
  current: ReadonlyArray<Contact>,
  text: string,
  passphrase: string,
): Promise<Array<Contact> | null> => {
  let envelope;

  try {
    const parsed = v.safeParse(encryptedEnvelope, JSON.parse(text));

    if (!parsed.success) {
      return null;
    }

    envelope = parsed.output;
  } catch {
    return null;
  }

  const iterations = envelope.v === 1 ? LEGACY_PBKDF2_ITERATIONS : envelope.iterations;

  try {
    const key = await deriveBackupKey(passphrase, fromBase64Url(envelope.salt), iterations);
    const plain = await crypto.subtle.decrypt(
      { iv: fromBase64Url(envelope.iv), name: 'AES-GCM' },
      key,
      fromBase64Url(envelope.ct),
    );

    return importContacts(current, new TextDecoder().decode(plain));
  } catch {
    return null;
  }
};

export const shareUri = ({ address, name }: { address: string; name: string }) =>
  SHARE_PREFIX + new URLSearchParams({ address, name });

type CallTarget = { href: `/call?${string}`; room: string };

/** `/call` in the contact's saved private room; that room is made once, when the contact is first added. */
export const callLink = ({
  address,
  callRoom: room,
  name,
}: Pick<Contact, 'address' | 'name'> & { callRoom: string }): CallTarget => ({
  href: `/call?${new URLSearchParams({ peer: name || address.slice(0, 8), room })}`,
  room,
});

/** `/pay` with the contact filled in; a tagged contact goes as a payment URI, which the pay field reads whole. */
export const payLink = ({ address, tag }: { address: string; tag?: number }): `/pay?${string}` =>
  `/pay?${new URLSearchParams({ to: tag === undefined ? address : `xrpl:${address}?dt=${tag}` })}`;

type FoundContact = { address: string; name: string; tag?: number };

// Accepts our share URI, a classic address, an XLS-5d X-Address, or an XRPL payment URI.
export const parseContactText = (text: string): FoundContact | null => {
  const trimmed = text.trim();
  const parsed = parseXrplAddress(trimmed);

  if (parsed) {
    const found: FoundContact = { address: parsed.address, name: '' };

    if (parsed.tag !== null) {
      found.tag = parsed.tag;
    }

    return found;
  }

  if (!trimmed.startsWith(SHARE_PREFIX)) {
    return null;
  }

  const params = new URLSearchParams(trimmed.slice(SHARE_PREFIX.length));
  const found = params.get('address') ?? '';

  if (!isValidClassicAddress(found)) {
    return null;
  }

  return {
    address: found,
    name: (params.get('name') ?? '').trim().slice(0, CONTACT_NAME_MAX),
  };
};

const contactsAtom = storedAtom<Array<Contact>>(STORAGE_KEY, v.array(contact), []);

export const useContacts = (): Array<Contact> => useStored(contactsAtom);

/**
 * What a contact row shows: a SAFE board post counts as a safety report, so whichever of the two is newer wins.
 * Both `at` are Unix seconds.
 */
export const newestSafety = (
  report: { at: number; status: AnpiStatus } | null,
  safePostAt: number | undefined,
): AnpiStatus | null =>
  safePostAt !== undefined && (!report || safePostAt > report.at)
    ? 'SAFE'
    : (report?.status ?? null);
