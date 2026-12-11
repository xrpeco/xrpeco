// Funds the sample people from the public testnet faucet, then sends the gifts, escrow pledges and one payout in
// db/demo/data.ts. Run `vp run demo:seed` first (it writes .void/seed-wallets.json).
/* eslint-disable no-console -- a command-line tool whose output is the report */
import { autofill, createRpcClient, NETWORK_PRESETS, submitAndWait } from 'xrp-dev/client';
import type { TxJson } from 'xrp-dev/codec';
import { donations, escrows, payout, people, sonaeIds, walletNames } from '../../db/demo/data.ts';
import { assertTestnet, loadSeedKeys } from '../../db/demo/wallets.ts';
import { readAccount } from '../../src/xrpl/account.ts';
import { conditionOf } from '../../src/xrpl/condition.ts';
import { escrowCreateTx } from '../../src/xrpl/escrow.ts';
import { messageMemo } from '../../src/xrpl/ledger.ts';

assertTestnet();

const preset = NETWORK_PRESETS['xrpl:testnet'];
const client = createRpcClient({ url: preset.rpc });
const keys = loadSeedKeys(walletNames, sonaeIds);

const isActive = async (name: string) =>
  (await readAccount(client, keys.address(name))).status === 'active';

const waitActive = async (name: string) => {
  for (let attempt = 0; attempt < 30; attempt++) {
    if (await isActive(name)) {
      return;
    }

    await new Promise((resolve) => setTimeout(resolve, 2000));
  }

  throw new Error(`${name} was not funded within 60 seconds.`);
};

const send = async (name: string, tx: TxJson) => {
  const wallet = keys.wallet(name);

  try {
    const filled = await autofill(client, { ...tx, Account: wallet.address });
    const result = await submitAndWait(client, wallet.sign(filled).tx_blob);

    if (result.transaction_result !== 'tesSUCCESS') {
      throw new Error(`${String(tx.TransactionType)} from ${name}: ${result.transaction_result}`);
    }

    console.log(
      `${String(tx.TransactionType).padEnd(12)} ${name} ${preset.explorer}/transactions/${result.hash}`,
    );
  } finally {
    wallet.destroy();
  }
};

const pay = ({ drops, from, memo, to }: (typeof donations)[number]) =>
  send(from, {
    Amount: String(drops),
    Destination: keys.address(to),
    Memos: [messageMemo(memo)],
    TransactionType: 'Payment',
  });

// The payout is the last transaction and creates the shop's account: if it exists, a previous run finished.
if (await isActive(payout.to)) {
  console.log(
    'The sample transactions are already on testnet. Delete .void/seed-wallets.json for a new set.',
  );
  process.exit(0);
}

for (const name of people) {
  if (await isActive(name)) {
    continue;
  }

  const response = await fetch(preset.faucet!, {
    body: JSON.stringify({ destination: keys.address(name), userAgent: 'xrp.eco seed' }),
    headers: { 'content-type': 'application/json' },
    method: 'POST',
  });

  if (!response.ok) {
    throw new Error(`Faucet refused ${name} (${response.status}): ${await response.text()}`);
  }

  await waitActive(name);
  console.log(`funded       ${name} ${keys.address(name)}`);
}

for (const gift of donations) {
  await pay(gift);
}

for (const { drops, from, to } of escrows) {
  await send(
    from,
    escrowCreateTx({
      account: keys.address(from),
      condition: conditionOf(keys.preimage(to)).condition,
      destination: keys.address(to),
      drops,
      now: new Date(),
    }),
  );
}

await pay(payout);

console.log('Done. The ledger index cron (crons/ledger.ts, every 2 minutes) picks these up.');
