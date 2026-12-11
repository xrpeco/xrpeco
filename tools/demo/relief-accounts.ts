import { autofill, createRpcClient, NETWORK_PRESETS, submitAndWait } from 'xrp-dev/client';
// Manages the testnet accounts RELIEF_DEMO_SEED derives (src/demo/keys.ts); without the seed it prints a new one.
//   --fund               faucets missing accounts, opens their RLUSD trust lines, and tops the donors up to
//                        DONOR_RLUSD from RLUSD_FAUCET_SEED when it is set
//   --refill             the households send the RLUSD they claimed back to its donors
//   --reset-credentials  the issuer deletes the ECO_RISAI and ECO_DAIRI it issued; refuses while escrows are open
//   --status             read-only checks (no seed needed; with one, also that it still derives the 2-of-3 signers)
//   --tickets N          the proxy reserves N Tickets, 0.2 XRP each
//   --multisig [--rollback] [--apply]  issuer under the 2-of-3 SignerList, or back; sends only with --apply
//   --dry-run            with --refill, --reset-credentials or --tickets: prints the plan and sends nothing
// Procedures: docs/demo/owner-steps.md and docs/demo/data.md.
/* eslint-disable no-console -- a command-line tool whose output is the report */
import type { TxJson } from 'xrp-dev/codec';
import { bytesToHex } from 'xrp-dev/crypto';
import { Wallet } from 'xrp-dev/wallet';
import { assertTestnet } from '../../db/demo/wallets.ts';
import {
  COSIGN_QUORUM,
  COSIGNERS,
  cosignerAddresses,
  issuerCosigners,
  JUMIN_ROLE,
  RELIEF_ROLES,
  reliefKeypair,
  reliefSeed,
  reliefWallet,
} from '../../src/demo/keys.ts';
import { openDemoAccounts } from '../../src/demo/ops.ts';
import { lastCycle, planRefill, rlusdHeld } from '../../src/demo/refill.ts';
import {
  blocking,
  formatCheck,
  readReliefStatus,
  readTicketCount,
  reliefChecks,
} from '../../src/demo/reliefReadiness.ts';
import { demoCredentials, resetCredentialTx } from '../../src/demo/reset.ts';
import {
  AFTERSHOCK_SCENARIO,
  DONOR_LAYERS,
  MOCK_HOUSEHOLDS,
  RELIEF_ISSUER,
  RELIEF_PROXY,
  RELIEF_SCENARIO,
} from '../../src/demo/scenario.ts';
import { planTickets } from '../../src/demo/tickets.ts';
import { openEscrowCount } from '../../src/relief/engine.ts';
import { readExpiredProxies, readReliefEscrows, submitAs } from '../../src/relief/ledger.ts';
import { readAccount, spendable } from '../../src/xrpl/account.ts';
import { CREDENTIALS, readCredential } from '../../src/xrpl/credential.ts';
import {
  RLUSD_CURRENCY,
  RLUSD_TESTNET_ISSUER,
  rlusdAmount,
  trustSetRlusdTx,
} from '../../src/xrpl/escrow.ts';
import { destroyKeypair, signAuthorityChange, signForMultisig } from '../../src/xrpl/keys.ts';
import { memo, withMeaning } from '../../src/xrpl/meaning.ts';
import {
  combineSigners,
  multisignFee,
  readSignerList,
  signerListSetTx,
} from '../../src/xrpl/multisig.ts';
import { formatXrp } from '../../src/xrpl/network.ts';
import { historyClient } from '../../src/xrpl/serverClient.ts';

const preset = NETWORK_PRESETS['xrpl:testnet'];
const master = process.env.RELIEF_DEMO_SEED;
const DONOR_RLUSD = 30;

// Testnet only: the seed derives all three signer keys, so this tool signs as two of them (server and reviewer). In
// production each signs on its own device and /api/relief-cosign takes the second signature.
const cosignLocally = (secret: string, filled: TxJson) => {
  const tx = { ...filled, Fee: multisignFee(String(filled.Fee), COSIGN_QUORUM), SigningPubKey: '' };

  const signers = [COSIGNERS.server, COSIGNERS.reviewer].map((role) => {
    const keypair = reliefKeypair(secret, role);

    try {
      return signForMultisig(keypair, tx);
    } finally {
      destroyKeypair(keypair);
    }
  });

  return combineSigners(tx, signers);
};

const setMultisig = async () => {
  assertTestnet();

  const apply = process.argv.includes('--apply');
  const rollback = process.argv.includes('--rollback');

  if (!master) {
    throw new Error('Set RELIEF_DEMO_SEED: the three signer keys are derived from it.');
  }

  // Before reading the ledger: a seed that is not the issuer's would print a plan for signers nobody uses.
  const signers = issuerCosigners(master);
  const node = historyClient('xrpl:testnet');

  const [info, list] = await Promise.all([
    node.request<{
      account_data: { RegularKey?: string };
      account_flags: { disableMasterKey: boolean };
    }>('account_info', { account: RELIEF_ISSUER, ledger_index: 'validated' }),
    readSignerList(node, RELIEF_ISSUER),
  ]);

  const masterOff = info.account_flags.disableMasterKey;

  const sameList =
    list !== null &&
    list.quorum === COSIGN_QUORUM &&
    list.weights.size === signers.length &&
    signers.every((signer) => list.weights.get(signer) === 1);

  console.log(
    `${apply ? '' : 'DRY RUN. '}mock municipality ${RELIEF_ISSUER}: master key ${masterOff ? 'off' : 'on'}, SignerList ${list ? `${list.quorum} of ${list.weights.size}` : 'none'}`,
  );

  for (const [index, role] of Object.values(COSIGNERS).entries()) {
    console.log(`  signer ${role.padEnd(16)} ${signers[index]}`);
  }

  if (!rollback && info.account_data.RegularKey) {
    throw new Error(
      `The issuer has a RegularKey (${info.account_data.RegularKey}), which could still sign alone: remove it first.`,
    );
  }

  if (!rollback && masterOff && !sameList) {
    throw new Error('The master key is already off, so only the signers can change the list.');
  }

  const steps: Array<{ by: 'cosign' | 'master'; label: string; tx: TxJson }> = rollback
    ? [
        ...(masterOff
          ? [
              {
                by: 'cosign' as const,
                label: 'AccountSet: master key on again (2 of 3 sign)',
                tx: { Account: RELIEF_ISSUER, ClearFlag: 4, TransactionType: 'AccountSet' },
              },
            ]
          : []),
        ...(list
          ? [
              {
                by: 'master' as const,
                label: 'SignerListSet: delete the list (master key)',
                tx: { Account: RELIEF_ISSUER, SignerQuorum: 0, TransactionType: 'SignerListSet' },
              },
            ]
          : []),
      ]
    : [
        ...(sameList
          ? []
          : [
              {
                by: 'master' as const,
                label: `SignerListSet: ${COSIGN_QUORUM} of ${signers.length} (one owner reserve, 0.2 XRP on testnet)`,
                tx: signerListSetTx(RELIEF_ISSUER, COSIGN_QUORUM, signers),
              },
            ]),
        // Only after the list is validated: the ledger refuses to switch off the last way to sign (tecNO_ALTERNATIVE_KEY).
        ...(masterOff
          ? []
          : [
              {
                by: 'master' as const,
                label: 'AccountSet asfDisableMaster: the master key stops signing',
                tx: { Account: RELIEF_ISSUER, SetFlag: 4, TransactionType: 'AccountSet' },
              },
            ]),
      ];

  for (const step of steps) {
    console.log(`  ${step.label}`);
    console.log(`    ${JSON.stringify(step.tx)}`);
  }

  if (!apply || steps.length === 0) {
    console.log(
      steps.length === 0 ? 'Nothing to change.' : 'Dry run: nothing was sent. Add --apply to send.',
    );
    process.exit(0);
  }

  for (const step of steps) {
    const filled = await autofill(node, withMeaning(step.tx));
    let blob: string;

    if (step.by === 'master') {
      const keypair = reliefKeypair(master, 'issuer');

      try {
        blob = signAuthorityChange(keypair, filled).tx_blob;
      } finally {
        destroyKeypair(keypair);
      }
    } else {
      blob = cosignLocally(master, filled);
    }

    const result = await submitAndWait(node, blob);

    if (result.transaction_result !== 'tesSUCCESS') {
      throw new Error(`${step.label}: ${result.transaction_result}`);
    }

    console.log(`sent ${preset.explorer}/transactions/${result.hash}`);
  }

  process.exit(0);
};

const refill = async () => {
  // Refuses when XRPL_NETWORK (env or .env) is not testnet; the node used below is the testnet one regardless.
  assertTestnet();

  const dryRun = process.argv.includes('--dry-run');
  const node = historyClient('xrpl:testnet');

  const balanceOf = async (address: string) => {
    const { lines } = await node.request<{ lines: Array<{ balance: string; currency: string }> }>(
      'account_lines',
      { account: address, ledger_index: 'validated', peer: RLUSD_TESTNET_ISSUER },
    );

    return Number(lines.find((line) => line.currency === RLUSD_CURRENCY)?.balance ?? '0');
  };

  const escrows = await readReliefEscrows(node);
  const claimed = escrows.filter((escrow) => escrow.status === 'claimed');

  const households = Object.fromEntries(
    await Promise.all(
      MOCK_HOUSEHOLDS.map(async (household): Promise<[string, number]> => [
        household.id,
        await balanceOf(household.wallet),
      ]),
    ),
  );

  const payments = planRefill(claimed, households);
  const need = lastCycle(escrows, 'hh-sato');

  console.log(
    `${dryRun ? 'DRY RUN. ' : ''}RLUSD in each donor account and what one hh-sato cycle needs:`,
  );

  for (const donor of DONOR_LAYERS) {
    const now = await balanceOf(donor.wallet);

    const incoming = payments
      .filter((p) => p.donorId === donor.id)
      .reduce((sum, p) => sum + p.amountRlusd, 0);

    const required = need[donor.id] ?? 0;
    const after = Math.round((now + incoming) * 100) / 100;

    console.log(
      `  ${donor.id.padEnd(9)} now ${String(now).padStart(7)}  +${String(incoming).padStart(6)}  = ${String(after).padStart(7)}  need ${required}${after < required ? '  (still short)' : ''}`,
    );
  }

  console.log(payments.length === 0 ? 'Nothing to send back.' : 'Payments:');

  const sent: Array<[string, string]> = [];

  for (const payment of payments) {
    const household = MOCK_HOUSEHOLDS.find((item) => item.id === payment.householdId);
    const donor = DONOR_LAYERS.find((item) => item.id === payment.donorId);

    if (!household || !donor) {
      throw new Error(`Unknown account in ${JSON.stringify(payment)}.`);
    }

    const tx = {
      Account: household.wallet,
      Amount: rlusdAmount(payment.amountRlusd, RLUSD_TESTNET_ISSUER),
      Destination: donor.wallet,
      TransactionType: 'Payment',
    };

    console.log(`  ${payment.householdId} -> ${payment.donorId}  ${payment.amountRlusd} RLUSD`);
    console.log(`    ${JSON.stringify(tx)}`);

    if (dryRun) {
      continue;
    }

    if (!master) {
      throw new Error('Set RELIEF_DEMO_SEED to sign the payments.');
    }

    const wallet = Wallet.fromSeed(reliefSeed(master, household.id));

    try {
      if (wallet.address !== household.wallet) {
        throw new Error(
          `${household.id}: the seed derives ${wallet.address}, not ${household.wallet}.`,
        );
      }

      const filled = await autofill(node, withMeaning(tx));
      const result = await submitAndWait(node, wallet.sign(filled).tx_blob);

      if (result.transaction_result !== 'tesSUCCESS') {
        throw new Error(`${household.id} -> ${donor.id}: ${result.transaction_result}`);
      }

      sent.push([`${household.id} -> ${donor.id}`, result.hash]);
    } finally {
      wallet.destroy();
    }
  }

  for (const [route, hash] of sent) {
    console.log(`sent ${route} ${preset.explorer}/transactions/${hash}`);
  }

  console.log(dryRun ? 'Dry run: nothing was sent.' : `Sent ${sent.length} payment(s).`);
  process.exit(0);
};

const resetCredentials = async () => {
  assertTestnet();

  const dryRun = process.argv.includes('--dry-run');
  const node = historyClient('xrpl:testnet');
  const open = openEscrowCount(await readReliefEscrows(node));

  if (open > 0) {
    throw new Error(`${open} relief escrow(s) are still open: claim or return them first.`);
  }

  // The demo's own credentials, and every other proxy's ECO_DAIRI that has ended (anyone may delete those, and each
  // still holds a reserve on the issuer; /api/relief-ledger gives helpers' credentials a day).
  const expired = (await readExpiredProxies(node)).filter((subject) => subject !== RELIEF_PROXY);

  const wanted = [
    ...demoCredentials(MOCK_HOUSEHOLDS, RELIEF_PROXY, [
      RELIEF_SCENARIO.eventCode,
      AFTERSHOCK_SCENARIO.eventCode,
    ]),
    ...expired.map((subject) => ({ kind: 'DAIRI' as const, subject, type: CREDENTIALS.DAIRI })),
  ];

  const planned = (
    await Promise.all(
      wanted.map(async (credential) => {
        const issued = await readCredential(node, { ...credential, issuer: RELIEF_ISSUER });

        return issued ? [{ credential, tx: resetCredentialTx(RELIEF_ISSUER, credential) }] : [];
      }),
    )
  ).flat();

  console.log(`${dryRun ? 'DRY RUN. ' : ''}${planned.length} credential(s) to delete:`);

  for (const { credential, tx } of planned) {
    console.log(`  ${credential.kind} ${credential.subject}`);
    console.log(`    ${JSON.stringify(tx)}`);
  }

  if (dryRun || planned.length === 0) {
    console.log(dryRun ? 'Dry run: nothing was sent.' : 'Nothing to delete.');
    process.exit(0);
  }

  if (!master) {
    throw new Error('Set RELIEF_DEMO_SEED to sign the deletions.');
  }

  const wallet = reliefWallet(master, 'issuer');
  // Once the issuer is under its SignerList, the deletions are co-signed too (cosignLocally).
  const cosigned = (await readSignerList(node, RELIEF_ISSUER)) !== null;

  try {
    for (const { credential, tx } of planned) {
      const filled = await autofill(node, withMeaning(tx));

      const result = await submitAndWait(
        node,
        cosigned ? cosignLocally(master, filled) : wallet.sign(filled).tx_blob,
      );

      if (result.transaction_result !== 'tesSUCCESS') {
        throw new Error(`${credential.kind} ${credential.subject}: ${result.transaction_result}`);
      }

      console.log(`deleted ${credential.kind} ${preset.explorer}/transactions/${result.hash}`);
    }
  } finally {
    wallet.destroy();
  }

  console.log(`Deleted ${planned.length} credential(s).`);
  process.exit(0);
};

const reserveTickets = async () => {
  // Refuses when XRPL_NETWORK (env or .env) is not testnet; the node used below is the testnet one regardless.
  assertTestnet();

  const dryRun = process.argv.includes('--dry-run');
  const node = historyClient('xrpl:testnet');
  const count = Number(process.argv[process.argv.indexOf('--tickets') + 1]);

  const [have, state] = await Promise.all([
    readTicketCount(node, RELIEF_PROXY),
    readAccount(node, RELIEF_PROXY),
  ]);

  if (have === null) {
    throw new Error(`The proxy ${RELIEF_PROXY} is not on the ledger yet: run --fund first.`);
  }

  const plan = planTickets({ account: RELIEF_PROXY, count, have, state });

  console.log(`${dryRun ? 'DRY RUN. ' : ''}proxy ${RELIEF_PROXY}: ${have} Ticket(s) now`);
  console.log(
    `  reserving ${count} more holds ${formatXrp(plan.reserveDrops)} XRP (0.2 XRP each, back as each Ticket is used)`,
  );
  console.log(`  ${JSON.stringify(plan.tx)}`);

  if (!plan.affordable) {
    const message = `The proxy's spendable balance is ${formatXrp(spendable(state))} XRP: not enough for the reserve.`;

    if (dryRun) {
      console.log(`  WARNING: ${message}`);
    } else {
      throw new Error(message);
    }
  }

  if (dryRun) {
    console.log('Dry run: nothing was sent.');
    process.exit(0);
  }

  if (!master) {
    throw new Error('Set RELIEF_DEMO_SEED to sign the TicketCreate.');
  }

  const wallet = reliefWallet(master, 'proxy');

  try {
    const result = await submitAndWait(
      node,
      wallet.sign(await autofill(node, withMeaning(plan.tx))).tx_blob,
    );

    if (result.transaction_result !== 'tesSUCCESS') {
      throw new Error(`TicketCreate: ${result.transaction_result}`);
    }

    console.log(`TicketCreate ${preset.explorer}/transactions/${result.hash}`);
  } finally {
    wallet.destroy();
  }

  console.log(
    `The proxy now has ${await readTicketCount(node, RELIEF_PROXY)} Ticket(s); --status shows the same count.`,
  );
  process.exit(0);
};

const printStatus = async () => {
  // With the seed in hand, also check that it still derives the issuer's SignerList (a seed swapped after --multisig).
  const checks = reliefChecks(
    await readReliefStatus(historyClient('xrpl:testnet')),
    master ? cosignerAddresses(master) : null,
  );

  for (const check of checks) {
    console.log(formatCheck(check));
  }

  const failed = blocking(checks);

  console.log(failed === 0 ? 'status: ready to record' : `status: ${failed} blocking`);
  process.exit(failed === 0 ? 0 : 1);
};

const printNewSeed = () => {
  const seed = bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
  console.log(`RELIEF_DEMO_SEED=${seed}`);

  for (const role of [...RELIEF_ROLES.map(([name]) => name), JUMIN_ROLE]) {
    const wallet = Wallet.fromSeed(reliefSeed(seed, role));
    console.log(`# ${role.padEnd(13)} ${wallet.address}`);
    wallet.destroy();
  }
};

const fund = async (seed: string) => {
  const client = createRpcClient({ url: preset.rpc });

  const { opened } = await openDemoAccounts(client, seed, { dryRun: false });

  for (const { address, role } of opened) {
    console.log(`funded       ${role.padEnd(13)} ${address}`);
  }

  // A newly opened account got its trust line above; opening one that is already open changes nothing.
  for (const role of [
    ...DONOR_LAYERS.map((donor) => donor.id),
    ...MOCK_HOUSEHOLDS.map((household) => household.id),
  ]) {
    if (opened.some((account) => account.role === role)) {
      continue;
    }

    const wallet = reliefWallet(seed, role);

    try {
      const filled = await autofill(
        client,
        withMeaning(trustSetRlusdTx({ account: wallet.address, issuer: RLUSD_TESTNET_ISSUER })),
      );

      const result = await submitAndWait(client, wallet.sign(filled).tx_blob);
      console.log(`TrustSet     ${role.padEnd(13)} ${result.transaction_result}`);
    } finally {
      wallet.destroy();
    }
  }

  // A new seed's donors hold no RLUSD. With RLUSD_FAUCET_SEED (an account holding testnet RLUSD) each is topped up to
  // DONOR_RLUSD; without it, claim RLUSD per donor at tryrlusd.com as before.
  const faucetSeed = process.env.RLUSD_FAUCET_SEED;
  const held = async () =>
    Promise.all(
      DONOR_LAYERS.map(
        async (donor) => [donor, (await rlusdHeld(client, donor.wallet)) ?? 0] as const,
      ),
    );

  const topUps = (await held())
    .map(([donor, now]) => ({ donor, value: Math.round((DONOR_RLUSD - now) * 100) / 100 }))
    .filter(({ value }) => value > 0);

  if (faucetSeed && topUps.length > 0) {
    const faucet = Wallet.fromSeed(faucetSeed);

    try {
      const hashes = await submitAs(
        client,
        faucet,
        topUps.map(({ donor, value }) => ({
          Account: faucet.address,
          Amount: rlusdAmount(value, RLUSD_TESTNET_ISSUER),
          Destination: donor.wallet,
          Memos: [memo('control', { action: 'fund', reason: 'demo funding' })],
          TransactionType: 'Payment',
        })),
      );

      for (const hash of hashes) {
        console.log(`RLUSD sent   ${preset.explorer}/transactions/${hash}`);
      }
    } finally {
      faucet.destroy();
    }
  } else if (topUps.length > 0) {
    console.log(
      `Set RLUSD_FAUCET_SEED to top the donors up to ${DONOR_RLUSD} RLUSD, or claim it at tryrlusd.com.`,
    );
  }

  for (const [donor, balance] of await held()) {
    console.log(
      `RLUSD        ${donor.id.padEnd(13)} ${String(balance).padStart(8)}  ${donor.wallet}`,
    );
  }
};

// Each of these ends the process itself.
if (process.argv.includes('--multisig')) {
  await setMultisig();
}

if (process.argv.includes('--refill')) {
  await refill();
}

if (process.argv.includes('--reset-credentials')) {
  await resetCredentials();
}

if (process.argv.includes('--tickets')) {
  await reserveTickets();
}

if (process.argv.includes('--status')) {
  await printStatus();
}

if (!master) {
  printNewSeed();
  process.exit(0);
}

if (!process.argv.includes('--fund')) {
  console.log('Pass --fund to fund the accounts and open their RLUSD trust lines.');
  process.exit(1);
}

await fund(master);
