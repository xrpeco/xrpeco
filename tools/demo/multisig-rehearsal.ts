// Rehearses the issuer 2-of-3 (docs/testing.md) on a fresh testnet account, never the demo issuer: the same transactions
// relief-accounts.ts --multisig sends, then what the ledger must refuse and accept, then the rollback. Exits 1 on any
// unexpected result. Needs no seed; the public testnet faucet funds the account.
/* eslint-disable no-console -- a command-line tool whose output is the report */
import { autofill, createRpcClient, NETWORK_PRESETS, submitAndWait } from 'xrp-dev/client';
import type { TxJson } from 'xrp-dev/codec';
import { readAccount } from '../../src/xrpl/account.ts';
import { fundFromPublicFaucet } from '../../src/xrpl/faucet.ts';
import {
  type Keypair,
  keypairFromEntropy,
  signAuthorityChange,
  signForMultisig,
  signTransaction,
} from '../../src/xrpl/keys.ts';
import {
  combineSigners,
  multisignFee,
  readSignerList,
  signerListSetTx,
} from '../../src/xrpl/multisig.ts';

const client = createRpcClient({ url: NETWORK_PRESETS['xrpl:testnet'].rpc });
const key = () => keypairFromEntropy(crypto.getRandomValues(new Uint8Array(16)), 'secp256k1');
const issuer = key();
const [oracle, reviewer, server, outsider] = [key(), key(), key(), key()];
let failures = 0;

const report = (step: string, expected: string, got: string, hash = '') => {
  failures += got === expected ? 0 : 1;
  console.log(`${got === expected ? 'OK  ' : 'FAIL'} ${step}: ${got}${hash ? ` ${hash}` : ''}`);
};

/** Sends and reads the node's first answer: refusals (tef…) never reach a ledger. */
const refused = async (step: string, blob: string, expected: string) => {
  const { engine_result: got } = await client.request<{ engine_result: string }>('submit', {
    tx_blob: blob,
  });
  report(step, expected, got);
};

const accepted = async (step: string, blob: string) => {
  const result = await submitAndWait(client, blob);
  report(step, 'tesSUCCESS', result.transaction_result, result.hash);
};

const fill = (tx: TxJson) => autofill(client, tx);

const multisigned = async (tx: TxJson, signers: ReadonlyArray<Keypair>) => {
  const filled = await fill(tx);
  const unsigned = {
    ...filled,
    Fee: multisignFee(String(filled.Fee), signers.length),
    SigningPubKey: '',
  };

  return combineSigners(
    unsigned,
    signers.map((signer) => signForMultisig(signer, unsigned)),
  );
};

const flags = async () =>
  (
    await client.request<{ account_flags: { disableMasterKey: boolean } }>('account_info', {
      account: issuer.address,
      ledger_index: 'validated',
    })
  ).account_flags;

await fundFromPublicFaucet(issuer.address, '100', 'xrp.eco multisig rehearsal');

for (let attempt = 0; (await readAccount(client, issuer.address)).status !== 'active'; attempt++) {
  if (attempt === 30) {
    throw new Error('The rehearsal account was not funded within 60 seconds.');
  }

  await new Promise((resolve) => setTimeout(resolve, 2000));
}

console.log(`rehearsal account ${issuer.address}; signers never funded`);

const noop: TxJson = { Account: issuer.address, TransactionType: 'AccountSet' };
const masterSigned = async (tx: TxJson) => signAuthorityChange(issuer, await fill(tx)).tx_blob;

// Why the tool sends SignerListSet first: the last way to sign cannot be switched off.
await refused(
  'master key off before any SignerList',
  await masterSigned({ ...noop, SetFlag: 4 }),
  'tecNO_ALTERNATIVE_KEY',
);
await new Promise((resolve) => setTimeout(resolve, 5000));

await accepted(
  'SignerListSet 2 of 3',
  await masterSigned(
    signerListSetTx(issuer.address, 2, [oracle.address, reviewer.address, server.address]),
  ),
);
await accepted('AccountSet asfDisableMaster', await masterSigned({ ...noop, SetFlag: 4 }));

const list = await readSignerList(client, issuer.address);
report('master key now off', 'true', String((await flags()).disableMasterKey));
report('SignerList on the ledger', '2 of 3', `${list?.quorum} of ${list?.weights.size}`);

await refused(
  'the master key alone',
  signTransaction(issuer, await fill(noop)).tx_blob,
  'tefMASTER_DISABLED',
);
await refused('one signature', await multisigned(noop, [server]), 'tefBAD_QUORUM');
await refused(
  'a listed key with one off the list',
  await multisigned(noop, [server, outsider]),
  'tefBAD_SIGNATURE',
);
await accepted('server + reviewer', await multisigned(noop, [server, reviewer]));
await accepted('oracle + reviewer', await multisigned(noop, [oracle, reviewer]));

// The rollback, in the order relief-accounts.ts --multisig --rollback sends it.
await accepted(
  'rollback: master key on (2 signatures)',
  await multisigned({ ...noop, ClearFlag: 4 }, [server, reviewer]),
);
await accepted(
  'rollback: delete the SignerList (master key)',
  await masterSigned({
    Account: issuer.address,
    SignerQuorum: 0,
    TransactionType: 'SignerListSet',
  }),
);
report('master key back on', 'false', String((await flags()).disableMasterKey));
report(
  'SignerList gone',
  'none',
  (await readSignerList(client, issuer.address)) ? 'present' : 'none',
);

console.log(
  failures === 0 ? 'rehearsal: every result as expected' : `rehearsal: ${failures} unexpected`,
);
process.exit(failures === 0 ? 0 : 1);
