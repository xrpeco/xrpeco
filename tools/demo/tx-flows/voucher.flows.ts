import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Locator } from 'playwright';
import { users } from '../../../db/demo/data.ts';
import { qrText } from './offline.flows.ts';
import type { Device, Flow, Studio } from './studio.ts';

const BOX = 'osaka-foodbank';
const ORGANIZER = users.find((user) => user.email === 'organizer2@xrp.eco');

if (!ORGANIZER) {
  throw new Error('organizer2@xrp.eco is missing from db/demo/data.ts');
}

const RPC = 'https://s.altnet.rippletest.net:51234';
const CLIO = 'https://clio.altnet.rippletest.net:51234';
const MIN_BOX_DROPS = 5_000_000n;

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

type AccountTxEntry = {
  hash?: string;
  meta?: { TransactionResult?: string };
  tx_json?: {
    Account?: string;
    Destination?: string;
    Holder?: string;
    Subject?: string;
    TransactionType?: string;
    hash?: string;
  };
  validated?: boolean;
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

// Waits for a new validated transaction sent by `account` (never matching incoming faucet gifts or prior runs),
// then waits briefly for Clio to index it too so the app's WebSocket client reads fresh state on the next page.
const nextSentTx = async (
  account: string,
  type: string,
  before: ReadonlySet<string>,
  match?: { destination?: string; holder?: string; subject?: string },
): Promise<string> => {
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
        entry.validated &&
        hash !== undefined &&
        !before.has(hash) &&
        tx?.Account === account &&
        tx.TransactionType === type &&
        (!match?.destination || tx.Destination === match.destination) &&
        (!match?.holder || tx.Holder === match.holder) &&
        (!match?.subject || tx.Subject === match.subject)
      );
    });
    const hash = found?.hash ?? found?.tx_json?.hash;

    if (hash) {
      for (let clioTries = 0; clioTries < 12; clioTries++) {
        const seen = await rpc<{ validated?: boolean }>('tx', { transaction: hash }, CLIO).catch(
          () => undefined,
        );

        if (seen?.validated) {
          return hash;
        }

        await sleep(1000);
      }

      return hash;
    }

    await sleep(3000);
  }

  throw new Error(`no validated ${type} sent by ${account}`);
};

const readSeed = (name: string): string => {
  const path = resolve(process.cwd(), '.void', 'seed-wallets.json');

  if (!existsSync(path)) {
    throw new Error(`missing ${path}; run vp run demo:seed first`);
  }

  // SAFETY: .void/seed-wallets.json is written by db/demo/wallets.ts as `{ wallets: Record<string, string> }`.
  const data = JSON.parse(readFileSync(path, 'utf8')) as { wallets?: Record<string, string> };
  const seed = data.wallets?.[name];

  if (!seed) {
    throw new Error(`missing seed wallet "${name}" in ${path}`);
  }

  return seed;
};

// Imports a testnet seed wallet through the browser's passkey ceremony off camera so the seed is never filmed.
const importWallet = (studio: Studio, device: Device, seed: string) =>
  studio.off(async () => {
    const { page } = device;
    await studio.open(page, '/wallet');
    await page.getByRole('radio', { name: 'Restore from a backup (new or lost phone)' }).check();
    await page.locator('#backup-text').fill(seed);
    await page.getByRole('button', { name: 'Restore wallet' }).click();
    await page.getByRole('button', { name: /Show backup/ }).waitFor({ timeout: 90_000 });
    const stored = await page.evaluate(() => localStorage.getItem('eco:wallet'));

    if (!stored) {
      throw new Error('no wallet in storage after restore');
    }

    // SAFETY: the wallet record the app writes (src/xrpl/walletStore.ts, `eco:wallet`) always carries its address.
    const { address } = JSON.parse(stored) as { address: string };

    return address;
  });

const ensureBoxFunded = (studio: Studio, address: string) =>
  studio.off(async () => {
    const info = await rpc<{ account_data?: { Balance?: string } }>('account_info', {
      account: address,
      ledger_index: 'validated',
    }).catch(() => ({ account_data: undefined }));
    const balance = BigInt(info.account_data?.Balance ?? '0');

    if (balance < MIN_BOX_DROPS) {
      await studio.fund(address);
    }
  });

// Opens `path` off camera and reloads only if `ready` does not appear (handles Clio indexing lag), then films it.
const showReady = async (
  studio: Studio,
  device: Device,
  path: string,
  ready: Locator,
  seconds = 1.5,
) => {
  await studio.off(async () => {
    for (let tries = 0; tries < 5; tries++) {
      await studio.open(device.page, path);

      try {
        await ready.waitFor({ timeout: 30_000 });

        return;
      } catch {
        await sleep(2000);
      }
    }

    await ready.waitFor({ timeout: 30_000 });
  });
  studio.film(device.page);
  await ready.scrollIntoViewIfNeeded();
  await studio.hold(seconds);
};

// Waits for `ready` on the already-open page first, falling back to `showReady` only if Clio lagged on live reload.
const waitOrShowReady = async (
  studio: Studio,
  device: Device,
  path: string,
  ready: Locator,
  seconds = 1.5,
) => {
  try {
    await studio.off(() => ready.waitFor({ timeout: 20_000 }));
    studio.film(device.page);
    await ready.scrollIntoViewIfNeeded();
    await studio.hold(seconds);
  } catch {
    await showReady(studio, device, path, ready, seconds);
  }
};

const issueCredentialOnPage = async (
  studio: Studio,
  issuer: Device,
  issuerAddress: string,
  subjectAddress: string,
  kind: 'Voucher recipient' | 'Participating shop',
) => {
  const form = issuer.page.locator('form', { hasText: 'Issue a credential' });
  const before = await studio.off(() => accountHashes(issuerAddress));
  await studio.fill(form.getByRole('textbox', { name: 'Recipient address' }), subjectAddress);
  await studio.click(form.getByRole('radio', { name: kind }), 0.4);
  await studio.click(form.getByRole('button', { exact: true, name: 'Issue' }), 1);

  return studio.off(async () => {
    const hash = await nextSentTx(issuerAddress, 'CredentialCreate', before, {
      subject: subjectAddress,
    });
    await form.getByText('Issued. The recipient accepts it in their wallet.').waitFor();

    return hash;
  });
};

const acceptCredentialOnWallet = async (
  studio: Studio,
  holder: Device,
  holderAddress: string,
  badge: 'Voucher recipient' | 'Participating shop',
) => {
  const accept = holder.page
    .getByRole('button', { name: /^(Accept this one|Accept the known ones)$/ })
    .first();
  await showReady(studio, holder, '/wallet', accept, 1);
  const before = await studio.off(() => accountHashes(holderAddress));
  await studio.click(accept, 1);

  // The ledger, not the button: the wallet re-reads its credentials right after the send, from a node that may not
  // have the accept yet, and then offers it again. The reload below reads it once more.
  const hash = await studio.off(() => nextSentTx(holderAddress, 'CredentialAccept', before));

  await showReady(studio, holder, '/wallet', holder.page.getByText(badge, { exact: true }), 2);

  return hash;
};

const waitForVoucherBalance = async (holder: string, expected: bigint) => {
  for (let tries = 0; tries < 40; tries++) {
    const reply = await rpc<{
      account_objects?: Array<{ MPTAmount?: string }>;
    }>('account_objects', { account: holder, ledger_index: 'validated', type: 'mptoken' }).catch(
      () => ({ account_objects: [] }),
    );
    const matches = reply.account_objects?.some(
      (entry) => BigInt(entry.MPTAmount ?? '0') === expected,
    );

    if (matches) {
      return;
    }

    await sleep(3000);
  }

  throw new Error(`${holder} did not reach voucher balance ${expected}`);
};

const optIn = (holder: Device) => holder.page.getByRole('button', { name: 'Accept this voucher' });

const castVouchers = (studio: Studio) =>
  studio.off(async () => {
    const box = await studio.device('osaka-foodbank');
    const issuer = await studio.device('issuer');
    const recipient = await studio.device('recipient');
    const shop = await studio.device('shop');

    await studio.signIn(box, ORGANIZER.email, ORGANIZER.password);
    const boxAddress = await importWallet(studio, box, readSeed(BOX));
    await ensureBoxFunded(studio, boxAddress);
    const issuerAddress = await studio.createWallet(issuer);
    const recipientAddress = await studio.createWallet(recipient);
    const shopAddress = await studio.createWallet(shop);
    await Promise.all([
      studio.fund(issuerAddress),
      studio.fund(recipientAddress),
      studio.fund(shopAddress),
    ]);

    // Prerequisites from voucher-credentials: recipient needs ECO_UKETORI to receive vouchers;
    // shop needs ECO_SHOP so the recipient pays without warning and the issuer can redeem in XRP.
    await studio.open(issuer.page, `/vouchers?issuer=${issuerAddress}`);
    const credForm = issuer.page.locator('form', { hasText: 'Issue a credential' });
    await credForm.waitFor();

    for (const [kind, subject] of [
      ['Voucher recipient', recipientAddress],
      ['Participating shop', shopAddress],
    ] as const) {
      const before = await accountHashes(issuerAddress);
      await credForm.getByRole('textbox', { name: 'Recipient address' }).fill(subject);
      await credForm.getByRole('radio', { name: kind }).check();
      await credForm.getByRole('button', { exact: true, name: 'Issue' }).click();
      await nextSentTx(issuerAddress, 'CredentialCreate', before, { subject });
      await credForm.getByText('Issued. The recipient accepts it in their wallet.').waitFor();
    }

    for (const [holder, holderAddress] of [
      [recipient, recipientAddress],
      [shop, shopAddress],
    ] as const) {
      const accept = holder.page
        .getByRole('button', { name: /^(Accept this one|Accept the known ones)$/ })
        .first();

      for (let tries = 0; tries < 5; tries++) {
        await studio.open(holder.page, '/wallet');

        try {
          await accept.waitFor({ timeout: 30_000 });
          break;
        } catch {
          await sleep(2000);
        }
      }

      const before = await accountHashes(holderAddress);
      await accept.click();
      // The ledger is the signal: the button can come back for a moment while the wallet re-reads a lagging node.
      await nextSentTx(holderAddress, 'CredentialAccept', before);
    }

    return {
      box,
      boxAddress,
      issuer,
      issuerAddress,
      recipient,
      recipientAddress,
      shop,
      shopAddress,
    };
  });

type Cast = Awaited<ReturnType<typeof castVouchers>>;

// Steps 1–4. Off camera (`filmed` false, for voucher-redeem) they only set the program up: no cards, no proofs.
const issueVouchers = async (studio: Studio, cast: Cast, filmed: boolean) => {
  const { box, boxAddress, issuer, issuerAddress, recipient, recipientAddress, shop, shopAddress } =
    cast;
  const card: Studio['card'] = filmed ? (...args) => studio.card(...args) : async () => {};
  const explorer: Studio['explorer'] = filmed
    ? (...args) => studio.explorer(...args)
    : async () => {};
  // 1. Box funds the dedicated voucher issuer (Payment with voucher-fund memo).
  await card(
    '1. Fund the voucher issuer',
    ['osaka-foodbank sends 2 XRP with a voucher-fund memo to the separate voucher issuer account.'],
    undefined,
    2.5,
  );
  const fundForm = box.page.locator('form', {
    hasText: 'MPT Vouchers (Separate Account)',
  });
  await showReady(studio, box, `/c/${BOX}`, fundForm, 1.5);
  const beforeFund = await studio.off(() => accountHashes(boxAddress));
  await studio.fill(
    fundForm.getByRole('textbox', { name: 'Voucher issuer address' }),
    issuerAddress,
  );
  await studio.fill(
    fundForm.getByRole('textbox', { name: 'XRP to transfer for redemption reserve' }),
    '2',
  );
  await studio.fill(
    fundForm.getByRole('textbox', { name: 'Purpose note (optional)' }),
    'Osaka meal voucher pool',
  );
  await studio.click(
    fundForm.getByRole('button', { name: 'Fund voucher issuer (on-ledger memo)' }),
    1,
  );
  const fundHash = await studio.off(async () => {
    await fundForm
      .getByText('Funding sent with a voucher-fund memo. Donors can trace it on the ledger.')
      .waitFor();

    return nextSentTx(boxAddress, 'Payment', beforeFund, { destination: issuerAddress });
  });
  await explorer(box, fundHash, 'box funds voucher issuer with voucher-fund memo', 'tesSUCCESS', 3);

  // 2. Issuer issues vouchers (MPTokenIssuanceCreate); the box radio shows once the funding is read.
  await card(
    '2. Issue vouchers (MPT)',
    [
      'The issuer sets a face value (0.01 XRP), a cap of 500 vouchers, the expiry and the box it is for.',
      'The MPTokenIssuance allows only holders it approves, can be transferred and clawed back.',
    ],
    undefined,
    3,
  );
  const issueButton = issuer.page.getByRole('button', { name: 'Issue vouchers (MPT)' });
  const boxRadio = issuer.page.getByRole('radio', { name: `/c/${BOX}` });
  await showReady(studio, issuer, `/vouchers?issuer=${issuerAddress}`, boxRadio, 1);
  const beforeIssue = await studio.off(() => accountHashes(issuerAddress));
  await studio.fill(
    issuer.page.getByRole('textbox', { name: 'Voucher program name' }),
    'Osaka Meal Voucher',
  );
  await studio.fill(
    issuer.page.getByRole('textbox', { name: 'XRP a shop gets for one voucher' }),
    '0.01',
  );
  await studio.fill(
    issuer.page.getByRole('textbox', { name: 'Number of vouchers (the ledger caps it)' }),
    '500',
  );
  await studio.click(boxRadio, 0.8);
  await issuer.page.getByText(/Needs [\d.,]+ XRP to pay every voucher/).scrollIntoViewIfNeeded();
  await studio.hold(1.5);
  await studio.click(issueButton, 1);
  const handOut = issuer.page.locator('form', { hasText: 'Hand out vouchers' });
  const issueHash = await studio.off(async () => {
    await handOut.waitFor({ timeout: 90_000 });

    return nextSentTx(issuerAddress, 'MPTokenIssuanceCreate', beforeIssue);
  });
  await explorer(
    issuer,
    issueHash,
    'issuer creates allow-listed MPT voucher issuance',
    'tesSUCCESS',
    3,
  );
  await showReady(
    studio,
    issuer,
    `/vouchers?issuer=${issuerAddress}`,
    issuer.page.getByText('Face value', { exact: true }),
    1.5,
  );

  // 3. Recipient and shop opt in (MPTokenAuthorize); the shop's identical step is done off camera.
  await card(
    '3. Holders opt in to the voucher',
    [
      'The recipient submits MPTokenAuthorize before vouchers can reach its wallet; the shop does the same off camera.',
    ],
    undefined,
    2,
  );
  const optInOf = async (holder: Device, holderAddress: string) => {
    const beforeOptIn = await studio.off(() => accountHashes(holderAddress));
    await studio.click(optIn(holder), 1);

    return studio.off(async () => {
      await holder.page.getByText('Ready to receive vouchers').waitFor({ timeout: 90_000 });

      return nextSentTx(holderAddress, 'MPTokenAuthorize', beforeOptIn);
    });
  };

  await showReady(studio, recipient, `/vouchers?issuer=${issuerAddress}`, optIn(recipient), 1.5);
  const recipientOptIn = await optInOf(recipient, recipientAddress);
  await studio.off(async () => {
    await studio.open(shop.page, `/vouchers?issuer=${issuerAddress}`);
    await optInOf(shop, shopAddress);
  });
  await explorer(
    recipient,
    recipientOptIn,
    'recipient opts in to voucher (MPTokenAuthorize)',
    'tesSUCCESS',
    3,
  );

  // 3b. The issuer allows both holders (MPTokenAuthorize with Holder), since the issuance requires it.
  await card(
    '3b. The issuer allows each holder',
    [
      'Only accounts holding this issuer’s recipient or shop credential can be allowed (MPTokenAuthorize with Holder).',
      'Shown for the recipient; the shop is allowed the same way off camera.',
    ],
    undefined,
    2.5,
  );
  const allowForm = issuer.page.locator('form', {
    hasText: 'Allow a recipient or shop to hold vouchers',
  });
  const allow = async (holderAddress: string) => {
    const beforeAllow = await studio.off(() => accountHashes(issuerAddress));
    await studio.fill(allowForm.getByRole('textbox', { name: 'Address to allow' }), holderAddress);
    await studio.click(allowForm.getByRole('button', { exact: true, name: 'Allow' }), 1);

    return studio.off(async () => {
      await allowForm.getByText('Allowed', { exact: true }).waitFor({ timeout: 90_000 });

      return nextSentTx(issuerAddress, 'MPTokenAuthorize', beforeAllow, {
        holder: holderAddress,
      });
    });
  };

  await showReady(studio, issuer, `/vouchers?issuer=${issuerAddress}`, allowForm, 1);
  const allowRecipient = await allow(recipientAddress);
  await studio.off(() => allow(shopAddress));
  await explorer(
    issuer,
    allowRecipient,
    'issuer allows the recipient to hold vouchers',
    'tesSUCCESS',
    3,
  );

  // 4. Issuer hands vouchers out to the recipient (Payment of MPT).
  await card(
    '4. Hand out vouchers to the recipient',
    ['The issuer sends 500 MPT vouchers to the verified recipient.'],
    undefined,
    2.5,
  );
  await waitOrShowReady(studio, issuer, `/vouchers?issuer=${issuerAddress}`, handOut, 1);
  const beforeDistribute = await studio.off(() => accountHashes(issuerAddress));
  await studio.fill(handOut.getByRole('textbox', { name: 'Recipient address' }), recipientAddress);
  await studio.fill(handOut.getByRole('textbox', { name: 'Number of vouchers' }), '500');
  await studio.click(handOut.getByRole('button', { exact: true, name: 'Send' }), 1);
  const distributeHash = await studio.off(async () => {
    const hash = await nextSentTx(issuerAddress, 'Payment', beforeDistribute, {
      destination: recipientAddress,
    });
    await waitForVoucherBalance(recipientAddress, 500n);

    return hash;
  });
  await explorer(issuer, distributeHash, 'issuer hands out 500 MPT vouchers', 'tesSUCCESS', 3);
  await showReady(studio, recipient, '/wallet', recipient.page.getByText(/×\s*500/), 1.5);
};

const spendVouchers = async (studio: Studio, cast: Cast) => {
  const { issuer, issuerAddress, recipient, recipientAddress, shop, shopAddress } = cast;

  // 5. Recipient pays the shop with 200 vouchers (Payment of MPT).
  await studio.card(
    '5. Recipient pays the shop',
    ['On /wallet, the recipient pays the participating shop 200 vouchers, keeping 300.'],
    undefined,
    2.5,
  );
  studio.film(recipient.page);
  const recipientPayForm = recipient.page.locator('form', {
    has: recipient.page.getByRole('button', { name: 'Pay with vouchers' }),
  });
  const beforePay = await studio.off(() => accountHashes(recipientAddress));
  await studio.fill(recipientPayForm.getByRole('textbox', { name: 'Shop address' }), shopAddress);
  await studio.fill(recipientPayForm.getByRole('textbox', { name: 'Number of vouchers' }), '200');
  await studio.click(recipientPayForm.getByRole('button', { name: 'Pay with vouchers' }), 1);
  const payHash = await studio.off(async () => {
    const hash = await nextSentTx(recipientAddress, 'Payment', beforePay, {
      destination: shopAddress,
    });
    await waitForVoucherBalance(shopAddress, 200n);

    return hash;
  });
  await waitOrShowReady(studio, recipient, '/wallet', recipient.page.getByText(/×\s*300/), 1.5);
  await studio.explorer(
    recipient,
    payHash,
    'recipient pays shop 200 MPT vouchers',
    'tesSUCCESS',
    3,
  );
  await showReady(studio, shop, '/wallet', shop.page.getByText(/×\s*200/), 1);

  // 6. The shop asks for face value; the issuer co-signs one Batch that moves vouchers and XRP together.
  await studio.card(
    '6. Shop exchanges vouchers for XRP in one Batch',
    [
      'On /vouchers/redeem the shop signs a request: 200 vouchers back for 200 × 0.01 = 2 XRP.',
      'The issuer opens the request link and co-signs it as a BatchSigner; ALL_OR_NOTHING moves both or neither.',
    ],
    undefined,
    3,
  );
  studio.film(shop.page);
  await studio.click(shop.page.getByRole('link', { name: 'Shops exchange them here' }), 1);
  const redeemCount = shop.page.getByRole('textbox', {
    name: 'Number of vouchers to exchange',
  });
  await studio.off(() => redeemCount.waitFor({ timeout: 90_000 }));
  await studio.fill(redeemCount, '200');
  await shop.page.getByText(/^You receive 2 XRP\.$/).waitFor();
  await studio.hold(1);
  await studio.click(shop.page.getByRole('button', { name: 'Sign the request' }), 1);
  const requestQr = shop.page.getByRole('img', { name: 'Redemption request QR code' });
  const requestLink = await qrText(requestQr);
  await requestQr.scrollIntoViewIfNeeded();
  await studio.hold(2);
  const redeemBlob = new URL(requestLink).searchParams.get('redeem');

  if (!redeemBlob) {
    throw new Error(`no redeem blob in ${requestLink}`);
  }

  const approve = issuer.page.getByRole('button', { name: 'Approve and pay' });
  await showReady(
    studio,
    issuer,
    `/vouchers?issuer=${issuerAddress}&redeem=${redeemBlob}`,
    approve,
    2,
  );
  const [beforeShop, beforeIssuer] = await studio.off(() =>
    Promise.all([accountHashes(shopAddress), accountHashes(issuerAddress)]),
  );
  await studio.click(approve, 1);
  const { batchHash, payoutHash, returnHash } = await studio.off(async () => {
    await issuer.page.getByText('Paid', { exact: true }).first().waitFor({ timeout: 90_000 });
    const [batch, back, payout] = await Promise.all([
      nextSentTx(shopAddress, 'Batch', beforeShop),
      nextSentTx(shopAddress, 'Payment', beforeShop, { destination: issuerAddress }),
      nextSentTx(issuerAddress, 'Payment', beforeIssuer, { destination: shopAddress }),
    ]);
    await waitForVoucherBalance(shopAddress, 0n);

    return { batchHash: batch, payoutHash: payout, returnHash: back };
  });
  await studio.hold(1.5);
  await studio.explorer(
    issuer,
    batchHash,
    'shop redemption Batch (ALL_OR_NOTHING), issuer co-signed',
    'tesSUCCESS',
    4,
  );
  await studio.explorer(
    issuer,
    returnHash,
    'inner Payment: 200 MPT vouchers back to the issuer',
    'tesSUCCESS',
    2,
  );
  await studio.explorer(
    issuer,
    payoutHash,
    'inner Payment: 2 XRP face value to the shop',
    'tesSUCCESS',
    2,
  );
  await showReady(studio, shop, '/wallet', shop.page.getByText(/×\s*0/), 1.5);

  // 7. Issuer claws back 50 unspent vouchers from the recipient (Clawback).
  await studio.card(
    '7. Clawback unspent vouchers',
    ['The issuer runs Clawback for 50 vouchers from the recipient, leaving 250.'],
    undefined,
    2.5,
  );
  const clawbackForm = issuer.page.locator('form', {
    hasText: 'Take back misused vouchers (Clawback)',
  });
  await waitOrShowReady(studio, issuer, `/vouchers?issuer=${issuerAddress}`, clawbackForm, 1.5);
  const beforeClawback = await studio.off(() => accountHashes(issuerAddress));
  await studio.fill(
    clawbackForm.getByRole('textbox', { name: 'Address to take vouchers from' }),
    recipientAddress,
  );
  await studio.fill(
    clawbackForm.getByRole('textbox', { name: 'Number of vouchers to take back' }),
    '50',
  );
  await studio.click(clawbackForm.getByRole('button', { name: 'Run Clawback' }), 1);
  const clawbackHash = await studio.off(async () => {
    await clawbackForm.getByText('Taken back', { exact: true }).waitFor({ timeout: 90_000 });
    await waitForVoucherBalance(recipientAddress, 250n);

    return nextSentTx(issuerAddress, 'Clawback', beforeClawback, {
      holder: recipientAddress,
    });
  });
  await studio.explorer(issuer, clawbackHash, 'issuer claws back 50 MPT vouchers', 'tesSUCCESS', 3);
  await showReady(studio, recipient, '/wallet', recipient.page.getByText(/×\s*250/), 1.5);
};

export const flows: Array<Flow> = [
  {
    name: 'voucher-credentials',
    title: 'Voucher credentials: issue ECO_UKETORI and ECO_SHOP, then accept (XLS-70)',
    run: async (studio) => {
      await studio.card('Voucher credentials (XLS-70)', [
        'A dedicated voucher issuer issues ECO_UKETORI to a recipient and ECO_SHOP to a shop.',
        'Each holder accepts their credential on /wallet.',
      ]);

      const { issuer, issuerAddress, recipient, recipientAddress, shop, shopAddress } =
        await studio.off(async () => {
          const issuer = await studio.device('issuer');
          const recipient = await studio.device('recipient');
          const shop = await studio.device('shop');
          const issuerAddress = await studio.createWallet(issuer);
          const recipientAddress = await studio.createWallet(recipient);
          const shopAddress = await studio.createWallet(shop);
          await Promise.all([
            studio.fund(issuerAddress),
            studio.fund(recipientAddress),
            studio.fund(shopAddress),
          ]);

          return { issuer, issuerAddress, recipient, recipientAddress, shop, shopAddress };
        });

      await showReady(
        studio,
        issuer,
        `/vouchers?issuer=${issuerAddress}`,
        issuer.page.locator('form', { hasText: 'Issue a credential' }),
        1.5,
      );

      const uketoriCreate = await issueCredentialOnPage(
        studio,
        issuer,
        issuerAddress,
        recipientAddress,
        'Voucher recipient',
      );
      await studio.explorer(issuer, uketoriCreate, 'issue ECO_UKETORI to recipient');

      const shopCreate = await issueCredentialOnPage(
        studio,
        issuer,
        issuerAddress,
        shopAddress,
        'Participating shop',
      );
      await studio.explorer(issuer, shopCreate, 'issue ECO_SHOP to shop');

      await studio.card('Accepting credentials on /wallet', [
        'Recipient and shop each accept their credential, moving the ledger reserve onto their wallet.',
      ]);

      const uketoriAccept = await acceptCredentialOnWallet(
        studio,
        recipient,
        recipientAddress,
        'Voucher recipient',
      );
      await studio.explorer(recipient, uketoriAccept, 'recipient accepts ECO_UKETORI');

      const shopAccept = await acceptCredentialOnWallet(
        studio,
        shop,
        shopAddress,
        'Participating shop',
      );
      await studio.explorer(shop, shopAccept, 'shop accepts ECO_SHOP');
    },
  },
  {
    name: 'voucher-mpt',
    title: 'Voucher MPT program: fund, issue with face value, opt in, allow, hand out',
    run: async (studio) => {
      await studio.card('MPT Vouchers (XLS-33): issue and hand out', [
        'osaka-foodbank funds a dedicated voucher issuer, which issues allow-listed MPT vouchers worth 0.01 XRP each.',
        'Recipient and shop opt in, the issuer allows them, and the recipient receives 500.',
      ]);
      await issueVouchers(studio, await castVouchers(studio), true);
    },
  },
  {
    name: 'voucher-redeem',
    title: 'Voucher MPT use: pay a shop, Batch redemption at face value, clawback',
    run: async (studio) => {
      await studio.card('MPT Vouchers (XLS-33): spend and redeem', [
        'Off camera, a program is set up as in voucher-mpt: 500 vouchers worth 0.01 XRP reach the recipient.',
        'The recipient pays the shop 200; the shop exchanges them for XRP in one Batch the issuer co-signs; the issuer claws back 50.',
      ]);
      const cast = await castVouchers(studio);
      await studio.off(() => issueVouchers(studio, cast, false));
      await spendVouchers(studio, cast);
    },
  },
];
