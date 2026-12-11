import type { Page } from 'playwright';
/* eslint-disable no-console -- a command-line tool whose output is the report */
// Relief transaction flows: residence verification, XLS-70 eligibility credential (with 2-of-3 cosign),
// multi-layer RLUSD TokenEscrow setup, unauthorized claim refusal + accredited proxy claim, expiry return
// by a visitor wallet, and offline-signed proxy claim relayed via /receive.
import * as v from 'valibot';
import { autofill, createRpcClient, NETWORK_PRESETS, submitAndWait } from 'xrp-dev/client';
import { users } from '../../../db/demo/data.ts';
import {
  AFTERSHOCK_SCENARIO,
  MOCK_HOUSEHOLDS,
  RELIEF_ISSUER,
  RELIEF_PROXY,
  RELIEF_SCENARIO,
} from '../../../src/demo/scenario.ts';
import { type LedgerGrant, buildClaimTx } from '../../../src/relief/engine.ts';
import { MAX_PROXIES } from '../../../src/relief/ledger.ts';
import {
  CREDENTIALS,
  readCredential,
  readIssuedCredentials,
  risaiType,
} from '../../../src/xrpl/credential.ts';
import { keypairFromEntropy, signTransaction } from '../../../src/xrpl/keys.ts';
import { RIPPLE_EPOCH } from '../../../src/xrpl/rippleTime.ts';
import type { Device, Flow, Studio } from './studio.ts';

const RPC_URL = NETWORK_PRESETS['xrpl:testnet'].rpc;
const PRIMARY_HOUSEHOLD = 'hh-sato';
const FALLBACK_ESCROW_HOUSEHOLD = 'hh-tanaka';
const ELIGIBLE_ORDER = ['hh-suzuki', 'hh-sato', 'hh-tanaka', 'hh-nguyen'] as const;
const RESIDENCE_DOC = 'MYNUMBER-13106-0003';
const RESIDENCE_PIN = 'eco2026';

const seedUser = (username: (typeof users)[number]['data']['username']) => {
  const found = users.find((entry) => entry.data.username === username);

  if (!found) {
    throw new Error(`seed user ${username} missing from db/demo/data.ts`);
  }

  return found;
};

const ADMIN = seedUser('admin');
const STAFF2 = seedUser('organizer');

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const until = async (what: string, test: () => Promise<boolean>, seconds: number) => {
  const end = Date.now() + seconds * 1000;

  while (Date.now() < end) {
    if (await test()) {
      return;
    }

    await sleep(3000);
  }

  throw new Error(`timed out after ${seconds}s waiting for ${what}`);
};

const readGrants = async (base: string): Promise<Array<LedgerGrant>> => {
  const response = await fetch(`${base}/api/relief-ledger`);

  if (!response.ok) {
    throw new Error(`GET /api/relief-ledger failed: HTTP ${response.status}`);
  }

  // SAFETY: routes/api/relief-ledger.ts GET returns { configured: boolean, grants: LedgerGrant[], reports }.
  const body = (await response.json()) as { configured: boolean; grants: Array<LedgerGrant> };

  if (!body.configured) {
    throw new Error(
      '/api/relief-ledger reports configured=false; start the instance with VERIFY_RELIEF=1',
    );
  }

  return body.grants;
};

const openGrantsFor = async (base: string, householdId: string) =>
  (await readGrants(base)).filter(
    (grant) =>
      grant.householdId === householdId &&
      (grant.status === 'escrowed' || grant.status === 'expired_ready'),
  );

// Gives the second seed account (organizer@xrp.eco) the staff role on /api/staff-roles, as the signed-in admin, so
// 2-of-3 cosign approval can be filmed as a different staff account. Better Auth's own admin endpoints are refused.
const ensureSecondStaff = async (studio: Studio, admin: Device) => {
  await studio.off(async () => {
    const findRes = await admin.page.request.get(
      `${studio.base}/api/staff-roles?find=${encodeURIComponent(STAFF2.email)}`,
    );

    if (!findRes.ok()) {
      throw new Error(
        `finding ${STAFF2.email} failed: HTTP ${findRes.status()} ${await findRes.text()}`,
      );
    }

    const { account } = v.parse(
      v.object({ account: v.nullable(v.object({ id: v.string(), role: v.string() })) }),
      await findRes.json(),
    );

    if (!account) {
      throw new Error(`${STAFF2.email} not found in seeded users`);
    }

    if (account.role === 'admin' || account.role === 'staff') {
      return;
    }

    const roleRes = await admin.page.request.put(`${studio.base}/api/staff-roles`, {
      data: { role: 'staff', userId: account.id },
      headers: { origin: studio.base },
    });

    if (!roleRes.ok()) {
      throw new Error(`granting staff failed: HTTP ${roleRes.status()} ${await roleRes.text()}`);
    }
  });
};

// The second staff member's signature on a request that waits for it (/api/relief-cosign); answers what it sent.
const approveCosign = async (studio: Studio, staff: Device, id: string, what: string) => {
  const approved = await staff.page.request.post(`${studio.base}/api/relief-cosign`, {
    data: { id },
  });

  if (!approved.ok()) {
    throw new Error(`approving ${what}: HTTP ${approved.status()} ${await approved.text()}`);
  }

  return v.parse(v.object({ hashes: v.array(v.string()) }), await approved.json()).hashes;
};

// The issuer's ECO_DAIRI still in force take the places among MAX_PROXIES (proxyRefusal in src/relief/ledger.ts). The
// helpers come soonest-ending first; the scenario's proxy holds a place for good.
const proxyPlaces = async () => {
  const client = createRpcClient({ url: RPC_URL });
  const inForce = (await readIssuedCredentials(client, RELIEF_ISSUER, CREDENTIALS.DAIRI)).filter(
    (credential) => !credential.expired,
  );
  const helpers = inForce
    .filter((credential) => credential.Subject !== RELIEF_PROXY)
    .toSorted((a, b) => (a.Expiration ?? Infinity) - (b.Expiration ?? Infinity));

  return { full: inForce.length >= MAX_PROXIES, helpers };
};

const hoursLeft = (expiration: number | undefined) =>
  expiration === undefined
    ? 'no end'
    : `${(((expiration + RIPPLE_EPOCH) * 1000 - Date.now()) / 3_600_000).toFixed(1)} h left`;

// Deletes one helper's ECO_DAIRI through the app as staff, so the take's own proxy gets a place. The issuer is the
// shared testnet one production /relief reads, hence the opt-in.
const revokeHelperProxy = async (
  studio: Studio,
  staff1: Device,
  staff2: Device,
  helper: { Expiration?: number; Subject: string },
) => {
  console.log(
    `  TX_REVOKE_HELPER_PROXIES=1: deleting the ECO_DAIRI ${RELIEF_ISSUER} gave ${helper.Subject} (${hoursLeft(helper.Expiration)})`,
  );
  const asked = await staff1.page.request.post(`${studio.base}/api/relief-ledger`, {
    data: { action: 'revokeProxy', proxy: helper.Subject },
  });

  if (!asked.ok()) {
    throw new Error(`revoking ECO_DAIRI: HTTP ${asked.status()} ${await asked.text()}`);
  }

  const { pending } = v.parse(
    v.object({ pending: v.optional(v.object({ id: v.string() })) }),
    await asked.json(),
  );

  if (pending) {
    await approveCosign(studio, staff2, pending.id, 'the ECO_DAIRI revocation');
  }

  const client = createRpcClient({ url: RPC_URL });
  await until(
    `the ECO_DAIRI of ${helper.Subject} to leave the ledger`,
    async () =>
      (await readCredential(client, {
        issuer: RELIEF_ISSUER,
        kind: 'DAIRI',
        subject: helper.Subject,
      })) === null,
    90,
  );
};

// Waits for any open escrows on `householdId` to clear (cancelling once expired) so a fresh escrow setup is allowed.
const clearOpenEscrows = async (base: string, staff: Device, householdId: string) => {
  const open = await openGrantsFor(base, householdId);

  if (open.length === 0) {
    return;
  }

  const latestCancel = Math.max(...open.map((grant) => grant.cancelAfterUnix));
  const waitMs = (latestCancel + 15) * 1000 - Date.now();

  if (waitMs > 300_000) {
    throw new Error(
      `${householdId} has a long-lived open escrow (${Math.ceil(waitMs / 1000)}s left)`,
    );
  }

  if (waitMs > 0) {
    console.log(
      `  waiting ${Math.ceil(waitMs / 1000)}s for ${open.length} open escrow(s) on ${householdId} to expire`,
    );
    await sleep(waitMs);
  }

  await until(
    `open escrows on ${householdId} to clear`,
    async () => {
      const remaining = await openGrantsFor(base, householdId);

      if (remaining.length === 0) {
        return true;
      }

      await staff.page.request
        .post(`${base}/api/relief-ledger`, { data: { action: 'cancel' } })
        .catch(() => null);

      return (await openGrantsFor(base, householdId)).length === 0;
    },
    120,
  );
};

// Creates short-term escrows off camera for `householdId` and waits until they appear on /api/relief-ledger.
const setupEscrowsOffCamera = async (
  base: string,
  staff: Device,
  householdId: string,
): Promise<Array<LedgerGrant>> => {
  await clearOpenEscrows(base, staff, householdId);

  const res = await staff.page.request.post(`${base}/api/relief-ledger`, {
    data: { action: 'escrow', again: true, fullTerm: false, householdId },
  });

  if (!res.ok()) {
    throw new Error(`off-camera escrow setup failed: HTTP ${res.status()} ${await res.text()}`);
  }

  const parsed = v.parse(
    v.object({
      escrows: v.optional(
        v.array(v.object({ createHash: v.string(), donorId: v.string(), fulfillment: v.string() })),
      ),
    }),
    await res.json(),
  );
  const createdHashes = new Set(
    (parsed.escrows ?? []).map((entry) => entry.createHash.toUpperCase()),
  );

  if (createdHashes.size === 0) {
    throw new Error(`no escrows created for ${householdId}`);
  }

  let matched: Array<LedgerGrant> = [];
  await until(
    `${createdHashes.size} newly created escrow(s) on /api/relief-ledger`,
    async () => {
      matched = (await openGrantsFor(base, householdId)).filter((grant) =>
        createdHashes.has(grant.createHash.toUpperCase()),
      );

      return matched.length >= createdHashes.size;
    },
    90,
  );

  return matched;
};

const fetchClaimCode = async (base: string, staff: Device, createHash: string): Promise<string> => {
  const res = await staff.page.request.post(`${base}/api/relief-ledger`, {
    data: { action: 'code', createHash },
  });

  if (!res.ok()) {
    throw new Error(`fetching claim code failed: HTTP ${res.status()} ${await res.text()}`);
  }

  const parsed = v.parse(v.object({ fulfillment: v.string() }), await res.json());

  return parsed.fulfillment;
};

// The ledger holds one eligibility credential per household and event, so every take uses one up: the disaster's own
// (step 1) while a household lacks it, then the aftershock's (step 3), which goes through the same two signatures.
const pickCredentialTarget = async () => {
  const client = createRpcClient({ url: RPC_URL });
  const steps = [
    { eventCode: RELIEF_SCENARIO.eventCode, step: '1' },
    { eventCode: AFTERSHOCK_SCENARIO.eventCode, step: '3' },
  ];

  for (const { eventCode, step } of steps) {
    for (const id of ELIGIBLE_ORDER) {
      const household = MOCK_HOUSEHOLDS.find((entry) => entry.id === id);

      if (
        household &&
        !(await readCredential(client, {
          issuer: RELIEF_ISSUER,
          kind: 'RISAI',
          subject: household.wallet,
          type: risaiType(eventCode),
        }))
      ) {
        return { household, step };
      }
    }
  }

  throw new Error('every eligible household already holds both eligibility credentials');
};

export const flows: Array<Flow> = [
  {
    name: 'residence',
    title:
      'Verify residence on /wallet (CredentialDelete of an earlier binding, CredentialCreate ECO_JUMIN, CredentialAccept)',
    run: async (studio) => {
      await studio.card('Verify residence on /wallet', [
        'A resident creates a passkey wallet and verifies with a test My Number card.',
        'The mock register first deletes the ECO_JUMIN it gave this document’s earlier wallet (CredentialDelete), issues a new one (CredentialCreate), and the resident accepts it (CredentialAccept).',
      ]);

      const resident = await studio.device('resident');
      const address = await studio.createWallet(resident);
      await studio.fund(address);

      // Ensure the mock register issuer is funded before filming so the first click succeeds without 503 issuer_opening.
      await studio.off(async () => {
        const res = await fetch(`${studio.base}/api/authority`);
        const info = v.parse(v.object({ issuer: v.nullable(v.string()) }), await res.json());

        if (!info.issuer) {
          throw new Error('/api/authority returned no issuer; start with VERIFY_RELIEF=1');
        }

        const client = createRpcClient({ url: RPC_URL });
        const acct = await client
          .request('account_info', { account: info.issuer, ledger_index: 'validated' })
          .catch(() => null);

        if (!acct) {
          await studio.fund(info.issuer);
        }
      });

      // Binds the document to an earlier wallet first, so every take films the register's CredentialDelete: a fresh
      // instance's database has no binding for it.
      await studio.off(async () => {
        const earlier = await studio.device('earlier-wallet');
        await studio.fund(await studio.createWallet(earlier));
        await earlier.page
          .getByRole('combobox', { name: 'Identity document' })
          .selectOption(RESIDENCE_DOC);
        await earlier.page.getByLabel('PIN or password').fill(RESIDENCE_PIN);
        await earlier.page.getByRole('button', { name: 'Verify residence' }).click();
        await earlier.page.getByText(/Verified resident of/).waitFor({ timeout: 120_000 });
      });

      await studio.show(resident, '/wallet', 1);
      const docSelect = resident.page.getByRole('combobox', { name: 'Identity document' });
      await studio.off(() => docSelect.waitFor());
      await docSelect.scrollIntoViewIfNeeded();
      await studio.hold(1);
      await docSelect.selectOption(RESIDENCE_DOC);
      await studio.hold(0.5);

      await studio.fill(resident.page.getByLabel('PIN or password'), RESIDENCE_PIN, 0.5);

      const authorityResponsePromise = resident.page.waitForResponse(
        (res) =>
          res.url().includes('/api/authority') &&
          res.request().method() === 'POST' &&
          res.status() === 200,
        { timeout: 120_000 },
      );

      await studio.click(resident.page.getByRole('button', { name: 'Verify residence' }), 0.5);

      // The register's transactions: CredentialCreate, after a CredentialDelete when this document was bound to an
      // earlier wallet in this instance's database.
      const registerHashes = await studio.off(async () => {
        const body = v.parse(
          v.object({ hashes: v.array(v.string()) }),
          await (await authorityResponsePromise).json(),
        );
        // The page sends CredentialAccept from the wallet, then shows the verified residence.
        await resident.page.getByText(/Verified resident of/).waitFor({ timeout: 120_000 });

        return body.hashes;
      });

      // The same view, not reloaded: "On the ledger" reads the account again once the residence is accepted.
      await resident.page
        .locator('main li.badge', { hasText: 'Credentials' })
        .waitFor({ timeout: 60_000 });
      await resident.page.getByText(/Verified resident of/).scrollIntoViewIfNeeded();
      await studio.hold(4);

      const acceptHash = await studio.off(() => studio.newestTx(address, 'CredentialAccept'));

      for (const hash of registerHashes) {
        const { TransactionType } = await studio.off(() => studio.ledgerTx(hash));
        await studio.explorer(resident, hash, `the mock resident register's ${TransactionType}`);
      }

      await studio.explorer(
        resident,
        acceptHash,
        'resident passkey wallet accepted ECO_JUMIN (CredentialAccept)',
      );
    },
  },

  {
    name: 'relief-credential',
    title:
      'XLS-70 eligibility credential on /relief, 2 of 3 signatures (CredentialCreate + CredentialAccept)',
    run: async (studio) => {
      const { household, step } = await studio.off(pickCredentialTarget);
      console.log(`  step ${step} for ${household.id} (${household.wallet})`);
      await studio.card('XLS-70 eligibility credential, 2 of 3 signatures', [
        'Staff member 1 asks the mock municipality to issue a household’s eligibility credential (ECO_RISAI).',
        'Its account needs 2 of 3 keys: a second staff member approves, and only then does CredentialCreate go out.',
      ]);

      const staff1 = await studio.device('staff 1');
      await studio.signIn(staff1, ADMIN.email, ADMIN.password);
      await ensureSecondStaff(studio, staff1);
      await studio.show(staff1, '/relief');
      const picker = staff1.page.locator(`main select:has(option[value="${household.id}"])`);
      await picker.scrollIntoViewIfNeeded();
      await picker.selectOption(household.id);
      await studio.hold(1);

      const asked = staff1.page.waitForResponse(
        (res) => res.url().includes('/api/relief-ledger') && res.request().method() === 'POST',
        { timeout: 120_000 },
      );
      await studio.click(
        staff1.page.getByRole('button', { name: new RegExp(`^${step}\\. `) }),
        0.5,
      );
      const { pending } = await studio.off(async () =>
        v.parse(
          v.object({ pending: v.optional(v.object({ txHash: v.string() })) }),
          await (await asked).json(),
        ),
      );

      if (!pending) {
        throw new Error(`step ${step} for ${household.id} did not ask for a second signature`);
      }

      // The request this take made, by its hash: an earlier failed take may have left another one open.
      const request = (page: Page) =>
        page.locator('main section li').filter({ hasText: pending.txHash });
      await studio.off(() => request(staff1.page).waitFor({ timeout: 60_000 }));
      await request(staff1.page).scrollIntoViewIfNeeded();
      await studio.hold(3);

      await studio.card('A second staff member approves', [
        `Signed in as ${STAFF2.email}, a different staff account.`,
        'Approving adds the second signature and sends CredentialCreate; the household then accepts it (CredentialAccept).',
      ]);

      const staff2 = await studio.device('staff 2');
      await studio.signIn(staff2, STAFF2.email, STAFF2.password);
      await studio.show(staff2, '/relief');
      await studio.off(() => request(staff2.page).waitFor({ timeout: 60_000 }));
      await request(staff2.page).scrollIntoViewIfNeeded();
      await studio.hold(1.5);
      await studio.click(request(staff2.page).getByRole('button', { name: 'Approve and send' }));
      const links = staff2.page.locator('main a.link-success');
      await studio.off(() => links.first().waitFor({ timeout: 120_000 }));
      await links.first().scrollIntoViewIfNeeded();
      await studio.hold(3);

      for (const hash of await links.allInnerTexts()) {
        const { TransactionType } = await studio.off(() => studio.ledgerTx(hash.trim()));
        await studio.explorer(
          staff2,
          hash.trim(),
          `${TransactionType} of ${household.id}'s eligibility credential (step ${step})`,
        );
      }
    },
  },

  {
    name: 'relief-escrow',
    title: 'Set up multi-layer RLUSD escrows on /relief (EscrowCreate per donor layer)',
    run: async (studio) => {
      await studio.card('Multi-layer RLUSD TokenEscrow setup', [
        'Staff sets up statutory relief escrows for Sumida household model A.',
        'Each eligible donor layer locks its share on the ledger with its own CancelAfter deadline.',
      ]);

      const staff = await studio.device('staff');
      await studio.signIn(staff, ADMIN.email, ADMIN.password);
      await studio.off(() => clearOpenEscrows(studio.base, staff, PRIMARY_HOUSEHOLD));

      await studio.show(staff, '/relief');
      const picker = staff.page.locator(`main select:has(option[value="${PRIMARY_HOUSEHOLD}"])`);
      await picker.waitFor();
      await picker.scrollIntoViewIfNeeded();
      await picker.selectOption(PRIMARY_HOUSEHOLD);
      await studio.hold(0.8);

      const payAgain = staff.page.getByRole('checkbox', { name: /Pay again/ });
      await studio.click(payAgain, 0.5);
      await studio.click(staff.page.getByRole('button', { name: /^2\. / }), 0.5);

      const links = staff.page.locator('main a.link-success');
      await studio.off(() => links.first().waitFor({ timeout: 120_000 }));
      await links.first().scrollIntoViewIfNeeded();
      await studio.hold(2);

      const hashes = (await links.allInnerTexts()).map((text) => text.trim()).filter(Boolean);

      if (hashes.length === 0) {
        throw new Error('2. Set up multi-layer RLUSD escrows produced no EscrowCreate hashes');
      }

      await studio.off(() =>
        until(
          `${hashes.length} escrows visible on /api/relief-ledger`,
          async () => {
            const open = await openGrantsFor(studio.base, PRIMARY_HOUSEHOLD);
            const set = new Set(open.map((grant) => grant.createHash.toUpperCase()));

            return hashes.every((hash) => set.has(hash.toUpperCase()));
          },
          90,
        ),
      );

      // The new escrows in the monitor, each counting down to its own CancelAfter.
      const firstRow = staff.page.locator(`main #monitor tr:has(a[href*="${hashes[0]}"])`);
      await studio.off(() => firstRow.waitFor({ timeout: 60_000 }));
      await firstRow.scrollIntoViewIfNeeded();
      await studio.hold(4);

      for (const [index, hash] of hashes.entries()) {
        await studio.explorer(
          staff,
          hash,
          `donor layer ${index + 1} RLUSD EscrowCreate for ${PRIMARY_HOUSEHOLD}`,
        );
      }
    },
  },

  {
    name: 'relief-return',
    title: 'Expired relief escrow returned to its donor from a visitor’s wallet (EscrowCancel)',
    run: async (studio) => {
      await studio.card('An expired relief escrow goes back to its donor', [
        'After CancelAfter the ledger refuses every claim and lets anyone send the RLUSD back to its donor.',
        'A visitor’s passkey wallet presses “Return it with my wallet”, which sends EscrowCancel.',
      ]);

      const visitor = await studio.device('visitor');
      const grant = await studio.off(async () => {
        await studio.fund(await studio.createWallet(visitor));
        // An escrow the keeper will not take first: it returns them from 60 s after CancelAfter.
        const now = Date.now() / 1000;
        const due = (await readGrants(studio.base))
          .filter(
            (item) =>
              (item.status === 'escrowed' || item.status === 'expired_ready') &&
              item.cancelAfterUnix > now - 30 &&
              item.cancelAfterUnix < now + 300,
          )
          .sort((a, b) => a.cancelAfterUnix - b.cancelAfterUnix);
        let picked = due[0];

        if (!picked) {
          const staff = await studio.device('staff');
          await studio.signIn(staff, ADMIN.email, ADMIN.password);
          const created = await setupEscrowsOffCamera(
            studio.base,
            staff,
            FALLBACK_ESCROW_HOUSEHOLD,
          );
          picked = created.sort((a, b) => a.cancelAfterUnix - b.cancelAfterUnix)[0];
        }

        if (!picked) {
          throw new Error('no short escrow to return');
        }

        // The ledger's own clock must be past CancelAfter (before it, EscrowCancel is tecNO_PERMISSION).
        await sleep((picked.cancelAfterUnix + 20) * 1000 - Date.now());

        return picked;
      });
      const keeperHash = async () =>
        (await readGrants(studio.base)).find(
          (item) => item.createHash === grant.createHash && item.status === 'reclaimed',
        )?.settleHash;

      await studio.show(visitor, '/relief', 0.5);
      const row = visitor.page.locator(`main #monitor tr:has(a[href*="${grant.createHash}"])`);
      const returnButton = row.getByRole('button', { name: 'Return it with my wallet' });
      await studio.off(() => returnButton.waitFor({ timeout: 60_000 }));
      await row.scrollIntoViewIfNeeded();
      await studio.hold(2);
      await studio.click(returnButton, 0.5);
      const banner = visitor.page
        .locator('main #monitor')
        .getByRole('status')
        .or(visitor.page.locator('main #monitor').getByRole('alert'));
      await studio.off(() => banner.first().waitFor({ timeout: 90_000 }));
      await banner.first().scrollIntoViewIfNeeded();
      await studio.hold(3);
      const link = banner.first().locator('a[href*="/transactions/"]');

      if ((await link.count()) > 0) {
        await studio.explorer(
          visitor,
          (await link.innerText()).trim(),
          'the visitor’s passkey wallet returned the expired escrow to its donor',
        );

        return;
      }

      // Production's keeper (crons/relief.ts) got there first: the banner says so, and its EscrowCancel is filmed.
      const hash = await studio.off(keeperHash);

      if (!hash) {
        throw new Error(
          `the visitor's return did not go through: ${await banner.first().innerText()}`,
        );
      }

      console.log(`  the keeper returned ${grant.createHash} first: ${hash}`);
      await studio.explorer(visitor, hash, 'the keeper returned the expired escrow first');
    },
  },

  {
    name: 'relief-refusal-claim',
    title:
      'Unauthorized claim refused (tecNO_PERMISSION), then accredited proxy claims (tesSUCCESS)',
    run: async (studio) => {
      await studio.card('DepositAuth refusal + accredited proxy claim', [
        '1. A wallet without ECO_DAIRI sends EscrowFinish with the real claim code -> tecNO_PERMISSION.',
        '2. The accredited proxy (with ECO_DAIRI) claims the same escrow -> tesSUCCESS.',
      ]);

      const staff = await studio.device('staff');
      await studio.signIn(staff, ADMIN.email, ADMIN.password);

      const { fulfillment, grant } = await studio.off(async () => {
        // The refusal and the proxy claim take about two minutes off and on camera: the national share (180 s) fits.
        const now = Date.now() / 1000;
        let open = (await openGrantsFor(studio.base, PRIMARY_HOUSEHOLD)).filter(
          (item) => item.status === 'escrowed' && item.cancelAfterUnix > now + 120,
        );

        if (open.length === 0) {
          open = await setupEscrowsOffCamera(studio.base, staff, PRIMARY_HOUSEHOLD);
        }

        const picked = open.find((item) => item.donorId === 'national') ?? open[0];

        if (!picked) {
          throw new Error(`no open escrowed grant for ${PRIMARY_HOUSEHOLD}`);
        }

        const code = await fetchClaimCode(studio.base, staff, picked.createHash);

        return { fulfillment: code, grant: picked };
      });

      // The escrow both claims go for: the household's row, still locked.
      await studio.show(staff, '/relief', 0.5);
      const row = staff.page
        .locator('main #monitor tr')
        .filter({ has: staff.page.locator(`a[href*="${grant.createHash}"]`) });
      await studio.off(() => row.waitFor({ timeout: 60_000 }));
      await row.scrollIntoViewIfNeeded();
      await studio.hold(3);

      // Part 1: a stranger without ECO_DAIRI sends EscrowFinish with the real claim code. The app never sends such a
      // claim, so it is signed here, by a new faucet-funded key.
      const { hash: refusalHash, stranger } = await studio.off(async () => {
        const client = createRpcClient({ url: RPC_URL });
        const keypair = keypairFromEntropy(crypto.getRandomValues(new Uint8Array(16)), 'ed25519');
        await studio.fund(keypair.address);

        const tx = await autofill(client, buildClaimTx(grant, keypair.address, fulfillment));
        const sent = await submitAndWait(client, signTransaction(keypair, tx).tx_blob);

        return { hash: sent.hash, stranger: keypair.address };
      });

      console.log(`  stranger ${stranger} refused on ${grant.createHash}: ${refusalHash}`);
      await studio.explorer(
        staff,
        refusalHash,
        'unauthorized wallet without ECO_DAIRI refused by DepositAuth',
        'tecNO_PERMISSION',
        6,
      );

      // Part 2: Accredited proxy claims the same escrow on /relief -> tesSUCCESS.
      await studio.card('Accredited proxy claims the same escrow', [
        'The household preauthorized holders of the municipality’s ECO_DAIRI credential.',
        'Claiming via proxy sends EscrowFinish with CredentialIDs -> tesSUCCESS.',
      ]);
      studio.film(staff.page);
      await row.scrollIntoViewIfNeeded();
      await studio.hold(1);
      // This browser holds no claim code for an escrow made elsewhere; the server works it out again.
      await studio.click(row.getByRole('button', { name: 'Fetch the claim code' }), 0.5);
      await studio.click(row.getByRole('button', { name: /Claim via proxy/ }), 0.5);

      const claimHash = await studio.off(async () => {
        let settledHash = '';
        await until(
          `EscrowFinish for ${grant.createHash}`,
          async () => {
            const current = (await readGrants(studio.base)).find(
              (item) => item.createHash.toUpperCase() === grant.createHash.toUpperCase(),
            );

            if (current?.status === 'claimed' && current.settleHash) {
              settledHash = current.settleHash;

              return true;
            }

            return false;
          },
          90,
        );

        return settledHash;
      });

      // The row leaves the open table once claimed; the steps card names the EscrowFinish and the household it paid.
      const confirmed = staff.page.getByText(/^EscrowFinish \(claim confirmed/);
      await studio.off(() => confirmed.waitFor({ timeout: 60_000 }));
      await confirmed.scrollIntoViewIfNeeded();
      await studio.hold(3);
      await studio.explorer(
        staff,
        claimHash,
        'accredited proxy claimed RLUSD escrow with ECO_DAIRI',
        'tesSUCCESS',
        6,
      );
    },
  },

  {
    name: 'relief-offline-claim',
    title:
      'Offline-signed proxy claim with Ticket, relayed on /receive (TicketCreate + EscrowFinish)',
    run: async (studio) => {
      // Before anything is filmed: a full issuer refuses the take's proxy (proxy_limit).
      const places = await proxyPlaces();

      if (places.full && process.env.TX_REVOKE_HELPER_PROXIES !== '1') {
        const helpers = places.helpers
          .map((helper) => `${helper.Subject} (${hoursLeft(helper.Expiration)})`)
          .join(', ');

        throw new Error(
          `${RELIEF_ISSUER} already has ${MAX_PROXIES} ECO_DAIRI in force, so a new proxy is refused (proxy_limit). Helpers: ${helpers}. Wait for one to end, or set TX_REVOKE_HELPER_PROXIES=1 to delete the soonest-ending helper's credential on the shared testnet issuer.`,
        );
      }

      await studio.card('Offline-signed relief claim + relay', [
        'A field proxy accepts ECO_DAIRI, reserves Tickets on /pay, and saves a claim code on /proxy.',
        'With no signal, the proxy signs EscrowFinish using a Ticket; an online device relays it on /receive.',
      ]);

      const household = MOCK_HOUSEHOLDS.find((entry) => entry.id === PRIMARY_HOUSEHOLD);

      if (!household) {
        throw new Error(`${PRIMARY_HOUSEHOLD} not found in MOCK_HOUSEHOLDS`);
      }

      const staff1 = await studio.device('staff-1');
      const staff2 = await studio.device('staff-2');
      const proxy = await studio.device('proxy');

      // The municipality issues ECO_DAIRI to this proxy wallet: one staff member asks, a second approves (2 of 3).
      const { createHash, proxyAddr } = await studio.off(async () => {
        await studio.signIn(staff1, ADMIN.email, ADMIN.password);
        await ensureSecondStaff(studio, staff1);
        await studio.signIn(staff2, STAFF2.email, STAFF2.password);

        if (places.full) {
          const [helper] = places.helpers;

          if (!helper) {
            throw new Error(`${RELIEF_ISSUER} is full with no helper proxy to revoke`);
          }

          await revokeHelperProxy(studio, staff1, staff2, helper);
        }

        const address = await studio.createWallet(proxy);
        await studio.fund(address);
        const asked = await staff1.page.request.post(`${studio.base}/api/relief-ledger`, {
          data: { action: 'credential', householdId: PRIMARY_HOUSEHOLD, proxy: address },
        });

        if (!asked.ok()) {
          throw new Error(`asking for ECO_DAIRI: HTTP ${asked.status()} ${await asked.text()}`);
        }

        const { pending } = v.parse(
          v.object({ pending: v.optional(v.object({ id: v.string() })) }),
          await asked.json(),
        );

        if (!pending) {
          throw new Error('ECO_DAIRI did not wait for a second signature');
        }

        const hashes = await approveCosign(studio, staff2, pending.id, 'ECO_DAIRI');

        return { createHash: hashes[0] ?? '', proxyAddr: address };
      });
      await studio.explorer(
        proxy,
        createHash,
        'the municipality issued ECO_DAIRI to the proxy wallet (2 of 3 signatures)',
      );

      // Proxy accepts ECO_DAIRI on /wallet.
      await studio.show(proxy, '/wallet', 1);
      const acceptBtn = proxy.page.getByRole('button', { name: 'Accept the known ones' });
      await studio.off(() => acceptBtn.waitFor({ timeout: 90_000 }));
      await studio.click(acceptBtn, 0.5);
      await studio.off(() => acceptBtn.waitFor({ state: 'detached', timeout: 90_000 }));
      await studio.hold(1);

      const acceptHash = await studio.off(() => studio.newestTx(proxyAddr, 'CredentialAccept'));
      await studio.explorer(proxy, acceptHash, 'proxy accepted ECO_DAIRI credential');

      // Proxy reserves Tickets on /pay for offline signing.
      await studio.show(proxy, '/pay', 1);
      const addTickets = proxy.page.getByRole('button', { name: /Add \d+ payments/ });
      await studio.click(addTickets, 0.5);
      const ticketStat = proxy.page.locator('.stat', {
        hasText: 'Payments you can make without signal',
      });
      await studio.off(() => ticketStat.getByText(/^[1-9]\d*$/).waitFor({ timeout: 90_000 }));
      await ticketStat.scrollIntoViewIfNeeded();
      await studio.hold(1.5);

      const ticketHash = await studio.off(() => studio.newestTx(proxyAddr, 'TicketCreate'));
      await studio.explorer(proxy, ticketHash, 'proxy reserved Tickets for offline signing');

      // Create fresh escrows on hh-sato now so the national (180s) escrow has full time for offline sign + relay.
      const { fulfillment, grant } = await studio.off(async () => {
        const created = await setupEscrowsOffCamera(studio.base, staff1, PRIMARY_HOUSEHOLD);
        const picked =
          created.find((item) => item.donorId === 'national') ??
          created.sort((a, b) => b.cancelAfterUnix - a.cancelAfterUnix)[0];

        if (!picked) {
          throw new Error('no fresh escrow created for offline claim');
        }

        const code = await fetchClaimCode(studio.base, staff1, picked.createHash);

        return { fulfillment: code, grant: picked };
      });

      await studio.show(proxy, '/proxy', 1);
      await studio.fill(proxy.page.getByLabel('Household address'), household.wallet, 0.4);
      await studio.fill(proxy.page.getByLabel('Claim code'), fulfillment, 0.4);
      await studio.click(proxy.page.getByRole('button', { name: 'Save for offline use' }), 1);

      const signBtn = proxy.page.getByRole('button', { name: 'Sign and show QR' });
      await signBtn.waitFor({ timeout: 60_000 });
      await signBtn.scrollIntoViewIfNeeded();
      await studio.hold(1);

      // The proxy stays offline from here on: back online, its own outbox would send the claim before the relay does.
      await proxy.context.setOffline(true);
      await studio.click(signBtn, 0.5);
      const qr = proxy.page.getByRole('img', { name: 'Signed relief claim QR code' });
      await qr.waitFor({ timeout: 60_000 });
      await qr.scrollIntoViewIfNeeded();
      await studio.hold(3);

      const outbox = (await proxy.page.evaluate(() => localStorage.getItem('eco:outbox'))) ?? '';
      const signedBlob = [...outbox.matchAll(/"blob":"([0-9A-Fa-f]+)"/g)].at(-1)?.[1] ?? '';

      if (!signedBlob) {
        throw new Error('signed offline claim blob missing from eco:outbox');
      }

      // Online relay device pastes the signed blob on /receive and submits it to the ledger.
      await studio.card('Online device relays the offline-signed claim', [
        'A second device with signal opens /receive and pastes the QR payload.',
        'It relays the proxy’s signed EscrowFinish without changing it.',
      ]);

      // Made only now: a device idle for minutes records its first frame late, and the take then lost its /receive part.
      const relay = await studio.device('relay');
      await studio.createWallet(relay);
      await studio.show(relay, '/receive', 1);
      // Pasted, as the QR's text would be: typed out, hundreds of hex digits would fill the take.
      await relay.page.getByLabel('Paste a code').fill(signedBlob);
      await studio.hold(1);
      await studio.click(relay.page.getByRole('button', { exact: true, name: 'Read' }), 1);
      await relay.page.getByText('Relief claim to relay').first().waitFor({ timeout: 60_000 });
      await studio.hold(2);

      const relayHash = await studio.off(async () => {
        let settledHash = '';
        await until(
          `relayed EscrowFinish for ${grant.createHash}`,
          async () => {
            const current = (await readGrants(studio.base)).find(
              (item) => item.createHash.toUpperCase() === grant.createHash.toUpperCase(),
            );

            if (current?.status === 'claimed' && current.settleHash) {
              settledHash = current.settleHash;

              return true;
            }

            return false;
          },
          90,
        );

        return settledHash;
      });

      await studio.hold(1.5);
      await studio.explorer(
        relay,
        relayHash,
        'relayed offline-signed EscrowFinish (using Ticket + ECO_DAIRI)',
      );
    },
  },
];
