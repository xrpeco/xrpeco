import { beforeEach, expect, test, vi } from 'vite-plus/test';
import { ClientError, type RpcClient } from 'xrp-dev/client';
import type { TxJson } from 'xrp-dev/codec';
import type { Wallet } from 'xrp-dev/wallet';
import { sweepRevokedResidence } from '../../../crons/_residence.ts';
import { registerBinding } from '../../../db/schema.ts';
import { fakeLedger, partialFake, testWallet } from '../../test/fakes.ts';
import { clearTables, db } from '../../test/sqliteDb.ts';
import { CREDENTIALS } from '../../xrpl/credential.ts';
import { hexUtf8 } from '../../xrpl/hex.ts';
import { evidenceKey } from '../authority.ts';

const MASTER = 'test-residence-sweep-seed';
const ISSUER = testWallet(1).address;
const REVOKED_WALLET = testWallet(2).address;
const ACTIVE_WALLET = testWallet(3).address;
const LICENCE_WALLET = testWallet(4).address;
const ISSUED_AT = new Date(1_795_000_000_000);

const { held, submitAs } = vi.hoisted(() => ({
  held: { subjects: new Set<string>() },
  submitAs:
    vi.fn<
      (_client: RpcClient, _wallet: Wallet, txs: ReadonlyArray<TxJson>) => Promise<Array<string>>
    >(),
}));

vi.mock('void/db', () => import('../../test/voidDb.ts'));

vi.mock('../../relief/ledger.ts', () => ({
  submitAs,
  withRole: <T>(_master: string, _role: string, fn: (wallet: Wallet) => Promise<T>) =>
    fn(partialFake<{ address: string }, Wallet>({ address: ISSUER })),
}));

const ledger = fakeLedger({
  ledger_entry: (params) => {
    const subject = params.credential?.subject ?? '';

    if (!held.subjects.has(subject)) {
      throw new ClientError({ message: 'entryNotFound', reason: 'rippled_error' });
    }

    return {
      index: 'D'.repeat(64),
      node: {
        CredentialType: CREDENTIALS.JUMIN,
        Flags: 0x00_01_00_00,
        Issuer: ISSUER,
        Subject: subject,
        URI: hexUtf8('xrp.eco/jumin/v1/13123/mynumber/20230401'),
      },
    };
  },
});

vi.mock('../../xrpl/serverClient.ts', () => ({ historyClient: () => ledger.client }));

beforeEach(() => {
  clearTables('register_binding');
  held.subjects = new Set();
  submitAs.mockReset();
  submitAs.mockResolvedValue(['A'.repeat(64)]);
});

test('sweepRevokedResidence deletes the ledger credential and removes the register_binding row for a revoked certificate', async () => {
  const [revokedEvidence, activeEvidence] = await Promise.all([
    evidenceKey(MASTER, 'JPKI-0005'),
    evidenceKey(MASTER, 'JPKI-0001'),
  ]);

  await db.insert(registerBinding).values([
    {
      address: REVOKED_WALLET,
      evidence: revokedEvidence,
      issuedAt: ISSUED_AT,
      method: 'mynumber',
      municipality: '13123',
      pendingUntil: null,
      person: 'person-revoked',
    },
    {
      address: ACTIVE_WALLET,
      evidence: activeEvidence,
      issuedAt: ISSUED_AT,
      method: 'mynumber',
      municipality: '13107',
      pendingUntil: null,
      person: 'person-active',
    },
    {
      address: LICENCE_WALLET,
      evidence: null,
      issuedAt: ISSUED_AT,
      method: 'license',
      municipality: '13108',
      pendingUntil: null,
      person: 'person-licence',
    },
  ]);

  held.subjects = new Set([REVOKED_WALLET, ACTIVE_WALLET]);

  await sweepRevokedResidence(
    partialFake({}),
    partialFake({ RELIEF_DEMO_SEED: MASTER, XRPL_NETWORK: 'xrpl:testnet' }),
    partialFake({}),
  );

  expect(submitAs).toHaveBeenCalledOnce();
  expect(submitAs.mock.calls[0]![2]).toEqual([
    {
      Account: ISSUER,
      CredentialType: CREDENTIALS.JUMIN,
      Issuer: ISSUER,
      Subject: REVOKED_WALLET,
      TransactionType: 'CredentialDelete',
    },
  ]);

  const remaining = await db.select().from(registerBinding);
  expect(remaining.map((row) => row.address).toSorted()).toEqual(
    [ACTIVE_WALLET, LICENCE_WALLET].toSorted(),
  );
});

test('sweepRevokedResidence revokes at most 20 wallets a run and leaves the rest for the next run', async () => {
  const evidence = await evidenceKey(MASTER, 'JPKI-0005');
  const wallets = Array.from({ length: 21 }, (_, index) => testWallet(10 + index).address);

  // One row per insert: D1 binds at most 100 parameters per statement.
  await Promise.all(
    wallets.map((address, index) =>
      db.insert(registerBinding).values({
        address,
        evidence,
        issuedAt: ISSUED_AT,
        method: 'mynumber',
        municipality: '13123',
        pendingUntil: null,
        person: `person-${index}`,
      }),
    ),
  );

  held.subjects = new Set(wallets);

  await sweepRevokedResidence(
    partialFake({}),
    partialFake({ RELIEF_DEMO_SEED: MASTER, XRPL_NETWORK: 'xrpl:testnet' }),
    partialFake({}),
  );

  const sent = submitAs.mock.calls[0]![2].map((tx) => tx.Subject);
  const remaining = (await db.select().from(registerBinding)).map((row) => row.address);

  expect(sent).toHaveLength(20);
  expect(remaining).toHaveLength(1);
  expect(sent).not.toContain(remaining[0]);
});
