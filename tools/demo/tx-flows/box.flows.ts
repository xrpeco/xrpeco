import { readFileSync } from 'node:fs';
import { autofill, createRpcClient, submitAndWait } from 'xrp-dev/client';
import type { TxJson } from 'xrp-dev/codec';
import { Wallet } from 'xrp-dev/wallet';
import { users } from '../../../db/demo/data.ts';
import { withMeaning } from '../../../src/xrpl/meaning.ts';
import { type Device, type Flow, indexBoxLedger, runCron, type Studio } from './studio.ts';

const BOX = 'miyagi-shelter';
const DOMAIN = 'example.org';
const RPC = 'https://s.altnet.rippletest.net:51234';
const CLIO = 'https://clio.altnet.rippletest.net:51234';
const MIN_BOX_DROPS = 5_000_000n;
const RLUSD_HEX = '524C555344000000000000000000000000000000';
const ECO_SENBAZURU_HEX = '45434F5F53454E42415A555255';

const ORGANIZER = users.find((user) => user.email === 'organizer@xrp.eco');

if (!ORGANIZER) {
  throw new Error('organizer@xrp.eco missing from db/demo/data.ts');
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

type RpcParams = Record<string, boolean | number | string>;

const rpc = async <T>(method: string, params: RpcParams, url = RPC): Promise<T> => {
  const reply = await fetch(url, {
    body: JSON.stringify({ method, params: [params] }),
    headers: { 'content-type': 'application/json' },
    method: 'POST',
  });
  const body = (await reply.json()) as { result: T };

  return body.result;
};

type LedgerTxFields = {
  Account?: string;
  Amount?: string | { currency?: string; issuer?: string; value?: string };
  Authorize?: string;
  CredentialType?: string;
  DIDDocument?: string;
  Delegate?: string;
  Destination?: string;
  Domain?: string;
  Issuer?: string;
  LimitAmount?: { currency?: string; issuer?: string; value?: string };
  Permissions?: Array<{ Permission?: { PermissionValue?: string } }>;
  Subject?: string;
  TransactionType?: string;
  URI?: string;
  hash?: string;
  meta?: {
    TransactionResult?: string;
    delivered_amount?: string | { currency?: string; issuer?: string; value?: string };
  };
  validated?: boolean;
};

type AccountTxEntry = {
  hash?: string;
  meta?: {
    TransactionResult?: string;
    delivered_amount?: string | { currency?: string; issuer?: string; value?: string };
  };
  tx_json?: LedgerTxFields;
  validated?: boolean;
};

const seedFor = (name: string): string => {
  const keys = JSON.parse(readFileSync('.void/seed-wallets.json', 'utf8')) as {
    wallets?: Record<string, string>;
  };
  const seed = keys.wallets?.[name];

  if (!seed) {
    throw new Error(`no seed for ${name} in .void/seed-wallets.json`);
  }

  return seed;
};

const hexOf = (text: string) => Buffer.from(text, 'utf8').toString('hex').toUpperCase();
const utf8OfHex = (hex: string) => Buffer.from(hex, 'hex').toString('utf8');

// Restores a seed wallet behind the device's virtual passkey off-camera so the seed is never filmed.
const importSeedWallet = (studio: Studio, device: Device, seed: string) =>
  studio.off(async () => {
    const { page } = device;
    await studio.open(page, '/wallet');
    await page.getByRole('radio', { name: 'Restore from a backup (new or lost phone)' }).check();
    await page.locator('#backup-text').fill(seed);
    await page.getByRole('button', { name: 'Restore wallet' }).click();
    await page.getByRole('button', { name: /Show backup/ }).waitFor({ timeout: 60_000 });
    const stored = await page.evaluate(() => localStorage.getItem('eco:wallet'));

    if (!stored) {
      throw new Error('no wallet in storage after restore');
    }

    // SAFETY: the wallet record the app writes (src/xrpl/walletStore.ts, `eco:wallet`) always carries `address`.
    const { address } = JSON.parse(stored) as { address: string };

    return address;
  });

const ensureBoxBalance = async (studio: Studio, address: string) => {
  const balance = await studio.off(async () => {
    const info = await rpc<{ account_data?: { Balance?: string } }>('account_info', {
      account: address,
      ledger_index: 'validated',
    }).catch(() => ({ account_data: undefined }));

    return BigInt(info.account_data?.Balance ?? '0');
  });

  if (balance < MIN_BOX_DROPS) {
    await studio.fund(address);
  }
};

const accountHashes = async (account: string): Promise<Set<string>> => {
  const reply = await rpc<{ transactions?: Array<AccountTxEntry> }>('account_tx', {
    account,
    api_version: 2,
    forward: false,
    limit: 30,
  }).catch(() => ({ transactions: [] }));

  return new Set(
    (reply.transactions ?? [])
      .map((entry) => entry.hash ?? entry.tx_json?.hash)
      .filter((hash): hash is string => Boolean(hash)),
  );
};

// Waits briefly for Clio to index `hash` too so the app's Clio-backed reads see fresh state on the next page.
const waitClio = async (hash: string) => {
  for (let tries = 0; tries < 20; tries++) {
    const tx = await rpc<{ validated?: boolean }>('tx', { transaction: hash }, CLIO).catch(
      () => undefined,
    );

    if (tx?.validated) {
      return;
    }

    await sleep(1500);
  }
};

const nextAccountTx = async (
  account: string,
  type: string,
  before: ReadonlySet<string>,
  match?: (tx: LedgerTxFields) => boolean,
): Promise<{ hash: string; tx: LedgerTxFields }> => {
  for (let tries = 0; tries < 40; tries++) {
    const reply = await rpc<{ transactions?: Array<AccountTxEntry> }>('account_tx', {
      account,
      api_version: 2,
      forward: false,
      limit: 20,
    }).catch(() => ({ transactions: [] }));

    const found = reply.transactions?.find((entry) => {
      const hash = entry.hash ?? entry.tx_json?.hash;
      const tx = entry.tx_json;

      return (
        Boolean(entry.validated) &&
        hash !== undefined &&
        !before.has(hash) &&
        tx?.TransactionType === type &&
        (!match || match(tx))
      );
    });

    const hash = found?.hash ?? found?.tx_json?.hash;

    if (hash && found?.tx_json) {
      await waitClio(hash);

      return { hash, tx: found.tx_json };
    }

    await sleep(2500);
  }

  throw new Error(`no new validated ${type} on ${account}`);
};

const readFullTx = async (hash: string): Promise<LedgerTxFields> => {
  for (let tries = 0; tries < 30; tries++) {
    for (const url of [RPC, CLIO]) {
      const tx = await rpc<LedgerTxFields>('tx', { transaction: hash }, url).catch(() => undefined);

      if (tx?.validated && tx.meta) {
        return tx;
      }
    }

    await sleep(2000);
  }

  throw new Error(`could not read validated tx ${hash}`);
};

const submitAs = async (wallet: Wallet, tx: Omit<TxJson, 'Account'>) => {
  const client = createRpcClient({ url: RPC });
  const filled = await autofill(client, withMeaning({ Account: wallet.address, ...tx }));
  const result = await submitAndWait(client, wallet.sign(filled).tx_blob);

  if (result.transaction_result !== 'tesSUCCESS') {
    throw new Error(`${String(tx.TransactionType)} failed: ${result.transaction_result}`);
  }

  await waitClio(result.hash);

  return result.hash;
};

// Signs and submits as the box from its seed, off camera: the payout (no app page sends one) and the resets below.
const signAsBox = async (tx: Omit<TxJson, 'Account'>) => {
  const wallet = Wallet.fromSeed(seedFor(BOX));

  try {
    return await submitAs(wallet, tx);
  } finally {
    wallet.destroy();
  }
};

// A 1 XRP gift to the box from a fresh faucet wallet, off camera: the crane counts the box's donors from the index.
const giveToBox = async (studio: Studio, boxAddress: string) => {
  const wallet = Wallet.fromEntropy(crypto.getRandomValues(new Uint8Array(16)));

  try {
    await studio.fund(wallet.address);
    await submitAs(wallet, {
      Amount: '1000000',
      Destination: boxAddress,
      TransactionType: 'Payment',
    });
  } finally {
    wallet.destroy();
  }
};

// Puts the box back where a first-time organizer starts, so a flow films the same story on every run: no domain, no
// DID, no RLUSD trust line. All cost the box nothing to undo (the line holds no RLUSD unless a donor gave some).
const resetBox = async (account: string, what: 'did' | 'domain' | 'rlusd') => {
  if (what === 'did') {
    const objects = await rpc<{ account_objects?: Array<unknown> }>('account_objects', {
      account,
      ledger_index: 'validated',
      type: 'did',
    });

    if ((objects.account_objects ?? []).length > 0) {
      await signAsBox({ TransactionType: 'DIDDelete' });
    }

    return;
  }

  if (what === 'domain') {
    const info = await rpc<{ account_data?: { Domain?: string } }>('account_info', {
      account,
      ledger_index: 'validated',
    });

    // An empty Domain removes the field: https://xrpl.org/docs/references/protocol/transactions/types/accountset
    if (info.account_data?.Domain) {
      await signAsBox({ Domain: '', TransactionType: 'AccountSet' });
    }

    return;
  }

  const lines = await rpc<{
    lines?: Array<{ account: string; balance: string; currency: string }>;
  }>('account_lines', { account, ledger_index: 'validated' });
  const line = lines.lines?.find((entry) => entry.currency === RLUSD_HEX);

  if (line) {
    assert(
      Number(line.balance) === 0,
      `the box holds ${line.balance} RLUSD; its line cannot close`,
    );
    await signAsBox({
      // A line is deleted only once it is back to its default state; for this box that includes NoRipple (tfSetNoRipple).
      Flags: 0x2_00_00,
      LimitAmount: { currency: RLUSD_HEX, issuer: line.account, value: '0' },
      TransactionType: 'TrustSet',
    });
  }
};

function assert(ok: unknown, message: string): asserts ok {
  if (!ok) {
    throw new Error(message);
  }
}

const accountExists = async (account: string) =>
  (await rpc<{ account_data?: unknown }>('account_info', { account, ledger_index: 'validated' }))
    .account_data !== undefined;

// A fresh copy's verifier has no account yet: the verifier sweep funds it from the faucet on testnet, but only on minute
// 5 of the periodic cron (crons/periodic.ts), so the take fires that minute once.
const openVerifier = async (base: string, verifier: string) => {
  if (await accountExists(verifier)) {
    return;
  }

  await runCron(base, '*/5 * * * *', 300_000);

  for (let tries = 0; tries < 40; tries++) {
    if (await accountExists(verifier)) {
      return;
    }

    await sleep(3000);
  }

  throw new Error(`the verifier sweep did not open ${verifier}`);
};

type SenbazuruStatus = {
  credential: { accepted: boolean; link: string | null } | null;
  report: { donors: number; tx: string } | null;
  verifier: string | null;
};

const readSenbazuru = async (base: string): Promise<SenbazuruStatus> => {
  const response = await fetch(`${base}/api/senbazuru?campaign=${encodeURIComponent(BOX)}`);

  if (!response.ok) {
    throw new Error(`/api/senbazuru answered ${response.status}`);
  }

  return (await response.json()) as SenbazuruStatus;
};

export const flows: Array<Flow> = [
  {
    name: 'box-domain-did',
    title: 'Set box domain and DID on the ledger (AccountSet, DIDSet)',
    run: async (studio) => {
      await studio.card('Box domain and DID', [
        'On /c/miyagi-shelter, the box wallet sets its account domain (AccountSet)',
        'and publishes an XLS-40 DID document naming its page (DIDSet).',
      ]);

      const box = await studio.device('box');
      const boxAddr = await importSeedWallet(studio, box, seedFor(BOX));
      await ensureBoxBalance(studio, boxAddr);
      // The DID step pins the box's description through /api/ipfs, which answers 401 to a visitor.
      await studio.signIn(box, ORGANIZER.email, ORGANIZER.password);
      await studio.off(() => resetBox(boxAddr, 'domain'));
      await studio.off(() => resetBox(boxAddr, 'did'));
      await studio.show(box, `/c/${BOX}`);

      const beforeDomain = await studio.off(() => accountHashes(boxAddr));
      const domainInput = box.page.getByRole('textbox', {
        name: 'Your domain, e.g. example.org',
      });
      const setDomainBtn = box.page.getByRole('button', { exact: true, name: 'Set domain' });
      await studio.fill(domainInput, DOMAIN);
      await studio.click(setDomainBtn, 1);

      const domainTx = await studio.off(() =>
        nextAccountTx(
          boxAddr,
          'AccountSet',
          beforeDomain,
          (tx) => tx.Account === boxAddr && Boolean(tx.Domain),
        ),
      );
      assert(
        domainTx.tx.Domain?.toUpperCase() === hexOf(DOMAIN),
        `expected AccountSet Domain=${hexOf(DOMAIN)}, got ${String(domainTx.tx.Domain)}`,
      );
      await studio.hold(1);
      await studio.explorer(box, domainTx.hash, 'box sets its account domain (AccountSet)');

      const beforeDid = await studio.off(() => accountHashes(boxAddr));
      const didBtn = box.page.getByRole('button', {
        name: /Name this page in my account.s DID/,
      });
      await studio.click(didBtn, 1);

      const didBadge = box.page.getByText('This account names this page (DID)');
      await didBadge.waitFor({ timeout: 120_000 });
      await didBadge.scrollIntoViewIfNeeded();
      await studio.hold(2);

      const didTx = await studio.off(() =>
        nextAccountTx(
          boxAddr,
          'DIDSet',
          beforeDid,
          (tx) => tx.Account === boxAddr && Boolean(tx.DIDDocument),
        ),
      );
      const decodedDid = didTx.tx.DIDDocument ? utf8OfHex(didTx.tx.DIDDocument) : '';
      assert(
        decodedDid.includes('"type":"DonationBox"') && decodedDid.includes(`/c/${BOX}`),
        `unexpected DIDDocument: ${decodedDid}`,
      );
      await studio.explorer(box, didTx.hash, 'box names its page in its DID (DIDSet)');

      // Show the resulting badges in the header on the box page.
      await didBadge.scrollIntoViewIfNeeded();
      await studio.hold(2.5);
    },
  },
  {
    name: 'box-rlusd',
    title: 'Open the box RLUSD trust line so donors can give RLUSD (TrustSet)',
    run: async (studio) => {
      await studio.card('Open RLUSD on a donation box', [
        'Before a trust line is set, donors cannot pick RLUSD on /c/miyagi-shelter.',
        'The box opens its RLUSD trust line (TrustSet), and RLUSD becomes available to donors.',
      ]);

      const donor = await studio.device('donor');
      await studio.createWallet(donor);
      const box = await studio.device('box');
      const boxAddr = await importSeedWallet(studio, box, seedFor(BOX));
      await ensureBoxBalance(studio, boxAddr);
      await studio.off(() => resetBox(boxAddr, 'rlusd'));

      await studio.show(donor, `/c/${BOX}`);
      const donorRlusd = donor.page.getByRole('button', { exact: true, name: 'RLUSD' });
      await donorRlusd.waitFor({ timeout: 60_000 });
      await donor.page
        .getByText(
          'This box cannot receive RLUSD yet: its organizer has not opened an RLUSD trust line.',
        )
        .waitFor({ timeout: 60_000 });
      assert(await donorRlusd.isDisabled(), 'RLUSD was already enabled before TrustSet');
      await studio.hold(2);

      await studio.show(box, `/c/${BOX}`);
      const beforeTrust = await studio.off(() => accountHashes(boxAddr));
      const openRlusdBtn = box.page.getByRole('button', {
        exact: true,
        name: 'Also receive RLUSD',
      });
      await studio.click(openRlusdBtn, 1);
      await box.page.getByText(/This box also receives RLUSD/).waitFor({ timeout: 120_000 });
      await studio.hold(2);

      const trustTx = await studio.off(() =>
        nextAccountTx(
          boxAddr,
          'TrustSet',
          beforeTrust,
          (tx) => tx.Account === boxAddr && tx.LimitAmount?.currency === RLUSD_HEX,
        ),
      );
      assert(
        Number(trustTx.tx.LimitAmount?.value ?? '0') > 0,
        `expected positive RLUSD trust line limit, got ${JSON.stringify(trustTx.tx.LimitAmount)}`,
      );
      await studio.explorer(box, trustTx.hash, 'box opens RLUSD trust line (TrustSet)');

      await studio.show(donor, `/c/${BOX}`);
      const enabledRlusd = donor.page.getByRole('button', { exact: true, name: 'RLUSD' });
      await enabledRlusd.waitFor({ timeout: 60_000 });
      await studio.click(enabledRlusd, 2);
      assert(
        (await enabledRlusd.getAttribute('aria-pressed')) === 'true',
        'RLUSD button did not activate after clicking',
      );
      await donor.page
        .getByText('RLUSD gifts do not release a sponsor’s match.')
        .or(donor.page.getByText("RLUSD gifts do not release a sponsor's match."))
        .first()
        .waitFor({ timeout: 30_000 });
      await studio.hold(2);
    },
  },
  {
    name: 'delegate',
    title: 'Allow staff to pay from the box, pay on behalf, and revoke (DelegateSet, Payment)',
    run: async (studio) => {
      await studio.card('Delegate box payments to staff', [
        '1) Box grants Payment permission to a staff wallet (DelegateSet).',
        '2) Staff pays 1.5 XRP from the box account (Payment with Delegate).',
        '3) Box revokes the permission (DelegateSet with empty permissions).',
      ]);

      const staff = await studio.device('staff');
      const staffAddr = await studio.createWallet(staff);
      await studio.fund(staffAddr);

      const recipient = await studio.device('recipient');
      const recipientAddr = await studio.createWallet(recipient);

      const box = await studio.device('box');
      const boxAddr = await importSeedWallet(studio, box, seedFor(BOX));
      await ensureBoxBalance(studio, boxAddr);

      // 1. Grant Payment permission.
      await studio.show(box, `/c/${BOX}`);
      await studio.fill(box.page.getByRole('textbox', { name: 'Address to allow' }), staffAddr);
      await studio.click(box.page.getByRole('button', { exact: true, name: 'Allow payments' }), 1);

      const grantDialog = box.page.getByRole('dialog', {
        name: 'Let this person pay for you?',
      });
      await grantDialog.waitFor({ timeout: 30_000 });
      await studio.click(grantDialog.getByRole('button', { exact: true, name: 'Allow' }), 1);

      const allowedStatus = box.page.getByRole('status').filter({ hasText: 'Allowed.' });
      await allowedStatus.waitFor({ timeout: 120_000 });
      const grantHref = await allowedStatus
        .getByRole('link', { name: 'View on the ledger' })
        .getAttribute('href');
      const grantHash = grantHref?.split('/').pop() ?? '';
      assert(grantHash.length === 64, `missing DelegateSet grant hash from href ${grantHref}`);

      const grantTx = await studio.off(async () => {
        const tx = await readFullTx(grantHash);
        await waitClio(grantHash);

        return tx;
      });
      assert(
        grantTx.TransactionType === 'DelegateSet' &&
          grantTx.Account === boxAddr &&
          grantTx.Authorize === staffAddr &&
          (grantTx.Permissions ?? []).some((p) => p.Permission?.PermissionValue === 'Payment'),
        `unexpected grant DelegateSet: ${JSON.stringify(grantTx)}`,
      );
      await studio.hold(1.5);
      await studio.explorer(box, grantHash, 'box allows staff to send payments (DelegateSet)');

      // 2. Staff pays from the box account.
      await studio.show(staff, `/c/${BOX}`);
      const payBtn = staff.page.getByRole('button', {
        exact: true,
        name: 'Pay from this account',
      });
      await payBtn.waitFor({ timeout: 60_000 });
      const staffForm = staff.page.locator('form', { has: payBtn });
      await studio.fill(staffForm.getByRole('textbox', { name: 'Pay to address' }), recipientAddr);
      await studio.fill(staffForm.getByRole('textbox', { name: 'Amount in XRP' }), '1.5');
      await studio.click(payBtn, 1);

      const paidStatus = staff.page.getByRole('status').filter({ hasText: 'Sent 1.5 XRP' });
      await paidStatus.waitFor({ timeout: 120_000 });
      const payHref = await paidStatus
        .getByRole('link', { name: 'View on the ledger' })
        .getAttribute('href');
      const payHash = payHref?.split('/').pop() ?? '';
      assert(payHash.length === 64, `missing delegated Payment hash from href ${payHref}`);

      const payTx = await studio.off(async () => {
        const tx = await readFullTx(payHash);
        await waitClio(payHash);

        return tx;
      });
      assert(
        payTx.TransactionType === 'Payment' &&
          payTx.Account === boxAddr &&
          payTx.Delegate === staffAddr &&
          payTx.Destination === recipientAddr,
        `unexpected delegated Payment: ${JSON.stringify(payTx)}`,
      );
      await studio.hold(1.5);
      await studio.explorer(staff, payHash, 'staff pays from the box on behalf (Payment)');
      await studio.show(recipient, '/wallet', 3);

      // 3. Box revokes permission.
      await studio.show(box, `/c/${BOX}`);
      const helperRow = box.page
        .getByRole('list', { name: 'Allowed helpers' })
        .locator('li', { hasText: staffAddr });
      await helperRow.waitFor({ timeout: 60_000 });
      await studio.click(helperRow.getByRole('button', { exact: true, name: 'Revoke' }), 1);

      const revokeDialog = box.page.getByRole('dialog', {
        name: 'Stop this person paying for you?',
      });
      await revokeDialog.waitFor({ timeout: 30_000 });
      await studio.click(revokeDialog.getByRole('button', { exact: true, name: 'Revoke' }), 1);

      const revokedStatus = box.page.getByRole('status').filter({ hasText: 'Revoked.' });
      await revokedStatus.waitFor({ timeout: 120_000 });
      const revokeHref = await revokedStatus
        .getByRole('link', { name: 'View on the ledger' })
        .getAttribute('href');
      const revokeHash = revokeHref?.split('/').pop() ?? '';
      assert(revokeHash.length === 64, `missing DelegateSet revoke hash from href ${revokeHref}`);

      const revokeTx = await studio.off(() => readFullTx(revokeHash));
      assert(
        revokeTx.TransactionType === 'DelegateSet' &&
          revokeTx.Account === boxAddr &&
          revokeTx.Authorize === staffAddr &&
          (revokeTx.Permissions ?? []).length === 0,
        `unexpected revoke DelegateSet: ${JSON.stringify(revokeTx)}`,
      );
      await studio.hold(1.5);
      await studio.explorer(box, revokeHash, 'box revokes staff permission (DelegateSet)');
    },
  },
  {
    name: 'payout-crane',
    title:
      'Payout, spending report, and thank-you crane (Payment, CredentialCreate, CredentialAccept)',
    run: async (studio) => {
      await studio.card('Payout, spending report, and thank-you crane', [
        '1) The box pays 1.5 XRP to a supplier (Payment). The app has no plain send page, so the script signs it with the box key; staff payments from the app are in the Delegate clip.',
        '2) Organizer posts a spending report citing that payout (off-ledger signature).',
        '3) Box receives the thank-you crane (CredentialCreate + CredentialAccept).',
      ]);

      const initialStatus = await studio.off(() => readSenbazuru(studio.base));
      if (!initialStatus.verifier) {
        throw new Error(
          'payout-crane requires XRPL_VERIFIER_SEED on the target server (/api/senbazuru returned verifier: null)',
        );
      }

      const verifier: string = initialStatus.verifier;
      await studio.off(() => openVerifier(studio.base, verifier));

      const supplier = await studio.device('supplier');
      const supplierAddr = await studio.createWallet(supplier);

      const box = await studio.device('box');
      const boxAddr = await importSeedWallet(studio, box, seedFor(BOX));
      await ensureBoxBalance(studio, boxAddr);
      await studio.signIn(box, ORGANIZER.email, ORGANIZER.password);
      // One gift first, indexed with the payout below, so the crane does not record zero donors.
      await studio.off(() => giveToBox(studio, boxAddr));

      // 1. Box pays out 1.5 XRP to the supplier wallet.
      const payoutHash = await studio.off(() =>
        signAsBox({ Amount: '1500000', Destination: supplierAddr, TransactionType: 'Payment' }),
      );

      const payoutTx = await studio.off(() => readFullTx(payoutHash));
      assert(
        payoutTx.TransactionType === 'Payment' &&
          payoutTx.Account === boxAddr &&
          payoutTx.Destination === supplierAddr &&
          payoutTx.meta?.delivered_amount === '1500000',
        `unexpected payout Payment: ${JSON.stringify(payoutTx)}`,
      );

      await studio.show(supplier, '/wallet', 2);
      await studio.explorer(box, payoutHash, 'box pays out to supplier (Payment)');

      // Index the payout into D1 so /api/senbazuru can verify it once the report cites it.
      await studio.off(() => indexBoxLedger(studio.base, boxAddr));

      // 2. Organizer posts a spending report citing the payout (no ledger tx).
      await studio.show(box, `/c/${BOX}`);
      const moneyTab = box.page.getByRole('radio', { name: 'Where the money went' });
      await studio.click(moneyTab, 1.5);

      const shortSupplier = supplierAddr.slice(0, 8);
      const payoutChoice = box.page.getByRole('checkbox', { name: new RegExp(shortSupplier) });
      await payoutChoice.waitFor({ timeout: 60_000 });
      const reportBody = `Purchased portable solar battery units from supplier ${shortSupplier} (1.5 XRP).`;
      await studio.fill(
        box.page.getByRole('textbox', { name: 'What the money was spent on' }),
        reportBody,
      );
      await studio.click(payoutChoice, 0.8);
      await studio.click(
        box.page.getByRole('button', { exact: true, name: 'Sign and post report' }),
        1.5,
      );
      await box.page.getByText(reportBody).waitFor({ timeout: 60_000 });
      await studio.hold(2);

      // Ensure D1 has indexed the gift and the payout, and /api/senbazuru now confirms the cited report.
      await studio.off(async () => {
        for (let tries = 0; tries < 5; tries++) {
          const current = await readSenbazuru(studio.base);

          if (current.report !== null && current.report.donors > 0) {
            return;
          }

          await indexBoxLedger(studio.base, boxAddr);
          await sleep(1500);
        }

        throw new Error('/api/senbazuru still has no report or zero donors after indexing');
      });

      // Reload /c/miyagi-shelter so SenbazuruBox re-reads /api/senbazuru (it only fetches on mount).
      await studio.show(box, `/c/${BOX}`);
      await studio.click(box.page.getByRole('radio', { name: 'Where the money went' }), 1.5);

      const verifierBefore = await studio.off(() => accountHashes(verifier));
      const boxBefore = await studio.off(() => accountHashes(boxAddr));

      // 3. Box requests and accepts the thank-you crane (CredentialCreate by verifier + CredentialAccept by box).
      const receiveCraneBtn = box.page.getByRole('button', {
        exact: true,
        name: 'Receive the thank-you crane',
      });
      await receiveCraneBtn.waitFor({ timeout: 60_000 });
      await studio.click(receiveCraneBtn, 1);

      // A substring of the held-crane sentence, which the UI words around it.
      const craneHeld = box.page.getByText('payout its report cites');
      await craneHeld.waitFor({ timeout: 120_000 });
      await craneHeld.scrollIntoViewIfNeeded();
      await studio.hold(2);

      const createTx = await studio.off(() =>
        nextAccountTx(
          verifier,
          'CredentialCreate',
          verifierBefore,
          (tx) =>
            tx.Account === verifier &&
            tx.Subject === boxAddr &&
            tx.CredentialType?.toUpperCase() === ECO_SENBAZURU_HEX,
        ),
      );
      const acceptTx = await studio.off(() =>
        nextAccountTx(
          boxAddr,
          'CredentialAccept',
          boxBefore,
          (tx) =>
            tx.Account === boxAddr &&
            tx.Issuer === verifier &&
            tx.CredentialType?.toUpperCase() === ECO_SENBAZURU_HEX,
        ),
      );

      await studio.explorer(
        box,
        createTx.hash,
        'verifier issues thank-you crane (CredentialCreate)',
      );
      await studio.explorer(box, acceptTx.hash, 'box accepts thank-you crane (CredentialAccept)');

      // Reload and show the persisted thank-you crane on the box page.
      await studio.show(box, `/c/${BOX}`);
      await studio.click(box.page.getByRole('radio', { name: 'Where the money went' }), 1.5);
      await craneHeld.waitFor({ timeout: 60_000 });
      await craneHeld.scrollIntoViewIfNeeded();
      await studio.hold(2.5);
    },
  },
];
