import * as v from 'valibot';
import { and, db, inArray, notInArray, sql } from 'void/db';
import type { RpcClient } from 'xrp-dev/client';
import { NETWORK_PRESETS } from 'xrp-dev/client';
import { sha256 } from 'xrp-dev/crypto';
import { Wallet } from 'xrp-dev/wallet';
import {
  anpi,
  campaign,
  campaignLedger,
  campaignPayee,
  campaignUpdate,
  ledgerFlow,
  post,
  rlusdFlow,
  user,
} from '../../db/schema.ts';
import { type SpendingReport, signedReportMessage } from '../campaign/proofName.ts';
import { submitAs } from '../relief/ledger.ts';
import { checkPost, parseArea, postId, postMessage } from '../social/post.ts';
import { readAccount, readObjects, spendable } from '../xrpl/account.ts';
import { anpiMessage, checkAnpi } from '../xrpl/anpi.ts';
import { ECO_APP } from '../xrpl/app.ts';
import { conditionOf } from '../xrpl/condition.ts';
import {
  CREDENTIALS,
  credentialAcceptTx,
  credentialCreateTx,
  credentialEntry,
  LSF_ACCEPTED,
} from '../xrpl/credential.ts';
import { boxDidDocument, didPage, didSetTx, readDid, vouchesFor } from '../xrpl/did.ts';
import { escrowCreateTx, RLUSD_TESTNET_ISSUER, trustSetRlusdTx } from '../xrpl/escrow.ts';
import { utf8 } from '../xrpl/hex.ts';
import { messageMemo, readAccountTx, toFlows } from '../xrpl/ledger.ts';
import { rippleTime } from '../xrpl/rippleTime.ts';
import { readRlusdLine } from '../xrpl/rlusd.ts';
import {
  campaignLink,
  fundVoucherIssuerTx,
  issueVoucherTx,
  readProgramVoucher,
  voucherProgramLink,
  voucherProgramMetadata,
} from '../xrpl/voucher.ts';
import { reliefSeed } from './keys.ts';
import {
  SEED_ANPI,
  SEED_BOXES,
  SEED_DONORS,
  SEED_GIFTS,
  SEED_OWNERS,
  SEED_PAYOUTS,
  SEED_PLEDGES,
  SEED_POSTS,
  SEED_RLUSD_BOX,
  SEED_VOUCHER,
} from './prodSeedData.ts';

// Rows for the deployed testnet app, made by the server from RELIEF_DEMO_SEED. Every key derives from a `prod-seed/`
// role, so ids, accounts and signatures repeat on every run: a second run adds nothing.

const TESTNET = 'xrpl:testnet';

const seedWallet = (master: string, name: string) =>
  Wallet.fromSeed(reliefSeed(master, `prod-seed/${name}`));

const addressOf = (master: string, name: string) => {
  const wallet = seedWallet(master, name);

  try {
    return wallet.address;
  } finally {
    wallet.destroy();
  }
};

const preimageOf = (master: string, campaignId: string) =>
  sha256(utf8(`xrp.eco/prod-seed\n${master}\n${campaignId}/preimage`));

const BOX_IDS = SEED_BOXES.map(({ id }) => id);
const OWNER_IDS = SEED_OWNERS.map(({ id }) => id);
const ownerId = (username: string) => `prod-seed-${username}`;

const shops = SEED_BOXES.flatMap((box) =>
  box.payee ? [{ box: box.id, label: box.payee.label, name: box.payee.shop }] : [],
);

const jstUnix = (time: string) => Math.floor(new Date(`${time}+09:00`).getTime() / 1000);

const signPost = (
  master: string,
  entry: (typeof SEED_POSTS)[number],
  index: number,
  nowUnix: number,
) => {
  const wallet = seedWallet(master, `post-${index + 1}`);

  try {
    const fields = {
      area: entry.area,
      at: jstUnix(entry.at),
      body: entry.body,
      kind: entry.kind,
      address: wallet.address,
      photo: '',
      prefecture: entry.prefecture,
    };

    const m = postMessage(fields);
    const report = { k: wallet.publicKey, m, s: wallet.signMessage(utf8(m)) };

    if (!checkPost(report, nowUnix)) {
      throw new Error(`Seed post ${index + 1} does not verify.`);
    }

    const area = parseArea(entry.area);

    return {
      address: fields.address,
      at: fields.at,
      body: entry.body,
      createdAt: new Date(fields.at * 1000),
      id: postId(report.s),
      kind: entry.kind,
      lat: area?.lat ?? null,
      lng: area?.lng ?? null,
      message: m,
      prefecture: entry.prefecture,
      publicKey: report.k,
      signature: report.s,
    };
  } finally {
    wallet.destroy();
  }
};

const signedPosts = (master: string, nowUnix: number) =>
  SEED_POSTS.map((entry, index) => signPost(master, entry, index, nowUnix));

const seedPostAuthors = (master: string) =>
  SEED_POSTS.map((_, index) => addressOf(master, `post-${index + 1}`));

// A post's id is the hash of its signature, so a seed post whose text or area changed comes back under a new id. These
// remove every row a seed wallet signed except `keep`, with the reports and verdicts on it.
const removeSeedPosts = async (master: string, keep: ReadonlyArray<string>) => {
  const ids = (
    await db
      .select({ id: post.id })
      .from(post)
      .where(and(inArray(post.address, seedPostAuthors(master)), notInArray(post.id, [...keep])))
  ).map(({ id }) => id);

  return {
    count: ids.length,
    statements: [db.delete(post).where(inArray(post.id, ids))] as const,
  };
};

const signAnpi = (
  master: string,
  { at, note, status, wallet: name }: (typeof SEED_ANPI)[number],
  nowUnix: number,
) => {
  const wallet = seedWallet(master, name);

  try {
    const m = anpiMessage({ address: wallet.address, at: jstUnix(at), note, status });
    const report = { k: wallet.publicKey, m, s: wallet.signMessage(utf8(m)) };
    const checked = checkAnpi(report, nowUnix);

    if (!checked) {
      throw new Error(`Seed anpi report for ${name} does not verify.`);
    }

    return { ...checked, message: m, publicKey: report.k, signature: report.s };
  } finally {
    wallet.destroy();
  }
};

const seedAnpiAuthors = (master: string) =>
  SEED_ANPI.map(({ wallet }) => addressOf(master, wallet));

// Not a login: the box key signs the report the way the box page has it signed, and `reportSignature` checks only the
// signature, so a fixed challenge keeps the proof the same on every run.
const REPORT_CHALLENGE = 'xrp.eco/prod-seed';

const reportProof = (
  master: string,
  campaignId: string,
  report: SpendingReport,
  origin: string,
) => {
  const wallet = seedWallet(master, campaignId);

  try {
    const message = signedReportMessage({
      campaignId,
      challenge: REPORT_CHALLENGE,
      origin,
      report,
    });

    return {
      app: ECO_APP,
      challenge: REPORT_CHALLENGE,
      origin,
      publicKey: wallet.publicKey,
      signature: wallet.signMessage(utf8(message)),
    };
  } finally {
    wallet.destroy();
  }
};

export type ProdSeedPlan = {
  accounts: Array<{ address: string; name: string; role: 'box' | 'donor' | 'shop' | 'voucher' }>;
  anpi: number;
  boxes: number;
  posts: number;
  shops: number;
  /** The testnet transactions a full first run sends (faucet drips are not transactions of ours). */
  transactions: number;
};

export const planProdSeed = (master: string): ProdSeedPlan => ({
  accounts: [
    ...BOX_IDS.map((name) => ({ address: addressOf(master, name), name, role: 'box' as const })),
    ...shops.map(({ name }) => ({ address: addressOf(master, name), name, role: 'shop' as const })),
    ...SEED_DONORS.map((name) => ({
      address: addressOf(master, name),
      name,
      role: 'donor' as const,
    })),
    {
      address: addressOf(master, SEED_VOUCHER.issuer),
      name: SEED_VOUCHER.issuer,
      role: 'voucher' as const,
    },
  ],
  anpi: SEED_ANPI.length,
  boxes: SEED_BOXES.length,
  posts: SEED_POSTS.length,
  shops: shops.length,
  // Gifts, pledges and payouts; a credential and its acceptance per shop; the voucher's funding and issuance; a DID per
  // box; the RLUSD trust line.
  transactions:
    SEED_GIFTS.length +
    SEED_PLEDGES.length +
    SEED_PAYOUTS.length +
    shops.length * 2 +
    2 +
    BOX_IDS.length +
    1,
});

const ourBoxIds = async () =>
  (
    await db
      .select({ id: campaign.id })
      .from(campaign)
      .where(and(inArray(campaign.id, BOX_IDS), inArray(campaign.ownerId, OWNER_IDS)))
  ).map(({ id }) => id);

/**
 * Writes the rows; ids are fixed, so rows that exist stay as they are. Seed posts from older seed data are replaced, and
 * a report gains its signature, or the payout it cites (`citations`, by update id) once the ledger shows it.
 */
export const insertProdSeed = async (
  master: string,
  { citations, origin }: { citations: Readonly<Record<string, string>>; origin: string },
  nowUnix = Math.floor(Date.now() / 1000),
) => {
  const posts = signedPosts(master, nowUnix);

  await db.batch([
    ...(
      await removeSeedPosts(
        master,
        posts.map(({ id }) => id),
      )
    ).statements,
    db
      .insert(user)
      .values(
        SEED_OWNERS.map(({ id, name }) => ({
          createdAt: new Date('2026-11-30T15:00:00Z'),
          email: `${id}@prod-seed.invalid`,
          id,
          name,
          updatedAt: new Date('2026-11-30T15:00:00Z'),
          username: id,
        })),
      )
      .onConflictDoNothing(),
    // One row per statement: D1 allows 100 bound values in one.
    ...SEED_BOXES.map((box) => {
      const sonae = box.kind === 'SONAE' ? conditionOf(preimageOf(master, box.id)) : null;

      return db
        .insert(campaign)
        .values({
          account: addressOf(master, box.id),
          condition: sonae?.condition ?? null,
          createdAt: box.createdAt,
          deadline: box.deadline,
          description: box.description,
          fulfillment: sonae?.fulfillment ?? null,
          goalDrops: box.goalXrp * 1_000_000,
          id: box.id,
          kind: box.kind,
          lat: box.lat,
          lng: box.lng,
          ownerId: ownerId(box.owner),
          place: box.place,
          prefecture: box.prefecture,
          beneficiary: box.beneficiary,
          title: box.title,
        })
        .onConflictDoNothing();
    }),
    ...posts.map((row) => db.insert(post).values(row).onConflictDoNothing()),
    ...SEED_ANPI.map((entry) =>
      db
        .insert(anpi)
        .values(signAnpi(master, entry, nowUnix))
        .onConflictDoNothing(),
    ),
  ]);

  // Someone else's box that took one of these ids gets none of our payees or reports.
  const ours = new Set(await ourBoxIds());

  const [first, ...rest] = [
    ...shops
      .filter(({ box }) => ours.has(box))
      .map(({ box, label, name }) =>
        db
          .insert(campaignPayee)
          .values({ address: addressOf(master, name), campaignId: box, label })
          .onConflictDoNothing(),
      ),
    ...SEED_BOXES.filter(({ id }) => ours.has(id)).flatMap((box) =>
      box.updates.map((update, index) => {
        const id = `${box.id}-${index + 1}`;
        const cited = citations[id];
        const report = { body: update.body, photo: null, txHashes: cited ? [cited] : [] };
        const proof = reportProof(master, box.id, report, origin);

        return (
          db
            .insert(campaignUpdate)
            .values({ ...report, campaignId: box.id, createdAt: update.at, id, proof })
            // Only a row without a proof or with other payouts changes; its old IPFS copy no longer matches it.
            .onConflictDoUpdate({
              set: { body: report.body, cid: null, proof, txHashes: report.txHashes },
              setWhere: sql`${campaignUpdate.proof} IS NULL OR ${campaignUpdate.txHashes} <> ${JSON.stringify(report.txHashes)}`,
              target: campaignUpdate.id,
            })
        );
      }),
    ),
  ];

  if (first !== undefined) {
    await db.batch([first, ...rest]);
  }
};

/**
 * A box counts as ours only while its owner is one of the seed owners: someone else's box that took one of these ids
 * keeps its rows. Ledger transactions cannot be taken back.
 */
export const undoProdSeed = async (master: string) => {
  const ours = await ourBoxIds();

  const removed = await removeSeedPosts(master, []);
  const anpiAuthors = (
    await db
      .select({ address: anpi.address })
      .from(anpi)
      .where(inArray(anpi.address, seedAnpiAuthors(master)))
  ).map(({ address }) => address);

  await db.batch([
    ...removed.statements,
    db.delete(anpi).where(inArray(anpi.address, anpiAuthors)),
    // Nothing matches an empty list, so these are safe when no box is ours.
    db.delete(campaignPayee).where(inArray(campaignPayee.campaignId, ours)),
    db.delete(campaignUpdate).where(inArray(campaignUpdate.campaignId, ours)),
    db.delete(ledgerFlow).where(inArray(ledgerFlow.campaignId, ours)),
    db.delete(rlusdFlow).where(inArray(rlusdFlow.campaignId, ours)),
    db.delete(campaignLedger).where(inArray(campaignLedger.id, ours)),
    db.delete(campaign).where(inArray(campaign.id, ours)),
    // The seed users stay: a real box someone made under one of them would go with the row (ownerId cascades).
  ]);

  return { anpi: anpiAuthors.length, boxes: ours.length, posts: removed.count };
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type ProdSeedLedgerResult =
  | { complete: false; hashes: Array<string> }
  /** `citations`: by spending-report id, the hash of the box's payment to the wallet the report cites. */
  | { citations: Record<string, string>; complete: true; hashes: Array<string> };

/**
 * Every step first looks at the ledger and skips what is there, so it can be run again; it stops between steps once
 * `budgetMs` has passed and answers `complete: false`.
 */
// ponytail: a box that is on the ledger counts as done, so a run cut off between one box's gifts leaves the rest unsent.
export const fundProdSeedLedger = async (
  client: RpcClient,
  master: string,
  { budgetMs, host }: { budgetMs: number; host: string },
): Promise<ProdSeedLedgerResult> => {
  const deadline = Date.now() + budgetMs;
  const hashes: Array<string> = [];
  const address = (name: string) => addressOf(master, name);

  const isActive = async (name: string) =>
    (await readAccount(client, address(name))).status === 'active';

  const timeUp = () => Date.now() > deadline;

  const send = async (name: string, tx: Parameters<typeof submitAs>[2][number]) => {
    const wallet = seedWallet(master, name);

    try {
      hashes.push(...(await submitAs(client, wallet, [{ ...tx, Account: wallet.address }])));
    } finally {
      wallet.destroy();
    }
  };

  const faucet = NETWORK_PRESETS[TESTNET].faucet;

  if (!faucet) {
    throw new Error('The testnet preset has no public faucet URL.');
  }

  for (const name of [...SEED_DONORS, ...shops.map((shop) => shop.name)]) {
    if (timeUp()) {
      return { complete: false, hashes };
    }

    if (await isActive(name)) {
      continue;
    }

    const response = await fetch(faucet, {
      body: JSON.stringify({ destination: address(name), userAgent: 'xrp.eco prod-seed' }),
      headers: { 'content-type': 'application/json' },
      method: 'POST',
      signal: AbortSignal.timeout(8000),
    });

    if (!response.ok) {
      throw new Error(`The public testnet faucet refused ${name} with HTTP ${response.status}.`);
    }

    for (let attempt = 0; !(await isActive(name)); attempt++) {
      if (attempt === 15) {
        throw new Error(`${name} was not funded within 30 seconds.`);
      }

      await sleep(2000);
    }
  }

  for (const id of BOX_IDS) {
    if (timeUp()) {
      return { complete: false, hashes };
    }

    // In order and against the clock (`timeUp`): the seed accounts send one transaction after another.
    // react-doctor-disable-next-line react-doctor/async-await-in-loop
    if (await isActive(id)) {
      continue;
    }

    for (const { drops, from, memo } of SEED_GIFTS.filter(({ to }) => to === id)) {
      // react-doctor-disable-next-line react-doctor/async-await-in-loop
      await send(from, {
        Amount: String(drops),
        Destination: address(id),
        Memos: [messageMemo(memo)],
        TransactionType: 'Payment',
      });
    }

    for (const { drops, from } of SEED_PLEDGES.filter(({ to }) => to === id)) {
      // react-doctor-disable-next-line react-doctor/async-await-in-loop
      await send(
        from,
        escrowCreateTx({
          account: address(from),
          condition: conditionOf(preimageOf(master, id)).condition,
          destination: address(id),
          drops,
          now: new Date(),
        }),
      );
    }
  }

  for (const shop of shops) {
    if (timeUp()) {
      return { complete: false, hashes };
    }

    // Read on the box's side, like src/directory/directory.ts does.
    // react-doctor-disable-next-line react-doctor/async-await-in-loop
    const credentials = v.parse(
      v.array(credentialEntry),
      await readObjects(client, address(shop.box), 'credential'),
    );

    const held = credentials.find(
      (entry) => entry.Subject === address(shop.name) && entry.CredentialType === CREDENTIALS.SHOP,
    );

    if (!held) {
      await send(
        shop.box,
        credentialCreateTx({
          issuer: address(shop.box),
          kind: 'SHOP',
          link: campaignLink(host, shop.box),
          subject: address(shop.name),
        }),
      );

      // After the credential: a run that stops in between loses only the payment, never sends it twice.
      for (const payout of SEED_PAYOUTS.filter(({ to }) => to === shop.name)) {
        // react-doctor-disable-next-line react-doctor/async-await-in-loop
        await send(payout.from, {
          Amount: String(payout.drops),
          Destination: address(payout.to),
          Memos: [messageMemo(payout.memo)],
          TransactionType: 'Payment',
        });
      }
    }

    if (!held || (held.Flags & LSF_ACCEPTED) === 0) {
      await send(
        shop.name,
        credentialAcceptTx({
          issuer: address(shop.box),
          subject: address(shop.name),
          type: CREDENTIALS.SHOP,
        }),
      );
    }
  }

  if (timeUp()) {
    return { complete: false, hashes };
  }

  // The box opens its voucher issuer by funding it, so the issuer counts as the box's (`isBoxVoucher`).
  const issuer = address(SEED_VOUCHER.issuer);

  if (!(await isActive(SEED_VOUCHER.issuer))) {
    await send(
      SEED_VOUCHER.box,
      fundVoucherIssuerTx({
        boxAccount: address(SEED_VOUCHER.box),
        campaignId: SEED_VOUCHER.box,
        drops: SEED_VOUCHER.fundDrops,
        voucherIssuer: issuer,
      }),
    );
  }

  if ((await readProgramVoucher(client, issuer)) === null) {
    await send(
      SEED_VOUCHER.issuer,
      issueVoucherTx({
        count: SEED_VOUCHER.count,
        fundingDrops: spendable(await readAccount(client, issuer)),
        issuer,
        metadata: voucherProgramMetadata({
          box: SEED_VOUCHER.box,
          expiresAtRipple: rippleTime(SEED_VOUCHER.expires),
          faceDrops: SEED_VOUCHER.faceDrops,
          link: voucherProgramLink(host, issuer),
          title: SEED_VOUCHER.title,
        }),
      }),
    );
  }

  if (timeUp()) {
    return { complete: false, hashes };
  }

  const box = address(SEED_RLUSD_BOX);

  if ((await readRlusdLine(client, box, RLUSD_TESTNET_ISSUER)) === null) {
    await send(SEED_RLUSD_BOX, trustSetRlusdTx({ account: box, issuer: RLUSD_TESTNET_ISSUER }));
  }

  // Each box names its own page in its DID, so the directory and the box page show what a real organizer would set.
  for (const id of BOX_IDS) {
    if (timeUp()) {
      return { complete: false, hashes };
    }

    // react-doctor-disable-next-line react-doctor/async-await-in-loop
    const did = (await isActive(id)) ? await readDid(client, address(id)) : undefined;

    // A box with no gift yet has no account on the ledger to hold a DID.
    if (did !== undefined && !vouchesFor(didPage(did), host, `/c/${id}`)) {
      const page = `https://${campaignLink(host, id)}`;

      // react-doctor-disable-next-line react-doctor/async-await-in-loop
      await send(
        id,
        didSetTx(address(id), {
          document: boxDidDocument(NETWORK_PRESETS[TESTNET].networkId, address(id), page),
        }),
      );
    }
  }

  const citations: Record<string, string> = {};

  for (const box of SEED_BOXES) {
    const cites = box.updates.flatMap(({ cites: name }, index) =>
      name ? [{ id: `${box.id}-${index + 1}`, to: address(name) }] : [],
    );

    if (cites.length === 0) {
      continue;
    }

    const account = address(box.id);
    // react-doctor-disable-next-line react-doctor/async-await-in-loop
    const paid = toFlows(account, await readAccountTx(client, account, 1)).filter(
      ({ direction }) => direction === 'out',
    );

    for (const { id, to } of cites) {
      const hash = paid.find(({ counterparty }) => counterparty === to)?.hash;

      if (hash) {
        citations[id] = hash;
      }
    }
  }

  return { citations, complete: true, hashes };
};
