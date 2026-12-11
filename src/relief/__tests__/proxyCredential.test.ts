import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';
import type { RpcClient } from 'xrp-dev/client';
import type { TxJson } from 'xrp-dev/codec';
import {
  RELIEF_ISSUER,
  RELIEF_KEEPER,
  RELIEF_PROXY,
  RELIEF_SCENARIO,
} from '../../demo/scenario.ts';
import { partialFake, testWallet } from '../../test/fakes.ts';
import { CREDENTIALS } from '../../xrpl/credential.ts';
import { RLUSD_CURRENCY } from '../../xrpl/escrow.ts';
import { hexUtf8 } from '../../xrpl/hex.ts';
import { rippleTime } from '../../xrpl/rippleTime.ts';
import { type EligibilityResult, evaluateEligibility, findHousehold, findZone } from '../engine.ts';
import { issueEligibility } from '../ledger.ts';

/** This disaster's own credential, issued the way the staff route issues it. */
const issueMain = (client: RpcClient, result: EligibilityResult, proxy?: string) =>
  issueEligibility(client, 'master', result, {
    eventCode: RELIEF_SCENARIO.eventCode,
    origin: 'https://xrp.eco',
    proxy,
  });

const { refuse, signed } = vi.hoisted(() => ({
  refuse: { create: '', keeperSequence: 0 },
  signed: new Array<{ role: string; tx: TxJson }>(),
}));

vi.mock('../../demo/keys.ts', async (original) => ({
  ...(await original<typeof import('../../demo/keys.ts')>()),
  reliefWallet: (_master: string, role: string) => ({
    destroy: () => undefined,
    sign: (tx: TxJson) => {
      signed.push({ role, tx });

      return { tx_blob: '' };
    },
  }),
}));

vi.mock('../../xrpl/send.ts', async (original) => ({
  ...(await original<typeof import('../../xrpl/send.ts')>()),
  signAndSubmitAll: async (
    _client: RpcClient,
    txs: ReadonlyArray<TxJson>,
    { sign }: { sign: (txs: ReadonlyArray<TxJson>) => Promise<Array<string>> },
  ) => {
    // The dry run's refusal of the eligibility CredentialCreate, as src/xrpl/destination.ts words it.
    const [first] = txs;

    if (
      refuse.create &&
      first?.TransactionType === 'CredentialCreate' &&
      first.CredentialType === hexUtf8('ECO_RISAI_JMA-2026-TOKYO-BAY-M71-D2')
    ) {
      throw new Error(`The ledger would refuse this transaction (${refuse.create}).`);
    }

    // The keeper's cron return took the Sequence this delete was filled with.
    if (refuse.keeperSequence > 0 && first?.Account === RELIEF_KEEPER) {
      refuse.keeperSequence--;

      throw new Error('The ledger would refuse this transaction (tefPAST_SEQ).');
    }

    await sign(txs);

    return txs.map((_tx, index) => ({ hash: String(index) }));
  },
}));

beforeEach(() => {
  refuse.create = '';
  refuse.keeperSequence = 0;
  signed.length = 0;
});

afterEach(() => {
  vi.useRealTimers();
});

const EVENT_RISAI = hexUtf8('ECO_RISAI_JMA-2026-TOKYO-BAY-M71-D2');

// A household that already requires deposit authorization and holds an RLUSD trust line unless `noLine`. Reads the one
// credential `held` describes (or none), as the ledger's ledger_entry would. `signerList`: the issuer
// has a 2-of-3 SignerList; `eligible`: hh-sato already holds its accepted ECO_RISAI_<event>.
const ledgerHolding = (
  held: { Expiration: number } | null,
  { eligible = false, noLine = false, signerList = false } = {},
) =>
  // SAFETY: issueEligibility only calls `request` with account_info, account_lines, account_objects and ledger_entry.
  partialFake<
    {
      request: (
        method: string,
        params: { credential?: { credential_type: string } },
      ) => Promise<object>;
    },
    RpcClient
  >({
    request: async (method, params) => {
      if (method === 'account_lines') {
        return {
          lines: noLine ? [] : [{ balance: '0', currency: RLUSD_CURRENCY, limit: '100000' }],
        };
      }

      if (method === 'account_info') {
        return { account_flags: { depositAuth: true } };
      }

      if (method === 'account_objects') {
        return {
          account_objects: signerList
            ? [
                {
                  SignerEntries: [testWallet(11), testWallet(12), testWallet(13)].map((wallet) => ({
                    SignerEntry: { Account: wallet.address, SignerWeight: 1 },
                  })),
                  SignerQuorum: 2,
                },
              ]
            : [],
        };
      }

      if (eligible && params.credential?.credential_type === EVENT_RISAI) {
        return {
          index: 'CD'.repeat(32),
          node: {
            CredentialType: EVENT_RISAI,
            Flags: 0x00_01_00_00,
            Issuer: RELIEF_ISSUER,
            Subject: findHousehold('hh-sato')!.wallet,
          },
        };
      }

      if (held && params.credential?.credential_type === CREDENTIALS.DAIRI) {
        return {
          index: 'AB'.repeat(32),
          node: {
            CredentialType: CREDENTIALS.DAIRI,
            Flags: 0,
            Issuer: RELIEF_ISSUER,
            Subject: testWallet(7).address,
            ...held,
          },
        };
      }

      throw new Error('entryNotFound');
    },
  });

const satoResult = () => {
  const household = findHousehold('hh-sato')!;

  return evaluateEligibility(household, findZone(household.zoneId)!);
};

const dairiSteps = () => signed.filter(({ tx }) => tx.CredentialType === CREDENTIALS.DAIRI);

test('a helper’s own passkey account gets the proxy credential, and only that account can accept it', async () => {
  const household = findHousehold('hh-sato')!;
  const result = evaluateEligibility(household, findZone(household.zoneId)!);
  const helper = testWallet(7).address;

  await issueMain(ledgerHolding(null), result, helper);

  const proxySteps = signed.filter(({ tx }) => tx.CredentialType === CREDENTIALS.DAIRI);

  expect(proxySteps.map(({ role, tx }) => [role, tx.TransactionType, tx.Subject])).toEqual([
    ['issuer', 'CredentialCreate', helper],
  ]);
});

test('a helper’s credential ends after a day, the demo proxy’s never does', async () => {
  // 2026-12-10T06:00:00Z is Ripple time 850197600; a day later is 850284000.
  vi.useFakeTimers({ now: new Date('2026-12-10T06:00:00Z'), toFake: ['Date'] });
  await issueMain(ledgerHolding(null), satoResult(), testWallet(7).address);

  const created = dairiSteps().find(({ tx }) => tx.TransactionType === 'CredentialCreate')!;

  expect(created.tx.Expiration).toBe(850_284_000);

  signed.length = 0;
  await issueMain(ledgerHolding(null), satoResult(), RELIEF_PROXY);

  const demo = dairiSteps().find(({ tx }) => tx.TransactionType === 'CredentialCreate')!;

  expect(demo.tx.Expiration).toBeUndefined();
});

test('a helper whose credential has ended gets it deleted and issued again in one go', async () => {
  const ended = { Expiration: rippleTime(new Date(Date.now() - 60_000)) };

  await issueMain(ledgerHolding(ended), satoResult(), testWallet(7).address);

  expect(dairiSteps().map(({ role, tx }) => [role, tx.TransactionType])).toEqual([
    ['issuer', 'CredentialDelete'],
    ['issuer', 'CredentialCreate'],
  ]);
});

test('under a SignerList the issuer’s key signs nothing: the eligibility credential comes back for two signers', async () => {
  const issued = await issueMain(ledgerHolding(null, { signerList: true }), satoResult());

  expect(issued.cosign?.TransactionType).toBe('CredentialCreate');
  expect(issued.cosign?.Account).toBe(RELIEF_ISSUER);
  expect(signed).toEqual([]);
});

test('under a SignerList an ended helper credential is deleted by the keeper, and only the new one waits for two signers', async () => {
  const ended = { Expiration: rippleTime(new Date(Date.now() - 60_000)) };
  const helper = testWallet(7).address;

  // The household's eligibility is already on the ledger and accepted, so the proxy step is next.
  const issued = await issueMain(
    ledgerHolding(ended, { eligible: true, signerList: true }),
    satoResult(),
    helper,
  );

  expect(dairiSteps().map(({ role, tx }) => [role, tx.TransactionType, tx.Account])).toEqual([
    ['keeper', 'CredentialDelete', RELIEF_KEEPER],
  ]);

  expect(issued.cosign?.TransactionType).toBe('CredentialCreate');
  expect(issued.cosign?.Subject).toBe(helper);
});

test.each([
  [1, 'is filled and sent once more'],
  [2, 'fails the request when the retry loses too'],
])('a keeper delete that loses its Sequence %i time(s) %s', async (times) => {
  refuse.keeperSequence = times;

  const issue = issueMain(
    ledgerHolding(
      { Expiration: rippleTime(new Date(Date.now() - 60_000)) },
      { eligible: true, signerList: true },
    ),
    satoResult(),
    testWallet(7).address,
  );

  if (times === 1) {
    expect((await issue).cosign?.TransactionType).toBe('CredentialCreate');
    expect(dairiSteps().map(({ role, tx }) => [role, tx.TransactionType])).toEqual([
      ['keeper', 'CredentialDelete'],
    ]);
  } else {
    await expect(issue).rejects.toThrow('tefPAST_SEQ');
  }
});

const risaiSteps = () => signed.filter(({ tx }) => tx.CredentialType === EVENT_RISAI);

test('eligibility is issued as this disaster’s own credential type', async () => {
  const issued = await issueMain(ledgerHolding(null), satoResult());

  expect(issued.alreadyIssued).toBe(false);
  expect(risaiSteps().map(({ role, tx }) => [role, tx.TransactionType])).toEqual([
    ['issuer', 'CredentialCreate'],
    ['hh-sato', 'CredentialAccept'],
  ]);
});

test('a second issue for the same household and disaster is “already issued”, and creates nothing', async () => {
  const issued = await issueMain(ledgerHolding(null, { eligible: true }), satoResult());

  expect(issued.alreadyIssued).toBe(true);
  expect(risaiSteps()).toEqual([]);
});

test('the ledger’s tecDUPLICATE (a second issue racing the first) is “already issued”, not an error', async () => {
  refuse.create = 'tecDUPLICATE';

  const issued = await issueMain(ledgerHolding(null), satoResult());

  expect(issued.alreadyIssued).toBe(true);
});

test('any other refusal of the credential still fails the issue', async () => {
  refuse.create = 'tecNO_TARGET';

  await expect(issueMain(ledgerHolding(null), satoResult())).rejects.toThrow('tecNO_TARGET');
});

test('a household with no RLUSD trust line is refused proxy claims and asked for its own TrustSet', async () => {
  await expect(
    issueMain(ledgerHolding(null, { noLine: true }), satoResult(), testWallet(7).address),
  ).rejects.toThrow(/no RLUSD trust line.*its own TrustSet/);
  expect(dairiSteps()).toEqual([]);
  expect(signed.some(({ tx }) => tx.TransactionType === 'EscrowFinish')).toBe(false);
});
