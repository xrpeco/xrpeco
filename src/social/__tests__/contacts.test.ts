import { expect, test } from 'vite-plus/test';
import { classicToXAddress } from 'xrp-dev/address';
import { testWallet } from '../../test/fakes.ts';
import { parseXrplAddress } from '../../xrpl/schemas.ts';
import {
  callLink,
  decryptAndImportContacts,
  encryptContacts,
  exportContacts,
  importContacts,
  isEncryptedContactsFile,
  newestSafety,
  parseContacts,
  parseContactText,
  payLink,
  shareUri,
  upsertContact,
  withCallRooms,
  type Contact,
} from '../contacts.ts';

const alice = 'rPT1Sjq2YGrBMTttX4GZHjKu9dyfzbpAYe';
const bob = 'rHsMGQEkVNJmpGWs8XUBoTBiAAbwxZN5v3';

test('a shared contact URI parses back to the same address and name', () => {
  expect(parseContactText(shareUri({ address: alice, name: '山田 花子' }))).toEqual({
    address: alice,
    name: '山田 花子',
  });
});

test('a bare address is accepted, anything else is not', () => {
  expect(parseContactText(` ${bob} `)).toEqual({ address: bob, name: '' });
  expect(parseContactText('xrp.eco:contact?address=rNotAnAddress&name=x')).toBeNull();
  expect(parseContactText('https://example.com')).toBeNull();
});

test('adding a known address updates its name instead of duplicating it', () => {
  const list = upsertContact(
    upsertContact([], { addedAt: 1, address: alice, callRoom: 'eco-0123456789abcdef', name: 'A' }),
    { addedAt: 2, address: bob, name: 'B' },
  );

  const again = upsertContact(list, { addedAt: 3, address: alice, name: 'Alice' });

  expect(again).toHaveLength(2);
  expect(again.find((c) => c.address === alice)).toEqual({
    addedAt: 1,
    address: alice,
    callRoom: 'eco-0123456789abcdef',
    name: 'Alice',
  });
});

test('re-adding a known address with a note keeps the newer note, without one keeps the old', () => {
  const list = upsertContact([], {
    addedAt: 1,
    address: alice,
    callRoom: 'eco-0123456789abcdef',
    name: 'A',
    note: 'old',
  });
  const noted = upsertContact(list, { addedAt: 2, address: alice, name: '', note: 'new' });

  expect(noted).toEqual([
    { addedAt: 1, address: alice, callRoom: 'eco-0123456789abcdef', name: 'A', note: 'new' },
  ]);
  expect(upsertContact(noted, { addedAt: 3, address: alice, name: 'B' })).toEqual([
    { addedAt: 1, address: alice, callRoom: 'eco-0123456789abcdef', name: 'B', note: 'new' },
  ]);
});

test('corrupt storage reads as an empty book', () => {
  expect(parseContacts('{not json')).toEqual([]);
  expect(parseContacts(JSON.stringify([{ address: 'rBogus', name: 'x' }]))).toEqual([]);
  expect(parseContacts(null)).toEqual([]);
});

test('contacts saved on one phone and loaded on another join what the other phone has', () => {
  const oldPhone = [
    { addedAt: 2, address: bob, name: '弟' },
    { addedAt: 1, address: alice, name: '母', note: '持病あり' },
  ];

  const newPhone = [{ addedAt: 3, address: alice, name: '' }];

  const merged = importContacts(newPhone, exportContacts(oldPhone));

  expect(merged?.map(({ address, name, note }) => ({ address, name, note }))).toEqual([
    { address: bob, name: '弟', note: undefined },
    { address: alice, name: '母', note: '持病あり' },
  ]);
});

test('a file that is not a saved contacts list changes nothing', () => {
  const current = [{ addedAt: 1, address: alice, name: '母' }];

  expect(importContacts(current, 'not json')).toBeNull();
  expect(
    importContacts(current, JSON.stringify([{ address: 'rNotAnAddress', name: 'x' }])),
  ).toBeNull();
});

// An exchange credits a payment by its destination tag: a contact saved without it would send money nobody is credited.
test('a contact saved from an X-Address or a payment URI keeps its destination tag, and Pay gets it back', () => {
  const exchange = testWallet(3).address;
  const xAddress = classicToXAddress({ address: exchange, tag: 12_345, test: false });

  expect(parseContactText(xAddress)).toEqual({ address: exchange, name: '', tag: 12_345 });
  expect(parseContactText(`xrpl:${exchange}?dt=12345`)).toEqual({
    address: exchange,
    name: '',
    tag: 12_345,
  });
  expect(parseContactText(exchange)).toEqual({ address: exchange, name: '' });

  const link = new URL(payLink({ address: exchange, tag: 12_345 }), 'https://xrp.eco');

  expect(link.pathname).toBe('/pay');
  expect(parseXrplAddress(link.searchParams.get('to') ?? '')).toMatchObject({
    address: exchange,
    tag: 12_345,
  });
  expect(new URL(payLink({ address: exchange }), 'https://xrp.eco').searchParams.get('to')).toBe(
    exchange,
  );
});

// Alice and Bob at one exchange share its deposit address; re-adding it with Bob's tag once overwrote Alice's tag
// and, with the name left empty, kept her name on it: money "to Alice" went to Bob.
test('a stored contact keeps its tag, and the same address with another tag adds a second contact', () => {
  const exchange = testWallet(3).address;
  const saved = { addedAt: 1_795_000_000_000, address: exchange, name: 'アリス', tag: 12_345 };
  const other = {
    addedAt: 1_795_000_100_000,
    address: exchange,
    callRoom: 'eco-0123456789abcdef',
    name: '',
    tag: 678,
  };

  expect(parseContacts(JSON.stringify([saved]))).toEqual([saved]);
  expect(upsertContact([saved], other)).toEqual([other, saved]);
  expect(upsertContact([saved], { ...saved, addedAt: 1_795_000_100_000, name: '' })).toEqual([
    saved,
  ]);
});

test('callLink opens the room the contact was saved with, every time', () => {
  const link = callLink({ address: alice, callRoom: 'eco-0123456789abcdef', name: '母' });

  expect(link.room).toBe('eco-0123456789abcdef');
  expect(new URL(link.href, 'https://xrp.eco').searchParams.get('room')).toBe(
    'eco-0123456789abcdef',
  );
});

test('a new contact gets a private call room once, and re-adding it keeps that room', () => {
  const [added] = upsertContact([], { addedAt: 1, address: alice, name: '母' });

  expect(added?.callRoom).toMatch(/^eco-[0-9a-f]{16}$/);

  const [readded] = upsertContact([added as Contact], { addedAt: 2, address: alice, name: '母' });

  expect(readded?.callRoom).toBe(added?.callRoom);
});

test('withCallRooms gives only room-less contacts a room, and returns null once all have one', () => {
  const kept = { addedAt: 1, address: bob, callRoom: 'eco-0123456789abcdef', name: '父' };
  const filled = withCallRooms([{ addedAt: 2, address: alice, name: '母' }, kept]);

  expect(filled?.[0]?.callRoom).toMatch(/^eco-[0-9a-f]{16}$/);
  expect(filled?.[1]).toEqual(kept);
  expect(withCallRooms(filled ?? [])).toBeNull();
});

test('encrypted contact backup round-trips with the right passphrase and rejects wrong passphrases', async () => {
  const list = [
    {
      addedAt: 1,
      address: alice,
      callRoom: 'eco-0123456789abcdef',
      name: '母',
      note: '持病あり',
    },
  ];
  const encrypted = await encryptContacts(list, 'kizuna-2026');

  expect(isEncryptedContactsFile(encrypted)).toBe(true);
  expect(encrypted).not.toContain(alice);
  expect(encrypted).not.toContain('eco-0123456789abcdef');
  expect(await decryptAndImportContacts([], encrypted, 'wrong-passphrase')).toBeNull();
  expect(await decryptAndImportContacts([], encrypted, 'kizuna-2026')).toEqual(list);
});

test('a v1 backup written before iteration counts were stored still opens', async () => {
  const legacy =
    '{"alg":"PBKDF2-AES-GCM","ct":"OnQPiBTENMT0mSGeLxOn1IzrElSWNxKXcAnpVlIIHR7Q5j26suTI0j2HAF4wJwxqzai9OkDThl5lIdKcthH3J0tlGqe57rnLy5wwHWl3ca8q2IykNsldWvBIRyFOfutgC43yEGIsvC7rF3hvwl6lZKU6JSM4g/6CYdjqCLEsVCPpp8DPI6h8S/zjPi2DR3cTGVtTBOX40F66dLNywg==","iv":"p/ThOMwzZ72kW+uA","salt":"cC23PJT5gLZ6fZHs4gRP7Q==","v":1}';

  expect(await decryptAndImportContacts([], legacy, 'kizuna-2026')).toEqual([
    { addedAt: 1, address: alice, callRoom: 'eco-0123456789abcdef', name: '母' },
  ]);
});

test('a newer SAFE board post overrides an older report, but not a newer one', () => {
  expect(newestSafety(null, 100)).toBe('SAFE');
  expect(newestSafety({ at: 50, status: 'NEED_HELP' }, 100)).toBe('SAFE');
  expect(newestSafety({ at: 150, status: 'NEED_HELP' }, 100)).toBe('NEED_HELP');
  expect(newestSafety(null, undefined)).toBeNull();
});
