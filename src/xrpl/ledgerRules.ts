import * as v from 'valibot';
import type { RpcClient } from 'xrp-dev/client';
import {
  BASE_RESERVE_DROPS,
  type feeSettings,
  isEntryMissing,
  OWNER_RESERVE_DROPS,
  readFeeSettings,
  reservesOf,
} from './account.ts';
import { OFFLINE_FEE, saveBaseFee } from './offline.ts';
import { dropsString } from './schemas.ts';

/**
 * The rules the validators themselves write, through pseudo-transactions no account can send: SetFee (the reserves in
 * FeeSettings), EnableAmendment (which features exist) and UNLModify (validators the network has set aside, the
 * NegativeUNL). xrpeco cannot submit these, only read what they left, and the amounts it shows and the transactions
 * it builds assume them.
 */

// Singleton ledger entry: its ID is fixed by the protocol.
const NEGATIVE_UNL = '2E8A59AA9D3B5B186B0B9E0F62E6C02587CA74A4D778938E957B6357D364B244';

/** Amendments a transaction xrpeco builds depends on; without one, that transaction is refused as malformed. */
const REQUIRED_AMENDMENTS = [
  'BatchV1_1', // gifts to several boxes in one transaction (src/xrpl/batch.ts)
  'Credentials', // eligibility, residence, shops, cranes (src/xrpl/voucher.ts)
  'DynamicNFT', // the Hanko stamp book that updates as the donor gives (src/xrpl/hankoNft.ts)
  'MPTokensV1', // vouchers
  'PermissionDelegationV1_1', // delegated sending (src/xrpl/delegate.ts)
  'TokenEscrow', // RLUSD held in relief escrows
] as const;

const negativeUnl = v.object({
  DisabledValidators: v.optional(v.array(v.unknown()), []),
  ValidatorToDisable: v.optional(v.string()),
});

const features = v.object({
  features: v.record(v.string(), v.object({ enabled: v.boolean(), name: v.optional(v.string()) })),
});

export type LedgerRules = {
  /** Drops the reference transaction costs; every fee scales from it. */
  baseFee: bigint;
  disabledValidators: number;
  missingAmendments: ReadonlyArray<string>;
  reserveBase: bigint;
  reserveIncrement: bigint;
  /** A validator is voted to be set aside in the next flag ledger. */
  validatorLeaving: boolean;
};

const entry = (client: RpcClient, index: string) =>
  client
    .request<{ node: unknown }>('ledger_entry', { index, ledger_index: 'validated' })
    .then(({ node }) => node);

const baseFeeOf = (fees: v.InferOutput<typeof feeSettings>) =>
  BigInt(fees.BaseFeeDrops ?? (fees.BaseFee ? `0x${fees.BaseFee}` : 0));

/** The base fee alone, for a client deciding which offline fee to sign with. */
export const readBaseFee = async (client: RpcClient): Promise<bigint> =>
  baseFeeOf(await readFeeSettings(client));

const openLedgerFee = v.object({ drops: v.object({ open_ledger_fee: dropsString }) });

/**
 * Caches the fee an offline QR has to beat: the larger of the base fee and the open-ledger fee. Congestion raises the
 * open-ledger fee (xrpl.org transaction cost, fee escalation) while the base fee only moves by a validator vote. A
 * failed `fee` read falls back to the base fee; a failed FeeSettings read keeps the last cached value, because this is
 * one step of the online refresh on /pay and /receive and must not fail the reads beside it.
 */
export const refreshBaseFee = (client: RpcClient): Promise<void> =>
  Promise.all([
    readBaseFee(client),
    client.request('fee').then(
      (reply) => BigInt(v.parse(openLedgerFee, reply).drops.open_ledger_fee),
      () => 0n,
    ),
  ]).then(
    ([base, open]) => saveBaseFee(open > base ? open : base),
    () => {},
  );

export const readLedgerRules = async (client: RpcClient): Promise<LedgerRules> => {
  const [fees, nunl, listed] = await Promise.all([
    readFeeSettings(client),
    entry(client, NEGATIVE_UNL).then(
      (node) => v.parse(negativeUnl, node),
      (error: unknown) => {
        // No NegativeUNL entry: no validator is set aside.
        if (error instanceof Error && isEntryMissing(error)) {
          return null;
        }

        throw error;
      },
    ),
    client.request('feature', {}).then((result) => v.parse(features, result).features),
  ]);

  const enabled = new Set(
    Object.values(listed).flatMap((feature) =>
      feature.enabled && feature.name ? [feature.name] : [],
    ),
  );

  const reserves = reservesOf(fees);

  return {
    baseFee: baseFeeOf(fees),
    disabledValidators: nunl?.DisabledValidators.length ?? 0,
    missingAmendments: REQUIRED_AMENDMENTS.filter((name) => !enabled.has(name)),
    reserveBase: reserves.base,
    reserveIncrement: reserves.increment,
    validatorLeaving: nunl?.ValidatorToDisable !== undefined,
  };
};

/**
 * A signed offline QR carries a fixed Fee (OFFLINE_FEE) that cannot be raised after signing. Once the base fee reaches
 * half of it, one more vote or a busy queue leaves those payments unable to get in.
 */
export const OFFLINE_FEE_WARN_DROPS = BigInt(OFFLINE_FEE) / 2n;

export const offlineFeeNear = (baseFee: bigint) => baseFee >= OFFLINE_FEE_WARN_DROPS;

/**
 * What a monitor should hear about. Spendable balances read the live reserves, but UI copy quotes the constants in
 * src/xrpl/account.ts, so a SetFee vote that changes the reserves makes those "XRP set aside" sentences wrong until
 * they are updated; a missing amendment breaks the transactions that need it; validators set aside mean the network
 * is running short of its usual quorum margin.
 */
export const rulesWarnings = (rules: LedgerRules) => [
  ...(rules.reserveBase !== BASE_RESERVE_DROPS || rules.reserveIncrement !== OWNER_RESERVE_DROPS
    ? ['reserve_changed']
    : []),
  ...rules.missingAmendments.map((name) => `amendment_missing:${name}`),
  ...(rules.disabledValidators > 0 || rules.validatorLeaving ? ['validators_set_aside'] : []),
  ...(offlineFeeNear(rules.baseFee) ? ['offline_fee_near'] : []),
];
