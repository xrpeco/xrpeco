import type { RpcClient } from 'xrp-dev/client';
import type { TxJson } from 'xrp-dev/codec';
import { Wallet } from 'xrp-dev/wallet';
import {
  CREDENTIALS,
  credentialCreateTx,
  readCredential,
  readIssuedCredentials,
} from '../xrpl/credential.ts';
import { signAndSubmitAll } from '../xrpl/send.ts';

// 解放: when a 備え box's pledges are released, xrpeco's verifier account issues an ECO_KAIHO Credential to the box. It is
// the issuer's statement, read whether or not the box accepted it, so the box has nothing to sign and the verifier holds
// the reserve (the hourly sweep leaves it alone, src/xrpl/verifierSweep.ts).

const PREFIX = 'xrp.eco/kaiho/v1/';
const URI_MAX_BYTES = 256;
const encoder = new TextEncoder();

/** `xrp.eco/kaiho/v1/<box id>/<trigger note>`, the note cut by whole characters to fit the 256-byte URI. */
export const releaseLink = (campaignId: string, note: string) => {
  const head = `${PREFIX}${campaignId}/`;
  let budget = URI_MAX_BYTES - encoder.encode(head).length;
  let kept = '';

  for (const char of note) {
    budget -= encoder.encode(char).length;

    if (budget < 0) {
      break;
    }

    kept += char;
  }

  return head + kept;
};

export const releaseCreateTx = ({
  campaignId,
  note,
  subject,
  verifier,
}: {
  campaignId: string;
  note: string;
  /** The box's account. */
  subject: string;
  verifier: string;
}): TxJson =>
  credentialCreateTx({
    issuer: verifier,
    kind: 'KAIHO',
    link: releaseLink(campaignId, note),
    subject,
  });

/** Issues the release credential unless the box already holds one; a failed send throws, so the release waits. */
export const issueRelease = async (
  client: RpcClient,
  { box, campaignId, note, seed }: { box: string; campaignId: string; note: string; seed: string },
) => {
  const wallet = Wallet.fromSeed(seed);

  try {
    if (await readCredential(client, { issuer: wallet.address, kind: 'KAIHO', subject: box })) {
      return;
    }

    await signAndSubmitAll(
      client,
      [releaseCreateTx({ campaignId, note, subject: box, verifier: wallet.address })],
      { confirmMainnet: false, sign: async (txs) => txs.map((tx) => wallet.sign(tx).tx_blob) },
    );
  } finally {
    wallet.destroy();
  }
};

/** The box's release as the ledger records it: the verifier's credential, accepted or not, and the note its link names. */
export const readRelease = async (
  client: RpcClient,
  { box, campaignId, verifier }: { box: string; campaignId: string; verifier: string },
) => {
  const credential = await readCredential(client, {
    issuer: verifier,
    kind: 'KAIHO',
    subject: box,
  });
  const head = `${PREFIX}${campaignId}/`;

  return (
    credential && {
      note: credential.link?.startsWith(head) ? credential.link.slice(head.length) : null,
    }
  );
};

export type Release = Awaited<ReturnType<typeof readRelease>>;

/**
 * A pledge box page's release: released only when the ledger names it. While only the database records the release
 * (before the ledger read is back, when it failed, or before the credential lands) it is being confirmed, and the page
 * takes no pledge and offers no drill: those are for an open box only.
 */
export const pledgeStage = ({
  released,
  releasedInDb,
}: {
  released: Release;
  releasedInDb: boolean;
}) => (released ? 'released' : releasedInDb ? 'confirming' : 'open');

/** The accounts of every box the verifier has released, in one read of its objects. */
export const readReleasedBoxes = async (client: RpcClient, verifier: string) =>
  new Set(
    (await readIssuedCredentials(client, verifier, CREDENTIALS.KAIHO)).map(
      (credential) => credential.Subject,
    ),
  );

export const RELEASE_BACKFILL_MAX = 8;

/**
 * Issues the release credential to released boxes that lack one (the verifier was unfunded or the ledger unreachable
 * when they were released), at most RELEASE_BACKFILL_MAX per call and one at a time: every send comes from the one
 * verifier account, and parallel sends would share a Sequence. A box whose send fails does not hold back the rest;
 * the failures are thrown together at the end.
 */
export const backfillReleases = async (
  client: RpcClient,
  {
    boxes,
    seed,
  }: { boxes: ReadonlyArray<{ account: string; id: string; note: string }>; seed: string },
) => {
  const wallet = Wallet.fromSeed(seed);
  const verifier = wallet.address;
  wallet.destroy();

  const held = await readReleasedBoxes(client, verifier);
  const missing = boxes.filter((box) => !held.has(box.account)).slice(0, RELEASE_BACKFILL_MAX);
  const failures = [];

  for (const box of missing) {
    try {
      // react-doctor-disable-next-line react-doctor/async-await-in-loop
      await issueRelease(client, { box: box.account, campaignId: box.id, note: box.note, seed });
    } catch (error) {
      failures.push(error);
    }
  }

  if (failures.length > 0) {
    throw new AggregateError(failures, `${failures.length} release credential(s) not issued.`);
  }
};
