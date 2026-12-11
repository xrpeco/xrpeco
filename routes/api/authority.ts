import * as v from 'valibot';
import { defineHandler } from 'void';
import { and, db, eq, isNull, lt, ne, or } from 'void/db';
import { env } from 'void/env';
import { ClientError, type RpcClient } from 'xrp-dev/client';
import type { Wallet } from 'xrp-dev/wallet';
import { registerBinding } from '../../db/schema.ts';
import {
  type Checked,
  residenceCreateTx,
  TEST_DOCUMENTS,
  verifyDocument,
  verifyJuminhyo,
} from '../../src/demo/authority.ts';
import { JUMIN_ROLE, registerAddress } from '../../src/demo/keys.ts';
import { consumeChallenge } from '../../src/fate/consumeChallenge.ts';
import { provesAccount } from '../../src/fate/walletProof.ts';
import {
  FORGET_ACTION,
  MUNICIPALITY_NAMES,
  residenceLink,
  VERIFY_ACTION,
} from '../../src/identity/residence.ts';
import { requireStaff } from '../../src/lib/staff.ts';
import { submitAs, withRole } from '../../src/relief/ledger.ts';
import { recordStaffAction } from '../../src/relief/staffLog.ts';
import { readAccount } from '../../src/xrpl/account.ts';
import { ECO_APP } from '../../src/xrpl/app.ts';
import { CREDENTIALS, credentialDeleteTx, readCredential } from '../../src/xrpl/credential.ts';
import { fundFromPublicFaucet } from '../../src/xrpl/faucet.ts';
import { classicAddress, hex } from '../../src/xrpl/schemas.ts';
import { historyClient } from '../../src/xrpl/serverClient.ts';

// Residence on the ledger: an identity document checked by the authority (src/demo/authority.ts, mocked; outside xrpeco in production), or a
// 住民票 checked by counter staff, and the mock municipality's resident register issues ECO_JUMIN. One person, one
// wallet: the same person verified on a new wallet deletes the old wallet's credential (a lost phone).

const TESTNET = 'xrpl:testnet';

// Longer than a submit takes to validate, so a lock outlives its request unless the Worker dies mid-submit.
const LOCK_MS = 60_000;

const proof = {
  address: classicAddress,
  challenge: v.pipe(v.string(), v.minLength(1), v.maxLength(512)),
  publicKey: hex(66, 66),
  signature: hex(2, 200),
};

const isoDate = v.pipe(v.string(), v.isoDate());

export const postBody = v.object({
  ...proof,
  document: v.pipe(v.string(), v.maxLength(40)),
  pin: v.pipe(v.string(), v.maxLength(16)),
});

/** Counter staff: the resident shows their wallet's address (QR) and a 住民票の写し with photo ID. */
export const putBody = v.object({
  address: classicAddress,
  birth: isoDate,
  issuedOn: isoDate,
  municipality: v.pipe(v.string(), v.regex(/^\d{5}$/)),
  name: v.pipe(v.string(), v.minLength(1), v.maxLength(80)),
  since: isoDate,
});

export const deleteBody = v.object(proof);

const proves = ({
  body,
  name,
  url,
}: {
  body: v.InferOutput<typeof deleteBody>;
  name: string;
  url: string;
}) =>
  provesAccount(
    env.ECO_CHALLENGE_SECRET,
    {
      account: body.address,
      app: ECO_APP,
      challenge: body.challenge,
      consumeChallenge,
      name,
      origin: new URL(url).origin,
      publicKey: body.publicKey,
      signature: body.signature,
    },
    historyClient(env.XRPL_NETWORK),
  );

const removeTx = ({ issuer, subject }: { issuer: string; subject: string }) =>
  credentialDeleteTx({ issuer, sender: issuer, subject, type: CREDENTIALS.JUMIN });

const configured = () => (env.XRPL_NETWORK === TESTNET ? env.RELIEF_DEMO_SEED : undefined);

type Issued =
  | { error: 'busy' | 'issuer_opening' | 'unfunded' }
  | { accepted: boolean; hashes: Array<string>; issuer: string; replaced: string | null };

/**
 * Binds the person to `address` and issues the credential there, deleting the one on the wallet the person held
 * before. The card is claimed in D1 before the ledger is touched: the row names the new wallet and holds a lock, and
 * only one request can move it from the address it read, so two requests for one person cannot both issue.
 */
const issueResidence = async (
  client: RpcClient,
  issuer: Wallet,
  address: string,
  checked: Checked,
): Promise<Issued> => {
  const [register, holder] = await Promise.all([
    readAccount(client, issuer.address),
    readAccount(client, address),
  ]);

  // The credential needs an account to live on, and accepting it costs the holder a fee and a reserve.
  if (holder.status !== 'active') {
    return { error: 'unfunded' };
  }

  if (register.status !== 'active') {
    // The register's account opens on first use; the next try a few seconds later finds it.
    await fundFromPublicFaucet(issuer.address, '100', 'xrp.eco resident register');

    return { error: 'issuer_opening' };
  }

  const now = new Date();
  const person = eq(registerBinding.person, checked.person);
  const [bound] = await db.select().from(registerBinding).where(person);

  const lock = {
    address,
    evidence: checked.evidence,
    issuedAt: now,
    method: checked.method,
    municipality: checked.municipality,
    pendingUntil: new Date(now.getTime() + LOCK_MS),
  };

  const claimed = bound
    ? await db
        .update(registerBinding)
        .set(lock)
        .where(
          and(
            person,
            eq(registerBinding.address, bound.address),
            or(isNull(registerBinding.pendingUntil), lt(registerBinding.pendingUntil, now)),
          ),
        )
        .returning({ person: registerBinding.person })
    : await db
        .insert(registerBinding)
        .values({ ...lock, person: checked.person })
        .onConflictDoNothing()
        .returning({ person: registerBinding.person });

  if (claimed.length === 0) {
    return { error: 'busy' };
  }

  const held = (subject: string) =>
    readCredential(client, { issuer: issuer.address, kind: 'JUMIN', subject });

  const replaced = bound && bound.address !== address ? bound.address : null;
  const [old, current] = await Promise.all([replaced ? held(replaced) : null, held(address)]);
  const created = residenceCreateTx({ checked, issuer: issuer.address, now, subject: address });

  // A credential already here saying the same stays; one saying anything else (another document, a move) or a lapsed
  // one is replaced.
  const keep = current !== null && !current.expired && current.link === residenceLink(checked);

  const txs = [
    ...(old && replaced ? [removeTx({ issuer: issuer.address, subject: replaced })] : []),
    ...(current && !keep ? [removeTx({ issuer: issuer.address, subject: address })] : []),
    ...(keep ? [] : [created]),
  ];

  let hashes: Array<string>;

  try {
    // The same document again: nothing to send, the row only loses its lock.
    hashes = txs.length > 0 ? await submitAs(client, issuer, txs) : [];
  } catch (error) {
    // ponytail: a timeout may still settle, so the row keeps naming the new wallet and the lock lapses on its own; if
    // the old wallet's delete was the part that did not settle, that credential stays until it expires.
    if (!(error instanceof ClientError && error.reason === 'timeout')) {
      await (bound
        ? db
            .update(registerBinding)
            .set({ ...bound, pendingUntil: null })
            .where(person)
        : db.delete(registerBinding).where(person));
    }

    throw error;
  }

  // One person per wallet as well: another person's row naming this wallet no longer holds its credential.
  await db.batch([
    db
      .delete(registerBinding)
      .where(and(eq(registerBinding.address, address), ne(registerBinding.person, checked.person))),
    db.update(registerBinding).set({ pendingUntil: null }).where(person),
  ]);

  return {
    accepted: keep && current ? current.accepted : false,
    hashes,
    issuer: issuer.address,
    replaced,
  };
};

const STATUS = { busy: 409, issuer_opening: 503, unfunded: 400 } as const;

/** The register's address, so a wallet trusts only its credentials, and the test documents anyone may try. */
export const GET = defineHandler(async () => {
  return {
    documents: Object.entries(TEST_DOCUMENTS).map(([document, found]) => ({
      document,
      kind: found.kind,
      municipality: found.municipality,
      name: MUNICIPALITY_NAMES.get(found.municipality) ?? found.municipality,
      pin: found.secret,
    })),
    issuer: registerAddress(configured()),
  };
});

/** The holder verifies with an identity document on their own wallet. */
export const POST = defineHandler.withValidator({ body: postBody })(async (c, { body }) => {
  const master = configured();

  if (!master) {
    return c.json({ error: 'not_configured' }, 503);
  }

  if (!(await proves({ body, name: VERIFY_ACTION, url: c.req.url }))) {
    return c.json({ error: 'not_your_wallet' }, 401);
  }

  const checked = await verifyDocument(master, body);

  if ('refused' in checked) {
    return c.json({ error: checked.refused }, 400);
  }

  const issued = await withRole(master, JUMIN_ROLE, (issuer) =>
    issueResidence(historyClient(TESTNET), issuer, body.address, checked),
  );

  return 'error' in issued
    ? c.json(issued, STATUS[issued.error])
    : { ...issued, method: checked.method, municipality: checked.municipality };
});

/**
 * Counter staff issue from a 住民票の写し. No wallet proof: the resident shows the address, staff are trusted as the
 * municipality's own, and the credential counts only once the resident's wallet accepts it.
 */
export const PUT = defineHandler.withValidator({ body: putBody })(async (c, { body }) => {
  const staff = requireStaff(c);

  const master = configured();

  if (!master) {
    return c.json({ error: 'not_configured' }, 503);
  }

  const checked = await verifyJuminhyo(master, body, new Date());

  if ('refused' in checked) {
    return c.json({ error: checked.refused }, 400);
  }

  const issued = await withRole(master, JUMIN_ROLE, (issuer) =>
    issueResidence(historyClient(TESTNET), issuer, body.address, checked),
  );

  if ('error' in issued) {
    return c.json(issued, STATUS[issued.error]);
  }

  // Counter staff vouch for the paper document in the municipality's name, so who did it is kept. The credential is
  // already on the ledger, so a failed log must not answer 500.
  await recordStaffAction({
    action: 'residence',
    actorId: staff.id,
    hashes: issued.hashes,
    subject: body.address,
  }).catch((error: unknown) => {
    // eslint-disable-next-line no-console
    console.error('staff_action not recorded', error);
  });

  return { ...issued, method: checked.method, municipality: checked.municipality };
});

/** Forget my residence: the register deletes this wallet's credential and the binding it kept. */
export const DELETE = defineHandler.withValidator({ body: deleteBody })(async (c, { body }) => {
  const master = configured();

  if (!master) {
    return c.json({ error: 'not_configured' }, 503);
  }

  if (!(await proves({ body, name: FORGET_ACTION, url: c.req.url }))) {
    return c.json({ error: 'not_your_wallet' }, 401);
  }

  const client = historyClient(TESTNET);

  return withRole(master, JUMIN_ROLE, async (issuer) => {
    const current = await readCredential(client, {
      issuer: issuer.address,
      kind: 'JUMIN',
      subject: body.address,
    });

    const hashes = current
      ? await submitAs(client, issuer, [
          removeTx({ issuer: issuer.address, subject: body.address }),
        ])
      : [];

    await db.delete(registerBinding).where(eq(registerBinding.address, body.address));

    return { hashes };
  });
});
