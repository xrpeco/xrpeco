#!/usr/bin/env node
// Drives xrp.eco journeys in headless Chromium the way a user does and writes proof per journey.
//
//   bun .agents/skills/verify-eco/scripts/journeys.mjs <BASE_URL> <EVIDENCE_DIR> <journey...>
//
// Journeys: signin-password signin-passkey account home-pref campaign receipt give anpi agent status news toml theme
// locale overflow-360 offline offline-forms passkey-funded fab match senbazuru bonus pledge reminder rlusd csv
// wallet-outbox search board tx-redesign. Each writes <EVIDENCE_DIR>/<journey>/{*.aria.txt,*.png,result.json} and prints
// PASS/FAIL lines. Exit code 0 = every requested journey passed. `offline` needs the PREVIEW_URL from
// `verify-eco.sh preview` (the Service Worker exists only in a build). Run from the repo root.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { createRpcClient } from 'xrp-dev/client';
import { Wallet } from 'xrp-dev/wallet';

const [baseUrl, evidence, ...names] = process.argv.slice(2);
const target = baseUrl ? new URL(baseUrl) : undefined;
// :5173 is the integrator's own dev server; only instances started by verify-eco.sh are driven.
if (!target || !['localhost', '127.0.0.1'].includes(target.hostname) || target.port === '5173' || !evidence || !names.length) {
  console.error('usage: journeys.mjs <http://localhost:PORT> <EVIDENCE_DIR> <journey...>');
  process.exit(2);
}

const { campaigns, donations, payout, users } = await import(new URL('../../../../db/demo/data.ts', import.meta.url).href);
const { readAccountTx, toFlows } = await import(new URL('../../../../src/xrpl/ledger.ts', import.meta.url).href);
const ORGANIZER = users.find((user) => user.email === 'organizer@xrp.eco');
const KUMAMOTO = '熊本県';
const kumamotoIds = campaigns.filter(({ prefecture }) => prefecture === KUMAMOTO).map(({ id }) => id);
// A SONAE box the seed gives no deadline, so it stays open. The quake cron can still release it (status.md).
const OPEN_SONAE = 'kumamoto-sonae';
const xrp = (drops) => String(Number(drops) / 1_000_000);
const sumDrops = (flows) => flows.reduce((total, { drops }) => total + drops, 0n);
// The header shows Theme and the language switcher whenever its row fits them (src/ui/Header.tsx useHeaderExtras): at
// 1536 px in English it does; at 360 px it never does, and they are in the Open menu drawer.
const WIDE = { height: 900, width: 1536 };
const NARROW = { height: 740, width: 360 };

// Seed addresses come from the checkout's key file (read only: `loadSeedKeys` would add missing keys).
const seedAddress = (name) =>
  Wallet.fromSeed(JSON.parse(readFileSync('.void/seed-wallets.json', 'utf8')).wallets[name]).address;

// Expected figures come from the testnet ledger, read the way the app reads it, not from db/demo/data.ts: the ledger is
// what the app shows, and it drifted from the seed (a testnet reset, re-seeding, extra test gifts). Clio
// keeps full history; the preset testnet node keeps only recent ledgers.
const clio = createRpcClient({ url: 'https://clio.altnet.rippletest.net:51234' });
const bookReads = new Map();
const ledgerBook = (id) => {
  if (!bookReads.has(id)) {
    bookReads.set(id, (async () => {
      const opened = campaigns.find((box) => box.id === id).createdAt.getTime();
      const flows = toFlows(seedAddress(id), await readAccountTx(clio, seedAddress(id)));
      return {
        flows,
        // giftsSince (src/campaign/stats.ts): incoming after the box opened; the crane grid folds them by date
        // (src/ui/Senbazuru.tsx).
        gifts: flows.filter((flow) => flow.direction === 'in' && flow.closedAt !== null && flow.closedAt >= opened).sort((a, b) => a.closedAt - b.closedAt),
        // Paid out is every outgoing flow (src/index/flows.ts summarize).
        out: flows.filter((flow) => flow.direction === 'out'),
      };
    })());
  }
  return bookReads.get(id);
};

// The payout's hash changes whenever `demo:seed:ledger` reruns (testnet resets), so it is read from the ledger, not pinned.
const payoutFlow = async () => {
  const flow = (await ledgerBook(payout.from)).out.find(({ counterparty }) => counterparty === seedAddress(payout.to));
  assert(flow, `no payout ${payout.from} -> ${payout.to} on testnet: run 'vp run demo:seed:ledger' in the checkout`);
  return flow;
};

// Every page the site menu and footer link to, plus the public pages with a parameter.
const navPaths = async () => [
  '/', '/map', '/disaster', '/news', '/pay', '/receive', '/anpi', `/anpi/${seedAddress(payout.to)}`, '/board', '/contacts',
  '/directory', '/give', '/hanko', '/relief', '/vouchers', '/call', '/agent', '/proxy', '/wallet', '/status', '/login', '/signup',
  '/search', `/area/${KUMAMOTO}`, '/join', '/privacy', '/c/amakusa-meals', `/tx/${(await payoutFlow()).hash}`,
];

const browser = await chromium.launch();
let failed = 0;

const assert = (ok, message) => {
  if (!ok) throw new Error(message);
};

// Dev compiles modules on first visit (10-60 s); `load` and `networkidle` are no signal (live streams stay open).
// Hydrated = React attached its fiber to <main>; clicks before that do nothing.
const open = async (page, path) => {
  await page.goto(`${baseUrl}${path}`, { timeout: 120_000, waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () => {
      const main = document.querySelector('main');
      return Boolean(main) && Object.keys(main).some((key) => key.startsWith('__reactFiber'));
    },
    undefined,
    { timeout: 120_000 },
  );
};

const newPage = async ({ authenticator = false, locale = 'en-US', pin = true, viewport } = {}) => {
  const context = await browser.newContext({ locale, viewport });
  const page = await context.newPage();
  page.setDefaultTimeout(60_000);
  let cdp;
  let authenticator_;
  let authenticatorId;
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  if (pin) await context.addInitScript(() => localStorage.getItem('fbtee:locale') || localStorage.setItem('fbtee:locale', 'en-US'));
  if (authenticator) {
    cdp = await context.newCDPSession(page);
    await cdp.send('WebAuthn.enable');
    authenticator_ = () => cdp.send('WebAuthn.addVirtualAuthenticator', {
      options: { automaticPresenceSimulation: true, hasPrf: true, hasResidentKey: true, hasUserVerification: true, isUserVerified: true, protocol: 'ctap2', transport: 'internal' },
    });
    ({ authenticatorId } = await authenticator_());
  }
  return { addAuthenticator: authenticator_, authenticatorId, cdp, context, errors, page };
};

const proof = async (dir, page, name) => {
  writeFileSync(`${dir}/${name}.aria.txt`, await page.locator('body').ariaSnapshot());
  await page.screenshot({ fullPage: false, path: `${dir}/${name}.png` });
};

const session = async (page) => (await page.request.get(`${baseUrl}/api/auth/get-session`)).json();

const createWallet = async (page) => {
  await open(page, '/wallet');
  // Both languages: the offline journey runs this in ja too.
  await page.getByRole('button', { name: /^(Create wallet|ウォレットを作る)$/ }).click();
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: /^(I wrote it down|書き留めました)$/ }).click();
  return JSON.parse(await page.evaluate(() => localStorage.getItem('eco:wallet'))).address;
};

// The public testnet faucet funds an address; resolves once the account is on a validated ledger.
const fundFromFaucet = async (address) => {
  await fetch('https://faucet.altnet.rippletest.net/accounts', {
    body: JSON.stringify({ destination: address }),
    headers: { 'content-type': 'application/json' },
    method: 'POST',
  });
  for (let i = 0; i < 30; i++) {
    const reply = await fetch('https://s.altnet.rippletest.net:51234/', {
      body: JSON.stringify({ method: 'account_info', params: [{ account: address, ledger_index: 'validated' }] }),
      headers: { 'content-type': 'application/json' },
      method: 'POST',
    }).then((r) => r.json(), () => null);
    if (reply?.result?.account_data) return;
    await new Promise((r) => setTimeout(r, 3000));
  }
  throw new Error(`faucet did not fund ${address}`);
};

const journeys = {
  'signin-password': async (dir) => {
    const { page } = await newPage();
    await open(page, '/login');
    await page.getByRole('textbox', { name: 'Email' }).fill(ORGANIZER.email);
    await page.getByRole('textbox', { name: 'Password' }).fill(ORGANIZER.password);
    await page.getByRole('button', { exact: true, name: 'Sign in' }).click();
    await page.waitForURL(`${baseUrl}/`);
    await open(page, '/');
    await page.getByRole('button', { name: 'Account menu' }).waitFor();
    await proof(dir, page, 'signed-in');
    const user = (await session(page))?.user;
    assert(user?.email === ORGANIZER.email, `session user ${user?.email}`);
    const relogin = await page.request.get(`${baseUrl}/login`, { maxRedirects: 0 });
    assert(relogin.status() === 302, `signed-in GET /login -> ${relogin.status()}`);
    return { relogin: relogin.status(), sessionUser: user.email };
  },

  'signin-passkey': async (dir) => {
    const { page } = await newPage({ authenticator: true });
    const email = `verify-${Date.now()}@example.com`;
    await open(page, '/signup');
    await page.getByRole('textbox', { name: 'Email' }).fill(email);
    await page.getByRole('textbox', { name: 'Name' }).fill('Verify Passkey');
    await page.getByRole('button', { name: 'Create account with a passkey' }).click();
    await page.getByRole('button', { name: 'Account menu' }).waitFor();
    await proof(dir, page, 'signed-up');
    assert((await session(page))?.user?.email === email, 'no session after passkey sign-up');
    await page.getByRole('button', { name: 'Account menu' }).click();
    await page.getByRole('button', { name: 'Sign out' }).first().click();
    await page.getByRole('link', { name: 'Sign in' }).first().waitFor();
    assert(!(await session(page))?.user, 'still signed in after Sign out');
    await open(page, '/login');
    await page.getByRole('button', { name: 'Sign in with a passkey' }).click();
    await page.getByRole('button', { name: 'Account menu' }).waitFor();
    await proof(dir, page, 'passkey-signed-in');
    const user = (await session(page))?.user;
    assert(user?.email === email, `passkey session user ${user?.email}`);
    return { email };
  },

  // /account: the passkey list (the last one stays), the refusal while a box is open, closing it, and leaving the site.
  account: async (dir) => {
    const { addAuthenticator, authenticatorId, cdp, page } = await newPage({ authenticator: true });
    const email = `verify-account-${Date.now()}@example.com`;
    await open(page, '/signup');
    await page.getByRole('textbox', { name: 'Email' }).fill(email);
    await page.getByRole('textbox', { name: 'Name' }).fill('Verify Account');
    await page.getByRole('button', { name: 'Create account with a passkey' }).click();
    await page.getByRole('button', { name: 'Account menu' }).waitFor();
    // A box of its own on the browser wallet's address (pages/new.tsx), which nobody funded, so the ledger lets it
    // close (src/campaign/close.ts) whatever testnet holds. The wallet signs with this authenticator: before the swap.
    await createWallet(page);
    await open(page, '/new');
    await page.getByRole('textbox', { name: 'Title' }).fill(`Verify account ${Date.now()}`);
    await page.locator('main').getByRole('button', { exact: true, name: 'Open' }).click();
    await page.waitForURL(/\/c\/[^/?#]+$/, { timeout: 60_000 });
    const boxPath = new URL(page.url()).pathname;

    await open(page, '/account');
    // Staff roles are granted by this id (docs/maintenance.md), so the page must show the signed-in user's own.
    const shownId = await page.getByRole('textbox', { name: 'Account ID' }).inputValue();
    assert(shownId === (await session(page))?.user?.id, `Account ID shows ${shownId}`);
    const rows = page.locator('main ul li').filter({ has: page.getByRole('button', { name: 'Remove this passkey' }) });
    const remove = page.getByRole('button', { name: 'Remove this passkey' });
    await rows.first().waitFor();
    assert((await rows.count()) === 1, `${await rows.count()} passkeys after sign-up`);
    assert(await remove.first().isDisabled(), 'the only passkey can be removed');
    await proof(dir, page, 'one-passkey');
    // The server refuses too, whatever the screen shows.
    const [{ id }] = await (await page.request.get(`${baseUrl}/api/auth/passkey/list-user-passkeys`)).json();
    const refused = await page.request.post(`${baseUrl}/api/auth/passkey/delete-passkey`, { data: { id }, headers: { origin: baseUrl } });
    const refusedBody = await refused.json();
    assert(refused.status() === 400 && refusedBody.code === 'LAST_PASSKEY', `last passkey delete -> ${refused.status()} ${JSON.stringify(refusedBody)}`);

    // An organizer with an open box is not offered the delete, and the server refuses it.
    await page.getByRole('alert').getByText('Close your open donation boxes above first').waitFor();
    assert((await page.getByRole('button', { name: 'Delete my account…' }).count()) === 0, 'an organizer with an open box is offered the delete button');
    await proof(dir, page, 'owner-blocked');
    const blocked = await page.request.post(`${baseUrl}/api/auth/delete-user`, { data: {}, headers: { origin: baseUrl } });
    const blockedBody = await blocked.json();
    assert(blocked.status() === 400 && blockedBody.code === 'OWNS_DONATION_BOX', `owner delete -> ${blocked.status()} ${JSON.stringify(blockedBody)}`);
    assert((await session(page))?.user?.email === email, 'the refused delete ended the session');

    // The same page in Japanese, as a Japanese browser shows it.
    await page.evaluate(() => localStorage.setItem('fbtee:locale', 'ja-JP'));
    await open(page, '/account');
    await page.getByRole('heading', { name: 'あなたの募金箱' }).waitFor();
    await page.getByRole('button', { name: 'この募金箱を閉じる' }).first().waitFor();
    await proof(dir, page, 'owner-ja');
    await page.evaluate(() => localStorage.setItem('fbtee:locale', 'en-US'));
    await open(page, '/account');

    // The browser refuses a second passkey on the authenticator that already holds this account's one, so the
    // "new device" is a new virtual authenticator.
    await cdp.send('WebAuthn.removeVirtualAuthenticator', { authenticatorId });
    await addAuthenticator();
    await page.getByRole('button', { name: 'Add a passkey on this device' }).click();
    await rows.nth(1).waitFor();
    assert((await rows.count()) === 2, `${await rows.count()} passkeys after adding one`);
    assert(await remove.first().isEnabled(), 'two passkeys but Remove is disabled');
    await proof(dir, page, 'two-passkeys');
    await remove.first().click();
    await rows.nth(1).waitFor({ state: 'detached' });
    assert(await remove.first().isDisabled(), 'back to one passkey but Remove is enabled');

    const close = page.getByRole('button', { name: 'Close this box' });
    await close.click();
    await close.waitFor({ state: 'detached', timeout: 60_000 });
    await proof(dir, page, 'box-closed');
    await page.getByRole('button', { name: 'Delete my account…' }).click();
    await proof(dir, page, 'confirm-delete');
    await page.getByRole('button', { name: 'Yes, delete my account' }).click();
    await page.getByRole('link', { name: 'Sign in' }).first().waitFor();
    assert(!(await session(page))?.user, 'still signed in after deleting the account');
    await open(page, '/login');
    await page.getByRole('button', { name: 'Sign in with a passkey' }).click();
    await page.waitForTimeout(3000);
    assert(!(await session(page))?.user, 'a deleted account signed in again');

    // The closed box outlives the account (src/user/accountDeletion.ts): its page still opens and says it is closed.
    await open(page, boxPath);
    await page.getByRole('heading', { name: 'This box is closed' }).waitFor();
    assert((await page.getByRole('link', { name: 'Donate' }).count()) === 0, 'a closed box still offers the donate bar');
    await proof(dir, page, 'closed-box-after-leaving');
    return { box: boxPath, email, refusedLast: refusedBody.code, refusedOwner: blockedBody.code };
  },

  'home-pref': async (dir) => {
    const ssr = await (await fetch(`${baseUrl}/?pref=${encodeURIComponent(KUMAMOTO)}`)).text();
    const ssrBoxes = [...new Set(ssr.match(/href="\/c\/[a-z0-9-]+"/g))].sort();
    const expectedBoxes = kumamotoIds.map((id) => `href="/c/${id}"`).sort();
    assert(ssrBoxes.join() === expectedBoxes.join(), `SSR boxes ${ssrBoxes}, expected ${expectedBoxes}`);
    const gifts = (await Promise.all(kumamotoIds.map(ledgerBook))).flatMap((book) => book.gifts);
    const totals = `${xrp(sumDrops(gifts))} XRP from ${gifts.length} gifts to the boxes below`;
    const { page } = await newPage();
    await open(page, `/?pref=${encodeURIComponent(KUMAMOTO)}`);
    const boxes = page.locator('main a[href^="/c/"]');
    await boxes.first().waitFor();
    assert((await boxes.count()) === kumamotoIds.length, `client shows ${await boxes.count()} boxes for ${KUMAMOTO}`);
    await page.waitForFunction((text) => document.querySelector('main').innerText.replace(/\s+/g, ' ').includes(text), totals);
    await proof(dir, page, 'kumamoto');
    await page.getByRole('combobox', { name: 'Prefecture' }).selectOption('新潟県');
    await page.waitForURL(/pref=/);
    await page.locator('main a[href="/c/niigata-kerosene"]').waitFor();
    await page.locator('main a[href="/c/amakusa-meals"]').waitFor({ state: 'detached' });
    await proof(dir, page, 'niigata');
    return { ssrBoxes, totals, url: page.url() };
  },

  campaign: async (dir) => {
    const { page } = await newPage();
    const { flows, gifts, out } = await ledgerBook('amakusa-meals');
    const received = xrp(sumDrops(gifts));
    const paidOut = xrp(sumDrops(out));
    const firstGift = `${xrp(gifts[0].drops)} XRP`;
    await open(page, '/c/amakusa-meals');
    // Label and value are separate elements, so match the rendered text rather than one node.
    await page.waitForFunction(
      ([gift, paid]) => new RegExp(`Gifts received\\s*${gift} XRP[\\s\\S]*Paid out\\s*${paid} XRP`).test(document.querySelector('main').innerText),
      [received, paidOut],
    );
    const cranes = page.locator('a[data-crane]');
    const folded = gifts.filter((gift) => gift.drops >= 1_000_000n); // cranesOf: CRANE_MIN_DROPS in src/campaign/stats.ts
    await cranes.nth(folded.length - 1).waitFor(); // the grid fills after the stats
    assert((await cranes.count()) === folded.length, `${await cranes.count()} cranes, expected ${folded.length}`);
    await proof(dir, page, 'cranes');
    await page.getByRole('radio', { name: 'Every transaction' }).check();
    const rows = page.getByRole('table').getByRole('row');
    const payments = flows.length; // every XRP flow; this box has no RLUSD rows
    await rows.nth(payments).waitFor();
    assert((await rows.count()) === payments + 1, `${(await rows.count()) - 1} ledger rows, expected ${payments}`);
    await proof(dir, page, 'every-transaction');
    // Who can move the box's money, re-read on every node at one ledger (src/campaign/ui/AccountControl.tsx).
    await page.getByText('Keys that can move this money').waitFor();
    const control = page.locator('main');
    await page.waitForFunction(() => /Read from ledger [\d,]+ on \d+ of \d+ servers/.test(document.querySelector('main').innerText), undefined, { timeout: 60_000 });
    const controlText = await control.innerText();
    assert(controlText.includes('Own key'), 'keys card does not list the box’s own key');
    assert(!/answered differently/.test(controlText), 'servers disagree about who controls the box');
    const provenance = controlText.match(/Read from ledger [\d,]+ on \d+ of \d+ servers/)[0];
    await proof(dir, page, 'keys');
    await page.getByRole('radio', { name: 'Thousand cranes' }).check();
    const first = page.getByRole('link', { name: new RegExp(`^Crane 1: ${firstGift}`) });
    await first.hover();
    const tip = await first.getAttribute('title');
    assert(tip?.includes(firstGift), `tooltip ${tip}`);
    await page.screenshot({ path: `${dir}/tooltip.png` });
    await first.click();
    await page.waitForURL(/\/tx\/[0-9A-F]{64}$/);
    await page.getByRole('heading', { level: 1, name: /Donation receipt/ }).waitFor();
    await page.locator('main').getByText(firstGift).first().waitFor();
    await proof(dir, page, 'receipt-from-crane');
    return { provenance, receipt: page.url(), tip };
  },

  receipt: async (dir) => {
    const { page } = await newPage();
    const { drops, hash, message } = await payoutFlow();
    assert(message, `payout ${hash} carries no memo`);
    await open(page, `/tx/${hash}`);
    const main = page.locator('main');
    // A payout out of a box is titled by kind (src/campaign/payout.ts receiptKind), not as a donation receipt.
    await page.getByRole('heading', { level: 1, name: /Payout record/ }).waitFor();
    await main.getByText(message).waitFor({ timeout: 60_000 });
    await main.getByText(`${xrp(drops)} XRP`).first().waitFor();
    await page.getByRole('button', { name: 'Print / save as PDF' }).waitFor();
    await proof(dir, page, 'receipt');
    const notHash = await page.request.get(`${baseUrl}/tx/not-a-hash`);
    assert(notHash.status() === 404, `/tx/not-a-hash -> ${notHash.status()}`);
    return { hash, notHash: notHash.status() };
  },

  give: async (dir) => {
    const { page } = await newPage();
    await open(page, '/give');
    await page.getByText('Create a wallet to give from this page.').waitFor();
    await page.getByText('This basket sends XRP. To give RLUSD, open a donation box and choose RLUSD there.').waitFor();
    // Without a wallet the boxes are listed but cannot be picked (pages/give.tsx: disabled={!wallet || …}).
    assert(await page.getByRole('checkbox', { name: '天草・芦北の地震 避難所に温かい夕食を' }).isDisabled(), 'a box is selectable with no wallet');
    await page.getByRole('heading', { name: 'Donation boxes (0 / 8)' }).waitFor();
    await proof(dir, page, 'no-wallet');
    // Curated mainnet accounts to give to from one's own wallet; this testnet build never sends to them.
    await page.getByRole('heading', { name: 'Give XRP directly' }).waitFor();
    await page.getByText(/This app runs on the XRP Ledger test network, so it cannot send real XRP/).waitFor();
    // With a wallet the same boxes can be picked and the heading counts them.
    const { page: owner } = await newPage({ authenticator: true });
    await createWallet(owner);
    await open(owner, '/give');
    await owner.getByRole('checkbox', { name: '天草・芦北の地震 避難所に温かい夕食を' }).check();
    await owner.getByRole('checkbox', { name: '土砂で孤立した集落に灯油と毛布を' }).check();
    await owner.getByRole('heading', { name: 'Donation boxes (2 / 8)' }).waitFor();
    await proof(dir, owner, 'selected');
    return {};
  },

  // The floating chat button: on every page except /agent; opens a labelled dialog and Escape closes it.
  fab: async (dir) => {
    const { page } = await newPage();
    await open(page, '/');
    const button = page.getByRole('button', { name: 'Ask the agent' });
    await button.waitFor();
    const box = await button.boundingBox();
    assert(box && box.width >= 44 && box.height >= 44, `fab is ${box?.width}x${box?.height}`);
    await button.click();
    const dialog = page.getByRole('dialog', { name: 'Agent chat' });
    await dialog.waitFor();
    await proof(dir, page, 'open');
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await open(page, '/agent');
    assert((await page.getByRole('button', { name: 'Ask the agent' }).count()) === 0, 'the fab shows on /agent');
    return { size: `${box.width}x${box.height}` };
  },

  // Matching gifts need MATCH_SECRET (the instance sets a throwaway one). Without a sponsor the card says so; a wallet
  // sees the sponsor form but nothing is signed here.
  match: async (dir) => {
    const { page } = await newPage({ authenticator: true });
    const res = await page.request.get(`${baseUrl}/api/match?campaign=amakusa-meals`);
    const status = await res.json();
    // The released count is no longer the API's: the panel counts the box's own match EscrowFinishes on the ledger.
    assert(res.status() === 200 && status.configured === true && !('released' in status), `/api/match -> ${res.status()} ${JSON.stringify(status)}`);
    const bad = await page.request.get(`${baseUrl}/api/match`);
    assert(bad.status() === 400 || bad.status() === 422, `/api/match without a campaign -> ${bad.status()}`);
    await createWallet(page);
    await open(page, '/c/amakusa-meals');
    const main = page.locator('main');
    await main.getByText('Matching gifts', { exact: true }).waitFor();
    await main.getByText('No sponsor has locked a match for this box yet.').waitFor();
    await page.getByRole('textbox', { name: 'Amount per unit' }).waitFor();
    await page.getByRole('spinbutton', { name: 'Number of units' }).waitFor();
    const lock = page.getByRole('button', { name: 'Lock matching units' });
    await page.getByRole('textbox', { name: 'Amount per unit' }).fill('');
    assert(await lock.isDisabled(), 'Lock matching units is enabled with no amount');
    await page.getByRole('textbox', { name: 'Amount per unit' }).fill('1');
    assert(await lock.isEnabled(), 'Lock matching units stays disabled with an amount');
    await proof(dir, page, 'sponsor-form');
    return { api: status };
  },

  // The thank-you crane goes to the BOX, issued by xrp.eco's verifier (XRPL_VERIFIER_SEED) only when the box's own
  // signed proof asks, once the ledger confirms a payout its spending reports cite (routes/api/senbazuru.ts).
  // niigata-sonae has reported but paid nothing out.
  senbazuru: async (dir) => {
    const { page } = await newPage();
    const res = await page.request.get(`${baseUrl}/api/senbazuru?campaign=niigata-sonae`);
    const body = await res.json();
    assert(res.status() === 200 && ['credential', 'report', 'verifier'].every((key) => key in body), `/api/senbazuru -> ${res.status()} ${JSON.stringify(body)}`);
    assert(body.report === null && body.credential === null, `niigata-sonae has a verified report: ${JSON.stringify(body)}`);
    await open(page, '/c/niigata-sonae');
    await page.getByRole('radio', { name: 'Where the money went' }).check();
    const main = page.locator('main');
    const waiting = main.getByText('No payout cited in the reports is confirmed on the ledger yet');
    if (body.verifier) {
      await main.getByText('Thank-you crane', { exact: true }).waitFor();
      await waiting.waitFor({ timeout: 60_000 });
    } else {
      // Without a verifier the panel renders nothing (src/campaign/ui/SenbazuruBox.tsx).
      await main.getByText('Spending reports', { exact: true }).waitFor();
      await page.waitForTimeout(3000);
      assert((await waiting.count()) === 0, 'the crane panel shows without a verifier');
    }
    assert((await page.getByRole('button', { name: 'Receive the thank-you crane' }).count()) === 0, 'Receive shows without a verified report');
    await proof(dir, page, 'not-verified');
    // Nobody but the box asks for its crane: a request without the box's signed proof is refused before any ledger read.
    const post = await page.request.post(`${baseUrl}/api/senbazuru`, { data: { campaign: 'niigata-sonae' }, headers: { origin: baseUrl } });
    assert(post.status() === 400, `unsigned POST /api/senbazuru -> ${post.status()} ${await post.text()}`);
    return { post: post.status(), verifier: body.verifier };
  },

  // The refund bonus panel renders only once a box's deadline has passed; niigata-sonae's has, so check an open box.
  bonus: async (dir) => {
    const { page } = await newPage();
    await open(page, `/c/${OPEN_SONAE}`);
    await page.locator('main h1').first().waitFor();
    for (const text of ['Receive the bonus', 'Show who earns it']) {
      assert((await page.getByText(text).count()) === 0, `"${text}" shows before the deadline`);
    }
    await proof(dir, page, 'before-deadline');
    return { box: OPEN_SONAE };
  },

  // A SONAE pledge needs no RLUSD trust line on the box: a new wallet only learns it holds no RLUSD. Nothing is sent.
  pledge: async (dir) => {
    const { page } = await newPage({ authenticator: true });
    await createWallet(page);
    await open(page, `/c/${OPEN_SONAE}`);
    const form = page.locator('form', { has: page.getByRole('button', { name: 'Deposit in escrow' }) });
    await form.waitFor({ timeout: 60_000 });
    await form.getByRole('button', { exact: true, name: 'RLUSD' }).click();
    await form.getByLabel('Amount in RLUSD').waitFor();
    await form.getByText('You do not hold that much RLUSD.').waitFor({ timeout: 60_000 });
    assert((await form.getByText(/trust line/).count()) === 0, 'the pledge form asks for a trust line');
    await proof(dir, page, 'pledge-rlusd');
    return { box: OPEN_SONAE };
  },

  // The monthly reminder needs VAPID_PUBLIC_KEY (the instance sets a throwaway one) and a basket with boxes.
  reminder: async (dir) => {
    const { page } = await newPage({ authenticator: true });
    await createWallet(page);
    await open(page, '/give');
    await page.getByRole('checkbox', { name: '天草・芦北の地震 避難所に温かい夕食を' }).check();
    const main = page.locator('main');
    await main.getByText('Monthly give reminder').waitFor();
    const day = page.getByRole('combobox', { name: 'Day of the month' });
    await day.waitFor();
    await day.selectOption('15');
    await page.getByRole('button', { name: 'Remind me monthly with these boxes' }).waitFor();
    await proof(dir, page, 'reminder');
    return { day: await day.inputValue() };
  },

  // A wallet sees the currency choice; RLUSD stays off, with the reason, until the box opens a trust line.
  rlusd: async (dir) => {
    const { page } = await newPage({ authenticator: true });
    await createWallet(page);
    await open(page, '/c/amakusa-meals');
    const xrpButton = page.getByRole('button', { exact: true, name: 'XRP' });
    const rlusd = page.getByRole('button', { exact: true, name: 'RLUSD' });
    await rlusd.waitFor();
    assert((await xrpButton.getAttribute('aria-pressed')) === 'true', 'XRP is not the default currency');
    await page.getByText('This box cannot receive RLUSD yet: its organizer has not opened an RLUSD trust line.').waitFor({ timeout: 60_000 });
    assert(await rlusd.isDisabled(), 'RLUSD is enabled for a box with no trust line');
    assert((await page.locator('main').getByText('RLUSD gifts received').count()) === 0, 'an RLUSD total shows with no RLUSD gifts');
    await proof(dir, page, 'currency');
    return {};
  },

  // ⛓ The CSV names every row's currency (amount + currency replaced the old xrp column).
  csv: async (dir) => {
    const { page } = await newPage();
    await open(page, '/c/amakusa-meals');
    await page.getByRole('radio', { name: 'Every transaction' }).check();
    const button = page.getByRole('button', { name: 'Download CSV' });
    await button.waitFor({ timeout: 30_000 }).catch(() => assert(false, "no transactions to export: run 'vp run demo:seed:ledger' ONCE in the checkout, then 'up' again"));
    const download = page.waitForEvent('download');
    download.catch(() => {});
    await button.click();
    const file = await (await download).path();
    const rows = readFileSync(file, 'utf8').replace(/^\uFEFF/, '').split('\n');
    assert(rows[0].startsWith('date,direction,counterparty,label,amount,currency,message,'), `CSV header: ${rows[0]}`);
    assert(rows.length > 1 && rows.slice(1).every((row) => row.split(',').includes('XRP')), 'a CSV row has no currency');
    writeFileSync(`${dir}/transactions.csv`, rows.join('\n'));
    return { rows: rows.length - 1 };
  },

  // The outbox card on /wallet, filled by hand into localStorage (no signing): list, labels, and the confirmed Remove.
  'wallet-outbox': async (dir) => {
    const { page } = await newPage({ authenticator: true });
    const address = await createWallet(page);
    const entry = (hash, drops) => ({ blob: 'AA', drops, from: 'rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh', hash, receivedAt: Date.now(), result: 'tecNO_DST', status: 'bounced' });
    const entries = [entry('A'.repeat(64), '1500000'), entry('B'.repeat(64), '0')];
    await page.evaluate((value) => localStorage.setItem('eco:outbox', JSON.stringify(value)), entries);
    await open(page, '/wallet');
    const main = page.locator('main');
    await main.getByRole('heading', { name: 'Waiting to be sent (2)' }).waitFor();
    await main.getByText('Relief claim to relay').waitFor();
    await main.getByText('+1.5 XRP').waitFor();
    // Each row's status badge renders on its own; counting before the second one is drawn read 1.
    await main.getByText('Bounced').nth(1).waitFor();
    assert((await main.getByText('Bounced').count()) === 2, 'both entries are not marked Bounced');
    const remove = main.getByRole('button', { name: 'Remove' });
    assert((await remove.count()) === 2, 'each entry needs its own Remove');
    await proof(dir, page, 'outbox');
    page.once('dialog', (dialog) => dialog.dismiss());
    await remove.first().click();
    assert((await main.getByRole('button', { name: 'Remove' }).count()) === 2, 'Remove deleted without confirmation');
    page.once('dialog', (dialog) => dialog.accept());
    await remove.last().click();
    await main.getByRole('heading', { name: 'Waiting to be sent (1)' }).waitFor();
    const left = JSON.parse(await page.evaluate(() => localStorage.getItem('eco:outbox')));
    // The list is newest first: the dismissed click kept entry B on top, the accepted one removed entry A.
    assert(left.length === 1 && left[0].hash === 'B'.repeat(64), `outbox after Remove: ${JSON.stringify(left)}`);
    await proof(dir, page, 'after-remove');
    return { address, left: left.length };
  },

  // pages/board.tsx, pages/board/[id].tsx, pages/board/author/[address].tsx: a visitor opens one post and its signature
  // checks in the browser; a wallet posts, is refused a report while it has no ledger account, reports someone else's
  // post once after the testnet faucet funds it, and makes its author page public and private again. Every write is a
  // signed request through the real buttons; the only ledger action is the faucet payment.
  board: async (dir) => {
    const visitor = (await newPage()).page;
    await open(visitor, '/board');
    const first = visitor.locator('article').first();
    await first.waitFor();
    assert(
      (await visitor.getByRole('button', { name: /LED board mode/ }).count()) === 0,
      'the LED board mode is back',
    );
    await first.locator('a[href^="/board/"]').first().click();
    await visitor.waitForURL(/\/board\/[0-9A-F]{64}$/);
    await visitor.getByText('Checked in this browser').waitFor();
    await proof(dir, visitor, 'post-page');
    const missing = await visitor.goto(`${baseUrl}/board/${'0'.repeat(64)}`);
    assert(missing?.status() === 404, `unknown post answered ${missing?.status()}`);

    const { page } = await newPage({ authenticator: true });
    const me = await createWallet(page);
    await open(page, '/board');
    const body = `Water at the community hall until 18:00 (${Date.now()})`;
    await page.getByPlaceholder(/What you need, can give, or know/).fill(body);
    await page.getByRole('button', { name: 'Sign and post' }).click();
    const mine = page.locator('article', { hasText: body });
    await mine.waitFor({ timeout: 60_000 });

    // Report a seeded post. A bare key may not report (routes/api/post-reports.ts): the page reads the ledger first and
    // stops before the passkey prompt until the wallet has a funded ledger account. Then the passkey signs and the
    // count is the server's after a reread.
    const other = page.locator('article', { hasNotText: body }).first();
    const otherBody = (await other.locator('p.text-base').innerText()).trim();
    await other.getByRole('button', { name: 'Report possible misinformation' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Report with passkey' }).click();
    await page.getByText(/This wallet is not open on the ledger yet, so nothing was signed/).waitFor({ timeout: 60_000 });
    await proof(dir, page, 'report-unfunded');
    await fundFromFaucet(me);
    await page.getByRole('dialog').getByRole('button', { name: 'Report with passkey' }).click();
    await other.getByText('Reported. Thank you.').waitFor({ timeout: 60_000 });
    await page.locator('article', { hasText: otherBody }).first().getByText(/^Reports: \d+$/).waitFor();
    assert((await mine.getByRole('button', { name: 'Report possible misinformation' }).count()) === 0, 'own post is reportable');
    await proof(dir, page, 'reported');

    // The author page: private until the switch, linked from the post only while public.
    const toggle = page.getByRole('checkbox', { name: /Show all my posts together/ });
    assert(!(await toggle.isChecked()), 'the author page starts public');
    await toggle.check();
    await page.waitForFunction(() => !document.querySelector('input.toggle')?.disabled, undefined, { timeout: 60_000 });
    await open(visitor, '/board');
    await visitor.locator(`article a[href="/board/author/${me}"]`).first().waitFor();
    await open(visitor, `/board/author/${me}`);
    await visitor.locator('article', { hasText: body }).waitFor();
    await proof(dir, visitor, 'author-public');
    await toggle.uncheck();
    await page.waitForFunction(() => !document.querySelector('input.toggle')?.disabled, undefined, { timeout: 60_000 });
    await open(visitor, `/board/author/${me}`);
    await visitor.getByText('This person has not made their posts public').waitFor();
    assert((await visitor.locator('article').count()) === 0, 'a private author page lists posts');
    await proof(dir, visitor, 'author-private');
    return { author: me, reported: otherBody.slice(0, 40) };
  },

  // The surfaces of the transaction redesign (docs/tx/*.md, ROADMAP short-term #4-#11) that no other journey opens.
  // Nothing is signed: each step reads a page, or a route a client other than the UI calls.
  'tx-redesign': async (dir) => {
    // A phone with a wallet: the list comes first, compose is hidden until the Post button opens it.
    const phone = await newPage({ authenticator: true, viewport: NARROW });
    const narrow = phone.page;
    await createWallet(narrow);
    await open(narrow, '/board');
    await narrow.locator('article').first().waitFor();
    const compose = narrow.getByPlaceholder(/What you need, can give, or know/);
    const post = narrow.getByRole('button', { name: 'Post', exact: true });
    assert(await post.isVisible(), 'no Post button on a phone');
    assert(!(await compose.isVisible()), 'compose is open above the list on a phone');
    await proof(dir, narrow, 'board-narrow');
    await post.click();
    await compose.waitFor({ state: 'visible' });
    await proof(dir, narrow, 'board-narrow-compose');

    const { page } = await newPage({ authenticator: true, viewport: WIDE });
    await createWallet(page);
    await open(page, '/board');
    await page.locator('article').first().getByText(/Signed with the poster.s wallet key/).waitFor();
    assert((await page.getByText(/Signed on XRPL/).count()) === 0, 'the old "Signed on XRPL" badge is back');
    await proof(dir, page, 'board-wide');

    await open(page, '/receive');
    const before = await page.getByRole('img', { name: 'Your address QR code' }).getAttribute('src');
    await page.getByRole('textbox', { name: /Amount to ask for/ }).fill('12.5');
    await page.waitForFunction((old) => document.querySelector('img[alt="Your address QR code"]')?.getAttribute('src') !== old, before);
    await proof(dir, page, 'receive-amount-qr');

    await open(page, '/pay');
    await page.getByRole('combobox', { name: 'Network fee' }).waitFor();
    await proof(dir, page, 'pay-fee');

    await open(page, '/relief');
    await page.getByText('Who issues the eligibility credential').waitFor();
    await page.getByText(/This site (accepts|does not accept) its credentials/).waitFor();
    await proof(dir, page, 'relief-issuer-trust');

    const donor = seedAddress(donations[0].from);
    await open(page, `/hanko?address=${donor}`);
    await page.waitForFunction(() => document.querySelectorAll('main .skeleton').length === 0, undefined, { timeout: 120_000 });
    await page.getByText(/^Boxes$/).first().waitFor();
    assert((await page.getByText(/could not be loaded/).count()) === 0, 'stamps could not be loaded');
    await proof(dir, page, 'hanko');
    // The testnet voucher program the A-E checks were run against (docs/tx/tokens.md): flags 0x66, face value set.
    const issuer = 'rLFNFffeJy3mFj62fWFbtt3nSNX2tBrGov';
    await open(page, `/vouchers?issuer=${issuer}`);
    await page.getByText('Face value').first().waitFor();
    await page.getByRole('link', { name: 'Shops: exchange vouchers for XRP' }).waitFor();
    await proof(dir, page, 'vouchers-terms');
    await open(page, `/vouchers/redeem?issuer=${issuer}`);
    await page.getByRole('heading', { name: 'Exchange vouchers for XRP' }).waitFor();
    await page.waitForFunction(() => document.querySelectorAll('main .skeleton').length === 0, undefined, { timeout: 120_000 });
    await proof(dir, page, 'vouchers-redeem');
    await open(page, '/c/amakusa-meals');
    await page.getByText('Matching gifts', { exact: true }).waitFor();
    await proof(dir, page, 'box');

    const did = await page.request.get(`${baseUrl}/did/rHdpvXnCaV2Wx55uLfBWJfscLQVnvoE7fu`);
    assert(did.status() === 200 && (did.headers()['content-type'] ?? '').includes('did+json'), `/did/<issuer> -> ${did.status()}`);
    const doc = await did.json();
    writeFileSync(`${dir}/issuer-did.json`, JSON.stringify(doc, null, 2));
    const stranger = await page.request.get(`${baseUrl}/did/${donor}`);
    assert(stranger.status() === 404, `/did/<donor> -> ${stranger.status()}`);
    const config = await page.request.get(`${baseUrl}/.well-known/did-configuration.json`);
    assert(config.status() === 200, `/.well-known/did-configuration.json -> ${config.status()}`);
    return { did: doc.id };
  },

  anpi: async (dir) => {
    const { page } = await newPage({ authenticator: true });
    const address = await createWallet(page);
    await open(page, '/anpi');
    const note = `verify ${Date.now()}`;
    await page.getByRole('textbox', { name: 'A short note' }).fill(note);
    // Each status button signs and posts at once; there is no separate submit.
    await page.getByRole('button', { name: 'Evacuated' }).click();
    await page.getByRole('img', { name: 'Signed safety report QR code' }).waitFor();
    await proof(dir, page, 'signed');
    let row;
    for (let i = 0; i < 30 && !row; i++) {
      const response = await page.request.get(`${baseUrl}/api/anpi?address=${address}`);
      if (response.status() === 200) row = await response.json();
      else await page.waitForTimeout(1000);
    }
    assert(row?.status === 'EVACUATED' && JSON.stringify(row).includes(note), `api row ${JSON.stringify(row)}`);
    await open(page, `/anpi/${address}`);
    await page.locator('main').getByText(note).first().waitFor();
    await proof(dir, page, 'public-page');
    return { address, row };
  },

  agent: async (dir) => {
    const { page } = await newPage();
    await open(page, '/agent');
    // The first chip names the prefecture once /api/geo answers ("… are in 東京都?"); without one it asks where to give.
    // During an active alert the first chip asks about the alert instead, and this journey FAILs (see features/agent.md).
    const chip = page.getByRole('button', { name: /^Which donation boxes (are in |can I give to)/ });
    await chip.waitFor();
    await chip.click();
    // The step list folds once the answer starts (src/agent/ChatParts.tsx), so the label is in the DOM but may be hidden.
    await page.getByText('Searching donation boxes').first().waitFor({ state: 'attached', timeout: 120_000 });
    await page.getByRole('button', { name: 'Ask' }).waitFor({ state: 'visible' });
    await page.waitForFunction(() => !document.querySelector('[role="log"] .loading'), undefined, { timeout: 120_000 });
    await proof(dir, page, 'answer');
    return { log: (await page.getByRole('log').innerText()).slice(0, 800) };
  },

  status: async (dir) => {
    const { page } = await newPage();
    await open(page, '/status');
    await page.getByText('Latest check').waitFor();
    await page.getByRole('heading', { name: 'Check it yourself' }).waitFor();
    await page.getByText('Last published check').waitFor();
    await proof(dir, page, 'status');
    const health = await page.request.get(`${baseUrl}/api/health`);
    return { health: health.status(), text: (await page.locator('main').innerText()).slice(0, 200) };
  },

  news: async (dir) => {
    const { page } = await newPage();
    // `?pref=` beats the /api/geo IP guess (which picks a prefecture by itself), so the view is the same everywhere.
    await open(page, `/news?pref=${encodeURIComponent('新潟県')}`);
    await page.getByRole('heading', { level: 1, name: 'Alerts' }).waitFor();
    const items = page.locator('main li').filter({ has: page.getByRole('link', { name: 'Official source' }) });
    await items.first().waitFor();
    const niigata = await items.allInnerTexts();
    assert(niigata.some((text) => text.includes('新潟県')), 'no 新潟県 item (seeded landslide alert)');
    await proof(dir, page, 'niigata');
    await page.getByRole('combobox', { name: 'Prefecture' }).selectOption({ label: 'All of Japan' });
    await page.waitForFunction((n) => document.querySelectorAll('main li').length > n, niigata.length);
    await proof(dir, page, 'all-of-japan');
    return { all: await items.count(), niigata: niigata.length };
  },

  // /search finds areas and boxes; a person's address finds nothing (routes/api/search.ts publicAccount).
  search: async (dir) => {
    const { page } = await newPage();
    await open(page, '/search');
    await page.getByRole('searchbox', { name: 'Search' }).fill('熊本');
    const results = page.getByRole('list', { name: 'Search results' });
    const area = results.getByRole('link', { exact: true, name: KUMAMOTO });
    await area.waitFor();
    for (const id of kumamotoIds) await results.locator(`a[href="/c/${id}"]`).waitFor();
    await proof(dir, page, 'kumamoto');
    await area.click();
    await page.waitForURL(/\/area\//);
    for (const id of kumamotoIds) await page.locator(`main a[href="/c/${id}"]`).first().waitFor();
    await proof(dir, page, 'area');
    const areaPage = await page.request.get(`${baseUrl}/area/${encodeURIComponent(KUMAMOTO)}`);
    const unknown = await page.request.get(`${baseUrl}/area/xyz`);
    assert(areaPage.status() === 200 && unknown.status() === 404, `/area/${KUMAMOTO} -> ${areaPage.status()}, /area/xyz -> ${unknown.status()}`);
    const donor = seedAddress(donations[0].from);
    const api = await (await page.request.get(`${baseUrl}/api/search?q=${donor}`)).json();
    assert(api.results?.length === 0, `donor ${donor} is searchable: ${JSON.stringify(api)}`);
    await open(page, '/search');
    await page.getByRole('searchbox', { name: 'Search' }).fill(donor);
    await page.locator('main').getByText('people are never searchable').waitFor({ timeout: 60_000 });
    await proof(dir, page, 'donor');
    return { boxes: kumamotoIds.length, donor };
  },

  toml: async () => {
    const response = await fetch(`${baseUrl}/.well-known/xrp-ledger.toml`);
    const body = await response.text();
    assert(response.status === 200, `HTTP ${response.status}`);
    assert(response.headers.get('content-type')?.startsWith('application/toml'), response.headers.get('content-type'));
    assert(response.headers.get('access-control-allow-origin') === '*', 'no CORS');
    // src/xrpl/domainToml.ts lists the verifier, plus the faucet on testnet when configured; donation boxes are never listed.
    const { verifier } = await (await fetch(`${baseUrl}/api/senbazuru?campaign=amakusa-meals`)).json();
    const accounts = body.match(/\[\[ACCOUNTS\]\]/g)?.length ?? 0;
    assert(verifier ? accounts >= 1 && accounts <= 2 : accounts <= 1, `${accounts} accounts, verifier ${verifier}`);
    assert(!verifier || body.includes(`address = "${verifier}"`), `verifier ${verifier} not listed`);
    assert(!body.includes('/c/'), 'a donation box is listed');
    return { accounts, verifier };
  },

  theme: async (dir) => {
    const { page } = await newPage({ viewport: WIDE });
    await open(page, '/');
    await page.getByRole('button', { name: 'Theme' }).click();
    await page.getByRole('button', { name: 'Dark' }).click();
    assert((await page.getAttribute('html', 'data-theme')) === 'eco-dark', 'data-theme not eco-dark');
    await page.reload();
    assert((await page.getAttribute('html', 'data-theme')) === 'eco-dark', 'dark did not survive reload');
    await proof(dir, page, 'dark');
    await page.getByRole('button', { name: 'Theme' }).click();
    await page.getByRole('button', { name: 'System' }).click();
    assert((await page.getAttribute('html', 'data-theme')) === null, 'System kept a data-theme');
    const stored = await page.evaluate(() => localStorage.getItem('eco:theme'));
    // Too narrow for the header row: the drawer's options; choosing one closes the drawer.
    const { page: narrow } = await newPage({ viewport: NARROW });
    await open(narrow, '/');
    assert((await narrow.getByRole('button', { exact: true, name: 'Theme' }).count()) === 0, 'the header Theme button shows at 360 px');
    const menu = narrow.getByRole('button', { name: 'Open menu' });
    await menu.click();
    await narrow.getByRole('button', { exact: true, name: 'Dark' }).click();
    await narrow.waitForFunction(() => document.querySelector('header button[aria-controls]')?.getAttribute('aria-expanded') === 'false');
    assert((await narrow.getAttribute('html', 'data-theme')) === 'eco-dark', 'drawer: data-theme not eco-dark');
    await narrow.reload();
    assert((await narrow.getAttribute('html', 'data-theme')) === 'eco-dark', 'drawer: dark did not survive reload');
    await proof(dir, narrow, 'drawer-dark');
    return { stored };
  },

  locale: async (dir) => {
    // The server renders Japanese; after hydration a saved choice, else the browser language, picks the locale.
    const html = await (await fetch(new URL('/', baseUrl))).text();
    assert(/<html[^>]*lang="ja/.test(html) && html.includes('災害支援も寄付も'), 'server HTML is not Japanese');
    const seen = {};
    // Every locale's name for the switcher: zh-TW lands on zh-CN, so its label is Chinese.
    const switcher = { name: /Change language|言語を変更|切换语言/ };
    for (const locale of ['ja-JP', 'en-US', 'fr-FR', 'zh-TW']) {
      const { page } = await newPage({ locale, pin: false, viewport: WIDE });
      await open(page, '/');
      await page.waitForFunction(() => document.querySelector('main h2'));
      await page.waitForTimeout(1500); // a saved language is applied right after hydration
      // In the header when the row fits that language's labels, else in the closed drawer: either copy holds the value.
      seen[locale] = await page.getByRole('combobox', { ...switcher, includeHidden: true }).first().inputValue();
      await proof(dir, page, locale);
      await page.context().close();
    }
    // Same key order as the loop above: the comparison is on the JSON text.
    const expected = { 'ja-JP': 'ja-JP', 'en-US': 'en-US', 'fr-FR': 'ja-JP', 'zh-TW': 'zh-CN' };
    assert(JSON.stringify(seen) === JSON.stringify(expected), JSON.stringify(seen));
    // Too narrow for the header row: the switcher is in the Open menu drawer.
    const { page } = await newPage({ locale: 'en-US', pin: false, viewport: NARROW });
    await open(page, '/');
    await page.getByRole('button', { name: 'Open menu' }).click();
    await page.getByRole('combobox', switcher).selectOption('ko-KR');
    await page.reload();
    await page.waitForTimeout(1500);
    const stored = await page.evaluate(() => localStorage.getItem('fbtee:locale'));
    assert(stored === 'ko-KR', `stored ${stored}`);
    await proof(dir, page, 'ko-KR-after-reload');
    return { seen, stored };
  },

  'overflow-360': async (dir) => {
    const { page } = await newPage({ viewport: { height: 740, width: 360 } });
    const paths = await navPaths();
    const wide = [];
    const unreachable = [];
    for (const path of paths) {
      try {
        await open(page, path);
      } catch (error) {
        // One page that never hydrates must not hide the widths of the rest; it still FAILs the journey.
        unreachable.push({ error: String(error.message ?? error).split('\n')[0], path });
        continue;
      }
      await page.waitForTimeout(1500);
      const width = await page.evaluate(() => document.documentElement.scrollWidth);
      if (width > 360) {
        wide.push({ path, width });
        await page.screenshot({ path: `${dir}/${path.replace(/[^a-z0-9]+/gi, '_')}.png` });
      }
    }
    writeFileSync(`${dir}/widths.json`, JSON.stringify({ unreachable, wide }, null, 2));
    assert(!wide.length && !unreachable.length, `at 360px: ${JSON.stringify({ unreachable, wide })}`);
    return { checked: paths.length };
  },

  // Needs PREVIEW_URL (the Service Worker exists only in a build). Offline: the saved home renders with the badge, and a
  // never-saved page gets public/offline.html linking every saved page (OFFLINE_PATHS, ten with /news); /login and /new
  // cannot be submitted, with the reason; back online they can. In en and ja.
  'offline-forms': async (dir) => {
    const words = {
      en: { login: 'You are offline. Signing in needs a connection.', open: 'You are offline. Opening a donation box needs a connection.' },
      ja: { login: '圏外です。ログインには接続が要ります。', open: '圏外です。募金箱を開くには接続が要ります。' },
    };
    const { OFFLINE_PATHS: saved } = await import(new URL('../../../../src/lib/offlinePaths.ts', import.meta.url).href);
    const seen = {};
    for (const [short, locale] of [['en', 'en-US'], ['ja', 'ja-JP']]) {
      const text = words[short];
      // The virtual authenticator's CDP session keeps navigator.onLine true, so the offline screen gets a plain context.
      const plain = await newPage({ locale, pin: false });
      await plain.context.addInitScript((value) => localStorage.setItem('fbtee:locale', value), locale);
      const { context, page } = plain;
      // 1. Pages opened before the signal went.
      await open(page, '/');
      await page.evaluate(() => navigator.serviceWorker.ready);
      await page.reload();
      await page.evaluate(() => navigator.serviceWorker.ready);
      await context.setOffline(true);
      // The saved home now renders offline from the Service Worker, with the header badge; a page that was never saved
      // (a donation box) gets public/offline.html, which must link every saved page.
      await page.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded' });
      await page.getByText(/^(Offline|圏外)(\s|·|$)/).locator('visible=true').first().waitFor({ timeout: 30_000 });
      await page.locator('main a[href^="/c/"]').first().waitFor();
      await proof(dir, page, `${short}-home-offline`);
      await page.goto(`${baseUrl}/c/amakusa-meals`, { waitUntil: 'domcontentloaded' });
      const hrefs = await page.locator('a').evaluateAll((links) => links.map((link) => link.getAttribute('href')));
      await proof(dir, page, `${short}-offline-html`);
      // Checked after the forms, so a missing link does not hide whether the forms work.
      const unlinked = saved.filter((path) => !hrefs.includes(path));
      await context.setOffline(false);
      // 2. The two forms, online first, then the signal goes and comes back (in a context with a passkey authenticator).
      const withKey = await newPage({ authenticator: true, locale, pin: false });
      await withKey.context.addInitScript((value) => localStorage.setItem('fbtee:locale', value), locale);
      const { context: keyContext, page: keyPage } = withKey;
      await keyPage.goto(`${baseUrl}/login`);
      await open(keyPage, '/login');
      const login = keyPage.locator('form:not([method="dialog"]) button[type="submit"]').last();
      await login.waitFor();
      assert(await login.isEnabled(), `${short}: Sign in is disabled online`);
      await keyContext.setOffline(true);
      await keyPage.getByText(text.login).waitFor();
      assert(await login.isDisabled(), `${short}: Sign in stays enabled offline`);
      await proof(dir, keyPage, `${short}-login-offline`);
      await keyContext.setOffline(false);
      await keyPage.getByText(text.login).waitFor({ state: 'hidden' });
      assert(await login.isEnabled(), `${short}: Sign in stays disabled after the signal returns`);
      // /new needs a signed-in organizer and a wallet.
      await open(keyPage, '/login');
      await keyPage.getByRole('textbox', { name: /Email|メール/ }).fill(ORGANIZER.email);
      await keyPage.getByLabel(/Password|パスワード/).fill(ORGANIZER.password);
      await login.click();
      await keyPage.waitForURL(`${baseUrl}/`);
      await createWallet(keyPage);
      await open(keyPage, '/new');
      await keyPage.getByRole('textbox').first().fill('Offline check');
      const submit = keyPage.locator('form:not([method="dialog"]) button[type="submit"]').last();
      await submit.waitFor();
      assert(await submit.isEnabled(), `${short}: Open is disabled online with a title`);
      await keyContext.setOffline(true);
      await keyPage.getByText(text.open).waitFor();
      assert(await submit.isDisabled(), `${short}: Open stays enabled offline`);
      await proof(dir, keyPage, `${short}-new-offline`);
      await keyContext.setOffline(false);
      await keyPage.getByText(text.open).waitFor({ state: 'hidden' });
      assert(await submit.isEnabled(), `${short}: Open stays disabled after the signal returns`);
      seen[short] = { links: hrefs.length, unlinked };
    }
    const gaps = Object.entries(seen).filter(([, { unlinked }]) => unlinked.length > 0);
    assert(gaps.length === 0, `public/offline.html links no ${gaps.map(([short, { unlinked }]) => `${short}: ${unlinked}`)} of the saved pages`);
    return seen;
  },

  offline: async (dir) => {
    const { context, page } = await newPage();
    await open(page, '/pay');
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload(); // the page is now controlled, so its own requests go through the Service Worker
    await page.evaluate(() => navigator.serviceWorker.ready);
    await context.setOffline(true);
    const seen = {};
    for (const path of ['/pay', '/receive', '/anpi', '/wallet']) {
      const response = await page.goto(`${baseUrl}${path}`, { waitUntil: 'domcontentloaded' });
      assert(response?.fromServiceWorker(), `${path} did not come from the Service Worker`);
      // The badge's text is "Offline" then "· saved <when>" with no space between once a saved page knows its age
      // (src/ui/Header.tsx), plain "Offline" before.
      await page.getByText(/^Offline(\s|·|$)/).locator('visible=true').first().waitFor();
      // Record what each page says; /receive without a wallet is its heading plus the wallet prompt.
      await page.waitForFunction(() => document.querySelector('main')?.innerText.trim().length > 0);
      seen[path] = (await page.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 80);
      await proof(dir, page, path.slice(1));
    }
    try {
      const response = await page.goto(`${baseUrl}/c/amakusa-meals`, { waitUntil: 'domcontentloaded' });
      seen['/c/amakusa-meals'] = `${response?.status()} ${(await page.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 100)}`;
    } catch (error) {
      seen['/c/amakusa-meals'] = String(error).split('\n')[0];
    }
    await proof(dir, page, 'not-precached');
    return { seen };
  },

  // A passkey wallet (virtual authenticator with PRF) funded from the testnet faucet, against things built on the
  // ledger from new faucet accounts only: a credential and a bonus Check waiting for it, its own Tickets, and a
  // relief claim signed "offline" on a proxy's Ticket. The claim names a made-up ECO_DAIRI credential, so relaying it
  // ends tecBAD_CREDENTIALS; what is checked is the screen, not the claim. Testnet only; ~3 min.
  'passkey-funded': async (dir) => {
    const { autofill, createRpcClient, NETWORK_PRESETS, submitAndWait } = await import('xrp-dev/client');
    const src = (path) => import(new URL(`../../../../src/${path}`, import.meta.url).href);
    const [{ bonusCheckTx }, { buildOfflineClaim }, { readObjects }, { rippleTime }, { readEscrows, trustSetRlusdTx }, keys, { ticketCreateTx }, { credentialCreateTx }, { rlusdIssuer }] =
      await Promise.all(['campaign/bonus.ts', 'relief/offlineClaim.ts', 'xrpl/account.ts', 'xrpl/rippleTime.ts', 'xrpl/escrow.ts', 'xrpl/keys.ts', 'xrpl/offline.ts', 'xrpl/credential.ts', 'xrpl/rlusd.ts'].map(src));
    const client = createRpcClient({ url: NETWORK_PRESETS['xrpl:testnet'].rpc });
    const fresh = () => {
      const keypair = keys.keypairFromEntropy(crypto.getRandomValues(new Uint8Array(16)), 'ed25519');
      return { address: keypair.address, sign: (tx) => keys.signTransaction(keypair, tx) };
    };
    const submit = async (wallet, tx, what) => {
      const { transaction_result: result } = await submitAndWait(client, wallet.sign(await autofill(client, tx)).tx_blob);
      assert(result === 'tesSUCCESS', `${what}: ${result}`);
    };

    const { context, errors, page } = await newPage({ authenticator: true });
    const me = await createWallet(page);
    const [box, sponsor, proxy, owner, household] = [fresh(), fresh(), fresh(), fresh(), fresh()];
    await Promise.all([me, ...[box, sponsor, proxy, owner, household].map((w) => w.address)].map(fundFromFaucet));
    await submit(box, trustSetRlusdTx({ account: box.address, issuer: rlusdIssuer('xrpl:testnet') }), 'trust line');
    // A box really issues UKETORI (src/xrpl/issuers.ts BOX_ISSUED); a SENBAZURU counts only from xrp.eco's verifier.
    await submit(box, credentialCreateTx({ issuer: box.address, kind: 'UKETORI', link: 'xrp.eco/uketori/v1/journey', subject: me }), 'credential');
    const now = Math.floor(Date.now() / 1000);
    await submit(sponsor, bonusCheckTx({ box: box.address, recipient: { donor: me, hash: 'A'.repeat(64), rank: 1 }, rule: { bonusDrops: 500_000n, cashByUnix: now + 86_400 }, sponsor: sponsor.address }), 'bonus check');
    await submit(proxy, ticketCreateTx(proxy.address), 'proxy tickets');
    const condition = `A0258020${'EF'.repeat(32)}810101`;
    await submit(owner, { Account: owner.address, Amount: '3000000', CancelAfter: rippleTime(new Date(Date.now() + 86_400_000)), Condition: condition, Destination: household.address, TransactionType: 'EscrowCreate' }, 'escrow');
    const [escrow] = await readEscrows(client, household.address, (e) => e.Account === owner.address);
    const [ticket] = (await readObjects(client, proxy.address, 'ticket')).map((t) => t.TicketSequence);
    const claim = proxy.sign(buildOfflineClaim({ credentialId: 'D'.repeat(64), fulfillment: `A0228020${'F'.repeat(64)}`, grant: { condition, owner: owner.address, sequence: escrow.sequence }, proxy: proxy.address, ticket })).tx_blob;

    // (1) /wallet: what is waiting is listed and taken with the passkey.
    await open(page, '/wallet');
    const main = page.locator('main');
    await main.getByText('1 credentials are waiting for you to accept.').waitFor({ timeout: 90_000 });
    await page.getByRole('button', { name: 'Receive the bonus' }).waitFor();
    await proof(dir, page, 'waiting');
    // A box-issued credential is never accepted with the others (acceptsTogether), so it gets its own button.
    await page.getByRole('button', { name: 'Accept this one' }).click();
    await page.getByRole('button', { name: 'Accept this one' }).waitFor({ state: 'detached', timeout: 90_000 });
    // Once seen: the cash landed but the list still showed the Check after 90 s, so record it instead of hiding it.
    const cash = page.getByRole('button', { name: 'Receive the bonus' });
    await cash.click();
    const cashListStale = await cash.waitFor({ state: 'detached', timeout: 30_000 }).then(() => false, () => true);
    if (cashListStale) {
      await proof(dir, page, 'cash-stale');
      await open(page, '/wallet');
    }
    await main.getByText('Voucher recipient').first().waitFor();
    assert((await cash.count()) === 0, 'the bonus Check is still listed after cashing');
    await open(page, '/pay');
    await page.getByRole('button', { name: /Add 5 payments/ }).click();
    await main
      .locator('.stat', { hasText: 'Payments you can make without signal' })
      .getByText('5', { exact: true })
      .waitFor({ timeout: 90_000 });
    await open(page, '/wallet');
    await main.getByText('Payments you can make without signal: 5').waitFor({ timeout: 60_000 });
    // Offline, the page already open keeps what it read.
    await context.setOffline(true);
    await page.waitForTimeout(2000);
    await main.getByText('Payments you can make without signal: 5').waitFor();
    await proof(dir, page, 'wallet-offline');

    // (2) /receive offline: the claim is checked and queued without signal, then relayed once back online.
    await context.setOffline(false);
    await open(page, '/receive');
    await context.setOffline(true);
    await page.getByLabel('Paste a code').fill(claim);
    await page.getByRole('button', { exact: true, name: 'Read' }).click();
    await main.getByText(`Signed by ${proxy.address}`).waitFor();
    await main.getByText(`It finishes escrow ${escrow.sequence} of ${owner.address}.`).waitFor();
    await main.getByText('Relief claim to relay').first().waitFor();
    await proof(dir, page, 'claim-offline');
    await context.setOffline(false);
    await main.getByRole('alert').getByText('tecBAD_CREDENTIALS').waitFor({ timeout: 90_000 });
    await proof(dir, page, 'claim-relayed');
    // Chromium logs a public node's rate limit itself; the app then fails over, which the screens above prove.
    const rateLimited = /^WebSocket connection to 'wss:\/\/[^']+' failed: Error during WebSocket handshake: Unexpected response code: 429$/;
    const real = errors.filter((e) => !/ERR_INTERNET_DISCONNECTED|Failed to fetch|NetworkError/.test(e) && !rateLimited.test(e));
    assert(real.length === 0, `page errors: ${real.join(' | ').slice(0, 300)}`);
    return { cashListStale, claim: { escrow: escrow.sequence, proxy: proxy.address }, me };
  },
};

for (const name of names) {
  const dir = `${evidence}/${name}`;
  mkdirSync(dir, { recursive: true });
  const journey = journeys[name];
  if (!journey) {
    console.log(`FAIL ${name} — unknown journey`);
    failed++;
    continue;
  }
  const started = Date.now();
  try {
    const result = await journey(dir);
    writeFileSync(`${dir}/result.json`, JSON.stringify({ ok: true, result }, null, 2));
    console.log(`PASS ${name} (${Math.round((Date.now() - started) / 1000)} s)`);
  } catch (error) {
    failed++;
    writeFileSync(`${dir}/result.json`, JSON.stringify({ error: String(error), ok: false }, null, 2));
    console.log(`FAIL ${name} — ${String(error.message ?? error).split('\n')[0].slice(0, 300)}`);
    const pages = browser.contexts().flatMap((context) => context.pages());
    for (const [i, page] of pages.entries()) await page.screenshot({ fullPage: true, path: `${dir}/failed-${i}.png` }).catch(() => {});
  }
  for (const context of browser.contexts()) await context.close();
}
await browser.close();
process.exit(failed ? 1 : 0);
