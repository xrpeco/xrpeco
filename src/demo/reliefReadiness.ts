import * as v from 'valibot';
import type { RpcClient } from 'xrp-dev/client';
import { donorYen, findHousehold, testnetLock, toRlusd } from '../relief/engine.ts';
import { readReliefEscrows } from '../relief/ledger.ts';
import type { DonorLayer } from '../relief/types.ts';
import { isMissing } from '../xrpl/account.ts';
import { readCredential } from '../xrpl/credential.ts';
import { readSignerList } from '../xrpl/multisig.ts';
import { lastCycle, rlusdHeld } from './refill.ts';
import { demoCredentials, isLegacyRisai, type DemoCredential } from './reset.ts';
import {
  DONOR_LAYERS,
  MOCK_HOUSEHOLDS,
  RELIEF_ISSUER,
  RELIEF_PROXY,
  RELIEF_SCENARIO,
} from './scenario.ts';

// Read-only readiness checks of the testnet ledger (tools/demo/relief-accounts.ts --status).

const DEMO_HOUSEHOLD = 'hh-sato';

// What one cycle for the household locks in this donor by the rules; used only while the ledger has no earlier grant
// from that donor.
const ruleNeed = (householdId: string, donor: DonorLayer) => {
  const household = findHousehold(householdId);

  return household ? testnetLock(toRlusd(donorYen(donor, household))) : null;
};

type CredentialState = 'accepted' | 'expired' | 'missing' | 'pending';

export type ReliefStatus = {
  credentials: Array<DemoCredential & { state: CredentialState }>;
  donors: Array<{
    /** RLUSD held, or null where the account has no RLUSD trust line (run --fund). */
    balance: number | null;
    id: string;
    /** What one cycle for `household` locks in this donor: its last escrow, else what the rules lock. */
    need: number | null;
  }>;
  escrows: {
    /** CancelAfter (unix seconds) of the earliest and the latest escrow still running; null when none is. */
    firstCancelUnix: number | null;
    lastCancelUnix: number | null;
    open: number;
    /** Past CancelAfter and not yet returned. */
    pastDeadline: number;
    /** Open escrows to `household`. */
    openForHousehold: number;
  };
  household: string;
  /** RLUSD the household holds from earlier claims. */
  householdBalance: number | null;
  /** The mock municipality's SignerList members (null: it signs alone) and whether its master key is off. */
  issuer: { masterOff: boolean; signers: Array<string> | null };
  /** Tickets the demo proxy has left for offline claims, or null when its account is not on the ledger. */
  proxyTickets: number | null;
};

const ticketCount = v.object({ account_data: v.object({ TicketCount: v.optional(v.number()) }) });
const masterFlag = v.object({ account_flags: v.object({ disableMasterKey: v.boolean() }) });

const readIssuer = async (client: RpcClient): Promise<ReliefStatus['issuer']> => {
  const [info, list] = await Promise.all([
    client.request('account_info', { account: RELIEF_ISSUER, ledger_index: 'validated' }),
    readSignerList(client, RELIEF_ISSUER),
  ]);

  return {
    masterOff: v.parse(masterFlag, info).account_flags.disableMasterKey,
    signers: list ? [...list.weights.keys()] : null,
  };
};

/** account_info's TicketCount, or null when the account is not on the ledger. */
export const readTicketCount = async (client: RpcClient, account: string) => {
  try {
    return (
      v.parse(
        ticketCount,
        await client.request('account_info', { account, ledger_index: 'validated' }),
      ).account_data.TicketCount ?? 0
    );
  } catch (error) {
    if (error instanceof Error && isMissing(error)) {
      return null;
    }

    throw error;
  }
};

const readState = async (
  client: RpcClient,
  credential: DemoCredential,
): Promise<CredentialState> => {
  const issued = await readCredential(client, { ...credential, issuer: RELIEF_ISSUER });

  if (!issued) {
    return 'missing';
  }

  return issued.expired ? 'expired' : issued.accepted ? 'accepted' : 'pending';
};

export const readReliefStatus = async (
  client: RpcClient,
  household = DEMO_HOUSEHOLD,
  nowUnix = Date.now() / 1000,
): Promise<ReliefStatus> => {
  const escrows = await readReliefEscrows(client, nowUnix);
  const need = lastCycle(escrows, household);
  const running = escrows.filter((escrow) => escrow.status === 'escrowed');

  const open = escrows.filter(
    (escrow) => escrow.status !== 'claimed' && escrow.status !== 'reclaimed',
  );

  const target = MOCK_HOUSEHOLDS.find((item) => item.id === household);

  const [donors, householdBalance, credentials, proxyTickets, issuer] = await Promise.all([
    Promise.all(
      DONOR_LAYERS.map(async (donor) => ({
        balance: await rlusdHeld(client, donor.wallet),
        id: donor.id,
        need: need[donor.id] ?? ruleNeed(household, donor),
      })),
    ),
    target ? rlusdHeld(client, target.wallet) : null,
    // A plain ECO_RISAI from before per-event types is listed only while one is on the ledger.
    Promise.all(
      demoCredentials(MOCK_HOUSEHOLDS, RELIEF_PROXY, [RELIEF_SCENARIO.eventCode]).map(
        async (credential) => ({
          ...credential,
          state: await readState(client, credential),
        }),
      ),
    ).then((all) => all.filter((item) => item.state !== 'missing' || !isLegacyRisai(item))),
    readTicketCount(client, RELIEF_PROXY),
    readIssuer(client),
  ]);

  return {
    credentials,
    donors,
    escrows: {
      firstCancelUnix:
        running.length === 0 ? null : Math.min(...running.map((e) => e.cancelAfterUnix)),
      lastCancelUnix:
        running.length === 0 ? null : Math.max(...running.map((e) => e.cancelAfterUnix)),
      open: open.length,
      openForHousehold: open.filter((escrow) => escrow.householdId === household).length,
      pastDeadline: open.filter((escrow) => escrow.status === 'expired_ready').length,
    },
    household,
    householdBalance,
    issuer,
    proxyTickets,
  };
};

export type Check = { detail: string; level: 'fail' | 'ok' | 'warn'; name: string };

const cents = (rlusd: number) => Math.round(rlusd * 100) / 100;

const day = (unix: number) => new Date(unix * 1000).toISOString().replace('T', ' ').slice(0, 16);

const subjectName = (subject: string) =>
  MOCK_HOUSEHOLDS.find((item) => item.wallet === subject)?.id ?? 'proxy';

const escrowChecks = ({ escrows, household }: ReliefStatus): Array<Check> => [
  {
    detail:
      escrows.openForHousehold === 0
        ? 'none'
        : `${escrows.openForHousehold} open; wait for the deadline and press "Return all expired"`,
    level: escrows.openForHousehold === 0 ? 'ok' : 'fail',
    name: `${household} open escrows`,
  },
  {
    detail:
      escrows.open === 0
        ? 'none open'
        : `${escrows.open} open, ${escrows.pastDeadline} past their deadline${
            escrows.firstCancelUnix === null || escrows.lastCancelUnix === null
              ? ''
              : `; running ones end ${day(escrows.firstCancelUnix)} to ${day(escrows.lastCancelUnix)} UTC`
          }`,
    level: 'ok',
    name: 'relief escrows',
  },
];

const donorCheck = (
  { balance, id, need }: ReliefStatus['donors'][number],
  household: string,
): Check => {
  const name = `RLUSD ${id}`;

  if (balance === null) {
    return {
      detail:
        'no RLUSD trust line (tools/demo/relief-accounts.ts --fund), then claim RLUSD at tryrlusd.com',
      level: 'fail',
      name,
    };
  }

  if (need === null) {
    return { detail: `${balance} held, need unknown (no earlier grant)`, level: 'warn', name };
  }

  const short = balance < need;

  return {
    detail: `${balance} held, ${need} needed for one ${household} cycle${short ? ` — short by ${cents(need - balance)}` : ''}`,
    level: short ? 'fail' : 'ok',
    name,
  };
};

const heldChecks = ({ household, householdBalance }: ReliefStatus): Array<Check> =>
  householdBalance !== null && householdBalance > 0
    ? [
        {
          detail: `${householdBalance} claimed earlier; the owner can send it back with tools/demo/relief-accounts.ts --refill`,
          level: 'warn',
          name: `RLUSD held by ${household}`,
        },
      ]
    : [];

const credentialCheck = ({ credentials }: ReliefStatus): Check => {
  const listed = (state: CredentialState) =>
    credentials
      .filter((credential) => credential.state === state)
      .map((credential) => `${credential.kind} ${subjectName(credential.subject)}`)
      .join(', ') || '-';

  return {
    detail: `accepted: ${listed('accepted')}; issued, not accepted: ${listed('pending')}; expired: ${listed('expired')}; not issued: ${listed('missing')}`,
    level: credentials.some((credential) => credential.state === 'expired') ? 'warn' : 'ok',
    name: 'eligibility credentials',
  };
};

const ticketCheck = ({ proxyTickets }: ReliefStatus): Check => {
  const name = 'proxy Tickets';

  if (proxyTickets === null) {
    return { detail: 'the proxy account is not on the ledger', level: 'warn', name };
  }

  return proxyTickets === 0
    ? {
        detail: 'none left; the offline claim scene needs one (reserve more with TicketCreate)',
        level: 'warn',
        name,
      }
    : { detail: `${proxyTickets} left`, level: 'ok', name };
};

/**
 * The 2-of-3 signers derive from RELIEF_DEMO_SEED. Replacing the seed while the list is set leaves the issuer with keys
 * nobody holds; `seedSigners` (from the seed in hand, when there is one) catches that it already happened.
 */
export const issuerCheck = (
  { issuer }: ReliefStatus,
  seedSigners: ReadonlyArray<string> | null = null,
): Check => {
  const name = 'municipality 2-of-3';

  if (issuer.signers === null) {
    return { detail: 'not applied; the issuer signs alone', level: 'ok', name };
  }

  if (seedSigners && !seedSigners.every((signer) => issuer.signers?.includes(signer))) {
    return {
      detail:
        'this RELIEF_DEMO_SEED does not derive the SignerList: only the seed that set it can sign or roll it back',
      level: 'fail',
      name,
    };
  }

  return {
    detail: `applied (master key ${issuer.masterOff ? 'off' : 'on'}); do not replace RELIEF_DEMO_SEED before --multisig --rollback --apply`,
    level: 'warn',
    name,
  };
};

/** One line per problem. `fail` blocks, `warn` is worth a look. */
export const reliefChecks = (
  status: ReliefStatus,
  seedSigners: ReadonlyArray<string> | null = null,
): Array<Check> => [
  ...escrowChecks(status),
  ...status.donors.map((donor) => donorCheck(donor, status.household)),
  ...heldChecks(status),
  credentialCheck(status),
  ticketCheck(status),
  issuerCheck(status, seedSigners),
];

export const formatCheck = ({ detail, level, name }: Check) =>
  `${level === 'ok' ? 'OK  ' : level === 'warn' ? 'WARN' : 'FAIL'} ${name}: ${detail}`;

export const blocking = (checks: ReadonlyArray<Check>) =>
  checks.filter((check) => check.level === 'fail').length;
