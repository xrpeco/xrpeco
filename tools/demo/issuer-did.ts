// `vpx tools/demo/issuer-did.ts [--origin https://xrp.eco] [--apply]`: points each credential issuer's DID at
// its document (routes/did/[address].ts) with a DIDSet that writes URI and Data, the document's VC key, so the ledger
// anchors the key (docs/tx/credentials.md). Without --apply it simulates each DIDSet and sends nothing. Testnet only;
// never prints a secret.
//   verifier  one key, XRPL_VERIFIER_SEED
//   relief    the mock municipality, 2-of-3 with its master key off: first shows that one signature is refused, then
//             sends with two (server and reviewer), all derived from RELIEF_DEMO_SEED
//   register  the mock resident register, one key from RELIEF_DEMO_SEED
// People (households, the proxy, donors) never get a DID object: this tool only knows the issuers.
/* eslint-disable no-console -- a command-line tool whose output is the report */
import * as v from 'valibot';
import { autofill, createRpcClient, NETWORK_PRESETS, submitAndWait } from 'xrp-dev/client';
import type { TxJson } from 'xrp-dev/codec';
import { Wallet } from 'xrp-dev/wallet';
import { assertTestnet } from '../../db/demo/wallets.ts';
import {
  COSIGNERS,
  JUMIN_ROLE,
  registerAddress,
  reliefKeypair,
  reliefWallet,
} from '../../src/demo/keys.ts';
import { RELIEF_ISSUER } from '../../src/demo/scenario.ts';
import { readAccount } from '../../src/xrpl/account.ts';
import { didSetTx, issuerDidUri, readDid } from '../../src/xrpl/did.ts';
import { issuerDidDocumentOf } from '../../src/xrpl/issuerDid.ts';
import { destroyKeypair, signForMultisig } from '../../src/xrpl/keys.ts';
import { withMeaning } from '../../src/xrpl/meaning.ts';
import { combineSigners, multisignFee, readSignerList } from '../../src/xrpl/multisig.ts';
import { simulateTransaction } from '../../src/xrpl/simulate.ts';
import { verifierAddress } from '../../src/xrpl/verifier.ts';

assertTestnet();

const client = createRpcClient({ url: NETWORK_PRESETS['xrpl:testnet'].rpc });
const apply = process.argv.includes('--apply');
const originFlag = process.argv.indexOf('--origin');
const origin = new URL(originFlag === -1 ? 'https://xrp.eco' : (process.argv[originFlag + 1] ?? ''))
  .origin;
const master = process.env.RELIEF_DEMO_SEED;
const verifierSeed = process.env.XRPL_VERIFIER_SEED;

const multisigned = (filled: TxJson, roles: ReadonlyArray<string>) => {
  if (!master) {
    throw new Error('Set RELIEF_DEMO_SEED: the signer keys are derived from it.');
  }

  const tx = { ...filled, Fee: multisignFee(String(filled.Fee), roles.length), SigningPubKey: '' };

  return combineSigners(
    tx,
    roles.map((role) => {
      const keypair = reliefKeypair(master, role);

      try {
        return signForMultisig(keypair, tx);
      } finally {
        destroyKeypair(keypair);
      }
    }),
  );
};

const singleSigned = (filled: TxJson, wallet: Wallet) => {
  try {
    return wallet.sign(filled).tx_blob;
  } finally {
    wallet.destroy();
  }
};

type Issuer = { address: string; name: string; send: ((filled: TxJson) => Promise<string>) | null };

const served = v.object({ verifier: v.nullable(v.string()) });

const issuers: Array<Issuer> = [
  {
    // Without the seed, the address the site serves: enough to simulate.
    address:
      verifierAddress({ XRPL_VERIFIER_SEED: verifierSeed }) ??
      v.parse(served, await (await fetch(`${origin}/api/issuers`)).json()).verifier ??
      '(no verifier)',
    name: 'verifier',
    send: verifierSeed
      ? async (filled) => singleSigned(filled, Wallet.fromSeed(verifierSeed))
      : null,
  },
  {
    address: RELIEF_ISSUER,
    name: 'relief',
    send: master
      ? async (filled) => {
          const list = await readSignerList(client, RELIEF_ISSUER);
          console.log(`  SignerList ${list ? `${list.quorum} of ${list.weights.size}` : 'none'}`);
          const { engine_result: one } = await client.request<{ engine_result: string }>('submit', {
            tx_blob: multisigned(filled, [COSIGNERS.server]),
          });
          console.log(`  one signature: ${one} (expected tefBAD_QUORUM)`);

          return multisigned(filled, [COSIGNERS.server, COSIGNERS.reviewer]);
        }
      : null,
  },
  {
    address: registerAddress(master) ?? '(RELIEF_DEMO_SEED unset)',
    name: 'register',
    send: master ? async (filled) => singleSigned(filled, reliefWallet(master, JUMIN_ROLE)) : null,
  },
];

let failures = 0;

for (const { address, name, send } of issuers) {
  if (!address.startsWith('r')) {
    console.log(`${name}: skipped, ${address}`);
    continue;
  }

  const uri = issuerDidUri(origin, address);
  // The VC key the document names, worked out here from the issuer's seed, never fetched from the site it guards.
  const data = issuerDidDocumentOf(
    { RELIEF_DEMO_SEED: master, XRPL_NETWORK: 'xrpl:testnet', XRPL_VERIFIER_SEED: verifierSeed },
    { register: registerAddress(master), relief: RELIEF_ISSUER, verifier: address },
    address,
    origin,
  )?.verificationMethod[0]?.publicKeyMultibase;

  // react-doctor-disable-next-line react-doctor/async-await-in-loop
  if ((await readAccount(client, address)).status !== 'active') {
    console.log(`${name} ${address}: no account on testnet, skipped`);
    continue;
  }

  // react-doctor-disable-next-line react-doctor/async-await-in-loop
  const current = await readDid(client, address);

  if (current?.uri === uri && (data === undefined || current.data === data)) {
    console.log(`${name} ${address}: DID URI already ${uri}, Data already its VC key`);
    continue;
  }

  // react-doctor-disable-next-line react-doctor/async-await-in-loop
  const filled = await autofill(client, withMeaning(didSetTx(address, { data, uri })));

  if (!apply || !send) {
    // react-doctor-disable-next-line react-doctor/async-await-in-loop
    const { engineResult } = await simulateTransaction(client, {
      ...filled,
      Account: address,
      Fee: String(filled.Fee),
      TransactionType: 'DIDSet',
    });
    console.log(
      `${apply ? 'NO KEY, ' : ''}DRY RUN ${name} ${address}: DIDSet URI ${uri} Data ${data ?? '(unknown without the seed)'} simulates ${engineResult}`,
    );
    failures += apply ? 1 : 0;
    continue;
  }

  console.log(`${name} ${address}: DIDSet URI ${uri} Data ${data ?? '(unchanged)'}`);
  // react-doctor-disable-next-line react-doctor/async-await-in-loop
  const result = await submitAndWait(client, await send(filled));
  console.log(`  ${result.transaction_result} ${result.hash}`);
  failures += result.transaction_result === 'tesSUCCESS' ? 0 : 1;
}

process.exit(failures === 0 ? 0 : 1);
