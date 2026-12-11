import * as v from 'valibot';
import type { RpcClient } from 'xrp-dev/client';
import { Wallet } from 'xrp-dev/wallet';
import { isMissing, readObjects } from './account.ts';
import { CREDENTIALS, credentialDeleteTx, LSF_ACCEPTED } from './credential.ts';
import { didSetTx, issuerDidUri, readDid } from './did.ts';
import { accountSetDomainTx, domainFromHex } from './domain.ts';
import { fundFromPublicFaucet } from './faucet.ts';
import { issuerDidDocumentOf } from './issuerDid.ts';
import { rippleDate } from './rippleTime.ts';
import { signAndSubmitAll } from './send.ts';
import { historyClient, serverClient } from './serverClient.ts';

// The bindings a scheduled event carries for this job, not `void/env` (see crons/relief.ts).
const bindings = v.object({
  AUTH_ORIGINS: v.optional(v.string()),
  XRPL_NETWORK: v.optional(v.picklist(['xrpl:mainnet', 'xrpl:testnet']), 'xrpl:testnet'),
  XRPL_VERIFIER_SEED: v.optional(v.string()),
});

export const STALE_UNACCEPTED_MS = 60 * 60 * 1000;
export const MAX_SWEEP_DELETIONS = 8;

const ownedCredential = v.object({
  CredentialType: v.string(),
  Flags: v.number(),
  Issuer: v.string(),
  PreviousTxnID: v.string(),
  PreviousTxnLgrSeq: v.optional(v.number()),
  Subject: v.string(),
});

type OwnedCredential = v.InferOutput<typeof ownedCredential>;

const txCloseTime = v.union([
  v.object({ date: v.number() }),
  v.object({ tx_json: v.object({ date: v.number() }) }),
]);

const ledgerCloseTime = v.object({
  ledger: v.object({ close_time: v.number() }),
});

/**
 * Unaccepted credentials issued by `verifier` to another account (accepting moves the reserve off the verifier). A
 * release (ECO_KAIHO) is never one: readers take it unaccepted, and deleting it would un-release the box.
 */
export const unacceptedIssuedBy = (
  objects: ReadonlyArray<unknown>,
  verifier: string,
): Array<OwnedCredential> =>
  objects.flatMap((entry) => {
    const parsed = v.safeParse(ownedCredential, entry);

    if (!parsed.success) {
      return [];
    }

    const { CredentialType, Flags, Issuer, Subject } = parsed.output;

    return Issuer === verifier &&
      Subject !== verifier &&
      (Flags & LSF_ACCEPTED) === 0 &&
      CredentialType.toUpperCase() !== CREDENTIALS.KAIHO
      ? [parsed.output]
      : [];
  });

const readCreatedAtMs = async (
  client: RpcClient,
  credential: Pick<OwnedCredential, 'PreviousTxnID' | 'PreviousTxnLgrSeq'>,
): Promise<number | null> => {
  const tx = await client
    .request('tx', { transaction: credential.PreviousTxnID })
    .catch(() => null);
  const parsedTx = v.safeParse(txCloseTime, tx);

  if (parsedTx.success) {
    const seconds = 'date' in parsedTx.output ? parsedTx.output.date : parsedTx.output.tx_json.date;

    return rippleDate(seconds).getTime();
  }

  if (credential.PreviousTxnLgrSeq !== undefined) {
    const ledger = await client
      .request('ledger', { ledger_index: credential.PreviousTxnLgrSeq })
      .catch(() => null);
    const parsedLedger = v.safeParse(ledgerCloseTime, ledger);

    if (parsedLedger.success) {
      return rippleDate(parsedLedger.output.ledger.close_time).getTime();
    }
  }

  return null;
};

/**
 * Keeps the verifier's owner reserve bounded by deleting unaccepted credentials it issued to other accounts once their
 * creating ledger is older than 1 hour (legacy unaccepted credentials or cranes whose accept failed). Also ensures the
 * verifier account is open on testnet, its Domain points at this site for xrp-ledger.toml and its DID URI at its DID
 * document there (at most one DIDSet a run, none when it already does).
 */
export const sweepVerifier = async (runtimeEnv: unknown, now = new Date()) => {
  const { AUTH_ORIGINS, XRPL_NETWORK, XRPL_VERIFIER_SEED } = v.parse(bindings, runtimeEnv);

  if (!XRPL_VERIFIER_SEED) {
    return { deleted: 0 };
  }

  const client = serverClient(XRPL_NETWORK);
  const history = historyClient(XRPL_NETWORK);
  const wallet = Wallet.fromSeed(XRPL_VERIFIER_SEED);

  try {
    const verifier = await client
      .request<{ account_data: { Domain?: string } }>('account_info', {
        account: wallet.address,
        ledger_index: 'validated',
      })
      .catch((error: Error) => {
        if (isMissing(error)) {
          return null;
        }

        throw error;
      });

    if (!verifier) {
      if (XRPL_NETWORK === 'xrpl:testnet') {
        await fundFromPublicFaucet(wallet.address, '100', 'xrp.eco verifier account');
      }

      return { deleted: 0 };
    }

    const objects = await readObjects(client, wallet.address, 'credential');
    const candidates = unacceptedIssuedBy(objects, wallet.address);
    const cutoffMs = now.getTime() - STALE_UNACCEPTED_MS;
    const stale: Array<OwnedCredential> = [];

    for (const candidate of candidates) {
      if (stale.length >= MAX_SWEEP_DELETIONS) {
        break;
      }

      // Sequential so we stop reading tx history once we hit MAX_SWEEP_DELETIONS.
      // react-doctor-disable-next-line react-doctor/async-await-in-loop
      const createdAtMs = await readCreatedAtMs(history, candidate);

      if (createdAtMs !== null && createdAtMs < cutoffMs) {
        stale.push(candidate);
      }
    }

    const site = AUTH_ORIGINS?.split(',')[0]?.trim();
    const host = site ? new URL(site).hostname : null;
    // The verifier's DID names its document (routes/did/[address].ts) on the same site as its Domain, and its Data names
    // the document's VC key, so the ledger anchors the key (src/xrpl/did.ts issuerKey).
    const didUri = site ? issuerDidUri(new URL(site).origin, wallet.address) : null;
    const vcKey = site
      ? issuerDidDocumentOf(
          { XRPL_NETWORK, XRPL_VERIFIER_SEED },
          { register: null, relief: null, verifier: wallet.address },
          wallet.address,
          new URL(site).origin,
        )?.verificationMethod[0]?.publicKeyMultibase
      : undefined;
    const did = didUri ? await readDid(client, wallet.address) : null;

    const deletes = stale.map((entry) =>
      credentialDeleteTx({
        issuer: wallet.address,
        sender: wallet.address,
        subject: entry.Subject,
        type: entry.CredentialType,
      }),
    );

    // Deletes first: each frees an owner reserve, and a DIDSet short of reserve fails its dry run, which would stop the
    // whole batch, cleanup included.
    const txs = [
      ...deletes,
      ...(host && domainFromHex(verifier.account_data.Domain) !== host
        ? [accountSetDomainTx(wallet.address, host)]
        : []),
      ...(didUri && (did?.uri !== didUri || did.data !== vcKey)
        ? [didSetTx(wallet.address, { data: vcKey, uri: didUri })]
        : []),
    ];

    if (txs.length > 0) {
      await signAndSubmitAll(client, txs, {
        confirmMainnet: false,
        sign: async (batch) => batch.map((tx) => wallet.sign(tx).tx_blob),
      });
    }

    // eslint-disable-next-line no-console -- Workers Logs is where cron sweep counts show
    console.info(`verifier sweep: deleted ${deletes.length} unaccepted credential(s)`);

    return { deleted: deletes.length };
  } finally {
    wallet.destroy();
  }
};
