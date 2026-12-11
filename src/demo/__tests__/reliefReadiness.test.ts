import { expect, test } from 'vite-plus/test';
import type { RpcClient } from 'xrp-dev/client';
import { partialFake } from '../../test/fakes.ts';
import { RLUSD_CURRENCY } from '../../xrpl/escrow.ts';
import {
  blocking,
  issuerCheck,
  readReliefStatus,
  reliefChecks,
  type ReliefStatus,
} from '../reliefReadiness.ts';
import { DONOR_LAYERS, RELIEF_PROXY } from '../scenario.ts';

const ready: ReliefStatus = {
  credentials: [
    {
      kind: 'RISAI',
      state: 'accepted',
      subject: RELIEF_PROXY,
      type: '45434F5F52495341495F4A4D412D323032362D544F4B594F2D4241592D4D3731',
    },
  ],
  donors: [
    { balance: 20, id: 'global', need: 12.5 },
    { balance: 30, id: 'metro', need: 16.25 },
  ],
  escrows: {
    firstCancelUnix: null,
    lastCancelUnix: null,
    open: 0,
    openForHousehold: 0,
    pastDeadline: 0,
  },
  household: 'hh-sato',
  householdBalance: 0,
  issuer: { masterOff: false, signers: null },
  proxyTickets: 3,
};

const levels = (status: ReliefStatus) =>
  Object.fromEntries(reliefChecks(status).map(({ level, name }) => [name, level]));

test('a ledger with funded donors, no open escrow and a Ticket left is ready to record', () => {
  expect(blocking(reliefChecks(ready))).toBe(0);
});

test('a short donor, a missing trust line, an open escrow and no Ticket each show up by name', () => {
  const status: ReliefStatus = {
    ...ready,
    donors: [
      { balance: 20, id: 'global', need: 12.5 },
      { balance: 10, id: 'metro', need: 16.25 },
      { balance: null, id: 'national', need: 22.45 },
    ],
    escrows: { ...ready.escrows, open: 2, openForHousehold: 2, pastDeadline: 1 },
    householdBalance: 4,
    proxyTickets: 0,
  };

  expect(levels(status)).toEqual({
    'RLUSD global': 'ok',
    'RLUSD held by hh-sato': 'warn',
    'RLUSD metro': 'fail',
    'RLUSD national': 'fail',
    'eligibility credentials': 'ok',
    'hh-sato open escrows': 'fail',
    'municipality 2-of-3': 'ok',
    'proxy Tickets': 'warn',
    'relief escrows': 'ok',
  });
  expect(reliefChecks(status).find((check) => check.name === 'RLUSD metro')?.detail).toContain(
    'short by 6.25',
  );
  expect(blocking(reliefChecks(status))).toBe(3);
});

type Reply =
  | { account_data: { TicketCount: number }; account_flags: { disableMasterKey: boolean } }
  | { account_objects: Array<{ index: string; PreviousTxnID: string }> }
  | { lines: Array<{ balance: string; currency: string; limit: string }> }
  | { transactions: [] };

test('the ledger read finds each donor’s RLUSD, falls back to what the rules lock, and counts the proxy’s Tickets', async () => {
  const funded = DONOR_LAYERS[0]!;

  // SAFETY: readReliefStatus only calls account_tx, account_objects, account_lines, ledger_entry and account_info.
  const client = partialFake<
    { request: (method: string, params: { account?: string }) => Promise<Reply> },
    RpcClient
  >({
    request: async (method, { account }) => {
      if (method === 'account_tx') {
        return { transactions: [] };
      }

      if (method === 'account_objects') {
        return { account_objects: [] };
      }

      if (method === 'account_lines') {
        return {
          lines:
            account === funded.wallet
              ? [{ balance: '20', currency: RLUSD_CURRENCY, limit: '100000' }]
              : [],
        };
      }

      if (method === 'account_info') {
        return { account_data: { TicketCount: 3 }, account_flags: { disableMasterKey: false } };
      }

      throw new Error('entryNotFound');
    },
  });

  const status = await readReliefStatus(client);

  // With no earlier grant on the ledger, each need is what the rules lock for hh-sato: half of 1,125,000 yen
  // (3,560.13 RLUSD) ÷ 10,000 from each fund, and nothing from the international pool.
  expect(status.donors.map(({ balance, id, need }) => [id, balance, need])).toEqual([
    ['national', 20, 0.36],
    ['metro', null, 0.36],
    ['global', null, 0],
  ]);
  expect(status.proxyTickets).toBe(3);
  expect(status.credentials.every(({ state }) => state === 'missing')).toBe(true);
  // One ECO_RISAI_<event> per household and the proxy's ECO_DAIRI; no plain ECO_RISAI, since none is on the ledger.
  expect(status.credentials).toHaveLength(6);
  expect(status.escrows.open).toBe(0);
});

// A SignerList set by one seed cannot be signed or undone by another: replacing RELIEF_DEMO_SEED first locks the issuer.
test('an applied 2-of-3 warns before a seed swap, and a seed whose signers are not on the list fails', () => {
  const applied: ReliefStatus = {
    ...ready,
    issuer: { masterOff: true, signers: ['rA', 'rB', 'rC'] },
  };

  expect(issuerCheck(applied)).toMatchObject({ level: 'warn' });
  expect(issuerCheck(applied, ['rA', 'rB', 'rC'])).toMatchObject({ level: 'warn' });
  expect(issuerCheck(applied, ['rX', 'rB', 'rC'])).toMatchObject({
    detail: expect.stringContaining('only the seed that set it'),
    level: 'fail',
  });
  expect(issuerCheck(ready, ['rX'])).toMatchObject({ level: 'ok' });
});
