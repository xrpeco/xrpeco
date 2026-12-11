import { expect, test } from 'vite-plus/test';
import { fakeLedger } from '../../test/fakes.ts';
import { crossCheckControl } from '../crossCheck.ts';

const BOX = 'rPT1Sjq2YGrBMTttX4GZHjKu9dyfzbpAYe';
const OTHER = 'rJcEbVWJ7xFjL8J9LsbxBMVSRY2C7DU7rz';
const STAFF = 'rLNaPoKeeBjZe2qs6x52yVPZpZ8td4dc6w';

const LEDGER_HASHES = new Map([
  [99, '9A1D6D0E3B5F4A6C2E8B7D1F0C3A5E7B9D2F4A6C8E0B1D3F5A7C9E1B3D5F7A9C'],
  [100, '4BC50C9B0D8515D3EAAE1E74B29A95804346C491EE1A95BF25E4AAB854A6A652'],
]);

type NodeAnswer = {
  delegate?: string;
  ledgerIndex?: number;
  permissions?: Array<string>;
  regularKey?: string;
  unreachable?: boolean;
};

const delegateObjects = (delegate: string | undefined, permissions: Array<string>) =>
  delegate
    ? [
        {
          Account: BOX,
          Authorize: delegate,
          Permissions: permissions.map((PermissionValue) => ({ Permission: { PermissionValue } })),
        },
      ]
    : [];

const accountData = (regularKey: string | undefined) =>
  regularKey ? { Flags: 0, RegularKey: regularKey } : { Flags: 0 };

const node = ({
  delegate,
  ledgerIndex = 100,
  permissions = ['Payment'],
  regularKey,
  unreachable,
}: NodeAnswer) =>
  fakeLedger({
    account_info: () => {
      if (unreachable) {
        throw new Error('timeout');
      }

      return {
        account_data: accountData(regularKey),
        ledger_hash: LEDGER_HASHES.get(ledgerIndex),
        ledger_index: ledgerIndex,
      };
    },
    account_objects: () => ({ account_objects: delegateObjects(delegate, permissions) }),
  }).client;

test('agreeing nodes report every account that can move the money, bound to one ledger', async () => {
  const check = await crossCheckControl(
    [node({ delegate: STAFF, regularKey: OTHER }), node({ delegate: STAFF, regularKey: OTHER })],
    BOX,
  );

  expect(check.mismatches).toEqual([]);
  expect(check.nodes).toEqual({ agreeing: 2, asked: 2, disagreeing: 0 });
  expect(check.ledger).toEqual({
    hash: '4BC50C9B0D8515D3EAAE1E74B29A95804346C491EE1A95BF25E4AAB854A6A652',
    index: 100,
  });
  expect(check.controllers).toEqual([
    { account: BOX, kind: 'master' },
    { account: OTHER, kind: 'regular' },
    { account: STAFF, kind: 'delegate' },
  ]);
});

test('a delegate without Payment is listed with its permissions but cannot move the money', async () => {
  const check = await crossCheckControl(
    [node({ delegate: STAFF, permissions: ['AccountDomainSet'] })],
    BOX,
  );

  expect(check.controllers).toEqual([{ account: BOX, kind: 'master' }]);
  expect(check.delegates).toEqual([
    { account: BOX, delegate: STAFF, permissions: ['AccountDomainSet'] },
  ]);
});

test('a node that answers a different regular key or delegate is reported, not smoothed over', async () => {
  const check = await crossCheckControl(
    [node({ regularKey: OTHER }), node({ delegate: STAFF })],
    BOX,
  );

  expect(check.nodes.agreeing).toBe(2);
  expect(check.mismatches).toEqual([
    { field: 'delegated', node: 1 },
    { field: 'regularKey', node: 1 },
  ]);
});

test('the warning counts servers, not fields: one server wrong on two fields is one server', async () => {
  const check = await crossCheckControl(
    [node({}), node({ delegate: STAFF, regularKey: OTHER }), node({})],
    BOX,
  );

  expect(check.mismatches).toHaveLength(2);
  expect(check.nodes).toEqual({ agreeing: 3, asked: 3, disagreeing: 1 });
});

test('a node that grants the same delegate more permissions is reported', async () => {
  const check = await crossCheckControl(
    [
      node({ delegate: STAFF }),
      node({ delegate: STAFF, permissions: ['Payment', 'AccountDomainSet'] }),
    ],
    BOX,
  );

  expect(check.mismatches).toEqual([{ field: 'delegated', node: 1 }]);
});

test('a node that cannot answer that ledger is left out of the count instead of failing the read', async () => {
  const check = await crossCheckControl(
    [node({ regularKey: OTHER }), node({ unreachable: true }), node({ ledgerIndex: 99 })],
    BOX,
  );

  expect(check.nodes).toEqual({ agreeing: 1, asked: 3, disagreeing: 0 });
  expect(check.mismatches).toEqual([]);
  expect(check.ledger.index).toBe(100);
});
