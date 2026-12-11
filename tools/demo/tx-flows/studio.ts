/* eslint-disable no-console -- a command-line tool whose output is the report */
// The camera for tools/demo/tx-videos.ts. Each device is a browser context that Playwright records page by page;
// `film` points the camera at one page, and only those spans are cut out and joined, in the order they were filmed.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Browser, BrowserContext, Locator, Page } from 'playwright';

export const SIZE = { height: 720, width: 1280 };
const RPC = 'https://s.altnet.rippletest.net:51234';
const CLIO = 'https://clio.altnet.rippletest.net:51234';
export const EXPLORER = 'https://testnet.xrpl.org/transactions';

export type Proof = {
  account: string;
  destination?: string;
  hash: string;
  result: string;
  type: string;
  what: string;
};

export type Flow = {
  name: string;
  run: (studio: Studio) => Promise<void>;
  title: string;
};

export type Device = { context: BrowserContext; label: string; page: Page };

type Span = { from: number; page: Page; to?: number };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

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

type LedgerTx = {
  Account: string;
  Destination?: string;
  TransactionType: string;
  meta?: { TransactionResult: string };
  validated?: boolean;
};

// A dot that follows the pointer and grows on a click, so a viewer sees what was pressed.
const cursorScript = () => {
  addEventListener('DOMContentLoaded', () => {
    const dot = document.createElement('div');
    Object.assign(dot.style, {
      background: 'rgba(255, 196, 0, 0.55)',
      border: '2px solid rgba(255, 140, 0, 0.9)',
      borderRadius: '50%',
      height: '26px',
      left: '-40px',
      pointerEvents: 'none',
      position: 'fixed',
      top: '-40px',
      transform: 'translate(-50%, -50%)',
      transition: 'transform 120ms',
      width: '26px',
      zIndex: '2147483647',
    });
    document.body.appendChild(dot);
    addEventListener('mousemove', (event) => {
      dot.style.left = `${event.clientX}px`;
      dot.style.top = `${event.clientY}px`;
    });
    addEventListener('mousedown', () => (dot.style.transform = 'translate(-50%, -50%) scale(1.8)'));
    addEventListener('mouseup', () => (dot.style.transform = 'translate(-50%, -50%) scale(1)'));
  });
};

// The bar grows for as long as the card is held: a still page sends the recorder no frames, and a card drawn before
// the recording started would otherwise be missing from the video.
const card = (
  title: string,
  lines: Array<string>,
  label: string,
  seconds: number,
) => `<!doctype html><meta charset="utf-8">
<body style="margin:0;height:100vh;display:flex;flex-direction:column;justify-content:center;padding:0 80px;
font:24px/1.5 system-ui,'Hiragino Sans',sans-serif;background:#0f172a;color:#f8fafc">
<p style="margin:0 0 8px;color:#fbbf24;font-size:20px;letter-spacing:.08em">${label}</p>
<h1 style="margin:0 0 24px;font-size:46px">${title}</h1>
${lines.map((line) => `<p style="margin:4px 0">${line}</p>`).join('')}
<div style="position:fixed;left:0;bottom:0;height:6px;background:#fbbf24;animation:grow ${seconds}s linear forwards"></div>
<style>@keyframes grow{from{width:0}to{width:100%}}</style>`;

// The dev trigger token of the local verify-eco copy or checkout dev server serving `base`.
const findDevTriggerToken = (base: string): string | null => {
  if (process.env.VOID_DEV_TRIGGER_TOKEN) {
    return process.env.VOID_DEV_TRIGGER_TOKEN;
  }

  const verifyRoot = process.env.VERIFY_TMP ?? '/tmp/eco-verify';

  if (existsSync(verifyRoot)) {
    for (const entry of readdirSync(verifyRoot)) {
      const stateFile = join(verifyRoot, entry, 'state.env');

      if (!existsSync(stateFile)) {
        continue;
      }

      const content = readFileSync(stateFile, 'utf8');
      const baseMatch = /^BASE_URL='([^']+)'/m.exec(content);
      const appMatch = /^APP='([^']+)'/m.exec(content);

      if (baseMatch?.[1]?.replace(/\/$/, '') === base && appMatch?.[1]) {
        const tokenFile = join(appMatch[1], '.void', 'dev-trigger-token');

        if (existsSync(tokenFile)) {
          return readFileSync(tokenFile, 'utf8').trim();
        }
      }
    }
  }

  const localToken = join(process.cwd(), '.void', 'dev-trigger-token');

  return existsSync(localToken) ? readFileSync(localToken, 'utf8').trim() : null;
};

// Fires one cron of the dev server serving `base` once, at `scheduledTime` (crons/periodic.ts picks its jobs by the
// minute of that time).
export const runCron = async (base: string, cron: string, scheduledTime = Date.now()) => {
  const token = findDevTriggerToken(base);

  if (!token) {
    throw new Error(
      `no dev trigger token for ${base}: set VOID_DEV_TRIGGER_TOKEN or film a verify-eco copy`,
    );
  }

  const res = await fetch(`${base}/__void/scheduled`, {
    body: JSON.stringify({ cron, scheduledTime }),
    headers: { 'content-type': 'application/json', 'x-void-dev-trigger': token },
    method: 'POST',
  });

  if (!res.ok) {
    throw new Error(`/__void/scheduled answered ${res.status}: ${await res.text()}`);
  }
};

// Runs the ledger indexer (crons/ledger.ts) once for `boxAddress`, so the box page's donors and payouts include what
// the take just sent.
export const indexBoxLedger = async (base: string, boxAddress: string) => {
  await fetch(`${base}/api/ledger-touch`, {
    body: JSON.stringify({ accounts: [boxAddress] }),
    headers: { 'content-type': 'application/json' },
    method: 'POST',
  }).catch(() => undefined);

  await runCron(base, '*/2 * * * *');
};

export class Studio {
  readonly proofs: Array<Proof> = [];
  private readonly devices: Array<Device> = [];
  private readonly spans: Array<Span> = [];
  private readonly starts = new Map<Page, number>();
  private current?: Span;
  private hidden = 0;
  private cards?: BrowserContext;

  constructor(
    private readonly browser: Browser,
    readonly base: string,
    private readonly work: string,
    private readonly pace = 1,
  ) {
    rmSync(work, { force: true, recursive: true });
    mkdirSync(work, { recursive: true });
  }

  hold = (seconds: number) => sleep(seconds * 1000 * this.pace);

  // A page's recording starts at its first painted frame, not when the page was made: a page left blank until much
  // later would put every cut too late. So each page paints at once, and its clock starts after that frame.
  private async track(page: Page) {
    page.setDefaultTimeout(90_000);
    await page.setContent('<body style="margin:0;background:#0f172a"></body>');
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    this.starts.set(page, Date.now());

    return page;
  }

  // A browser of its own: its own storage (wallet, session), with a virtual passkey authenticator that has PRF.
  async device(label: string): Promise<Device> {
    const context = await this.browser.newContext({
      locale: 'en-US',
      recordVideo: { dir: `${this.work}/${this.devices.length}`, size: SIZE },
      viewport: SIZE,
    });
    await context.addInitScript(() => {
      if (!localStorage.getItem('fbtee:locale')) {
        localStorage.setItem('fbtee:locale', 'en-US');
      }
    });
    await context.addInitScript(cursorScript);
    const page = await this.track(await context.newPage());
    const cdp = await context.newCDPSession(page);
    await cdp.send('WebAuthn.enable');
    await cdp.send('WebAuthn.addVirtualAuthenticator', {
      options: {
        automaticPresenceSimulation: true,
        hasPrf: true,
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        protocol: 'ctap2',
        transport: 'internal',
      },
    });
    const device = { context, label, page };
    this.devices.push(device);

    return device;
  }

  // Points the camera at `page` from now on.
  film(page: Page) {
    if (this.current?.page === page && this.current.to === undefined) {
      return;
    }

    this.cut();

    if (this.hidden === 0) {
      this.current = { from: Date.now() - (this.starts.get(page) ?? Date.now()), page };
    } else {
      this.current = { from: -1, page };
    }
  }

  private cut() {
    const span = this.current;

    if (span && span.to === undefined && span.from >= 0) {
      span.to = Date.now() - (this.starts.get(span.page) ?? Date.now());
      this.spans.push(span);
    }
  }

  // Work nobody needs to watch (setup, the recovery words, waiting on the ledger) is left out of the video.
  async off<T>(work: () => Promise<T>): Promise<T> {
    if (this.hidden++ === 0) {
      this.cut();
    }

    try {
      return await work();
    } finally {
      if (--this.hidden === 0 && this.current) {
        const page = this.current.page;
        this.current = { from: Date.now() - (this.starts.get(page) ?? Date.now()), page };
      }
    }
  }

  // A title card between steps: what is about to happen, in plain words.
  async card(
    title: string,
    lines: Array<string> = [],
    label = 'xrpeco · XRPL testnet',
    seconds = 3.5,
  ) {
    this.cards ??= await this.browser.newContext({
      recordVideo: { dir: `${this.work}/cards`, size: SIZE },
      viewport: SIZE,
    });
    const page = await this.track(await this.cards.newPage());
    await page.setContent(card(title, lines, label, seconds * this.pace));
    this.film(page);
    await this.hold(seconds);
  }

  // Opens an app path and waits until React owns <main> in English: the server renders Japanese and the client
  // switches after hydration (src/lib/LocaleContext.tsx), which draws the page again and drops what came before.
  async open(page: Page, path: string) {
    await page.bringToFront();
    await page.goto(`${this.base}${path}`, { timeout: 120_000, waitUntil: 'domcontentloaded' });
    await page.waitForFunction(
      () => {
        const main = document.querySelector('main');

        return (
          main !== null &&
          Object.keys(main).some((key) => key.startsWith('__reactFiber')) &&
          document.documentElement.lang.startsWith('en')
        );
      },
      undefined,
      { timeout: 120_000 },
    );
    await page
      .locator('main .skeleton')
      .first()
      .waitFor({ state: 'detached', timeout: 10_000 })
      .catch(() => undefined);
  }

  // Shows `page` at `path`, loaded off camera.
  async show(device: Device, path: string, seconds = 1.5) {
    await this.off(() => this.open(device.page, path));
    this.film(device.page);
    await this.hold(seconds);
  }

  // Moves the pointer onto `target`, waits for it to be enabled, clicks, and lets the result settle.
  async click(target: Locator, seconds = 1) {
    await target.waitFor();
    const end = Date.now() + 90_000;

    while (!(await target.isEnabled())) {
      if (Date.now() > end) {
        throw new Error('a control stayed disabled for 90 s');
      }

      await sleep(200);
    }

    await target.scrollIntoViewIfNeeded();
    const box = await target.boundingBox();

    if (box) {
      await target.page().mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 15 });
    }

    await this.hold(0.4);
    await target.click();
    await this.hold(seconds);
  }

  async fill(target: Locator, text: string, seconds = 0.5) {
    await target.waitFor();
    await target.scrollIntoViewIfNeeded();
    await target.fill('');
    await target.pressSequentially(text, { delay: 35 });
    await this.hold(seconds);
  }

  // A new PRF passkey wallet; its recovery words are never filmed.
  async createWallet(device: Device) {
    return this.off(async () => {
      const { page } = device;
      await this.open(page, '/wallet');
      await page.getByRole('button', { name: /^(Create wallet|ウォレットを作る)$/ }).click();
      await page.getByRole('button', { name: /^(I wrote it down|書き留めました)$/ }).click();
      await page.locator('ol.font-mono').waitFor({ state: 'detached' });
      const stored = await page.evaluate(() => localStorage.getItem('eco:wallet'));

      if (!stored) {
        throw new Error('no wallet in storage');
      }

      // SAFETY: the wallet record the app writes (src/xrpl/walletStore.ts, `eco:wallet`) always has its address.
      const { address } = JSON.parse(stored) as { address: string };
      await this.open(page, '/wallet');

      return address;
    });
  }

  // Funds an address from the public testnet faucet, off camera, and waits for a validated account.
  async fund(address: string) {
    await this.off(async () => {
      await fetch('https://faucet.altnet.rippletest.net/accounts', {
        body: JSON.stringify({ destination: address }),
        headers: { 'content-type': 'application/json' },
        method: 'POST',
      });

      for (let tries = 0; tries < 40; tries++) {
        const info = await rpc<{ account_data?: unknown }>('account_info', {
          account: address,
          ledger_index: 'validated',
        }).catch(() => ({ account_data: undefined }));

        if (info.account_data) {
          return;
        }

        await sleep(3000);
      }

      throw new Error(`the faucet did not fund ${address}`);
    });
  }

  async signIn(device: Device, email: string, password: string) {
    await this.off(async () => {
      const { page } = device;
      await this.open(page, '/login');
      await page.getByRole('textbox', { name: 'Email' }).fill(email);
      await page.getByRole('textbox', { name: 'Password' }).fill(password);
      await page.getByRole('button', { exact: true, name: 'Sign in' }).click();
      await page.waitForURL(`${this.base}/`);
    });
  }

  // The validated transaction, read from a rippled node (Clio as the fallback for older ledgers).
  async ledgerTx(hash: string): Promise<LedgerTx> {
    for (let tries = 0; tries < 40; tries++) {
      for (const url of [RPC, CLIO]) {
        const tx = await rpc<LedgerTx>('tx', { transaction: hash }, url).catch(() => undefined);

        if (tx?.validated && tx.meta) {
          return tx;
        }
      }

      await sleep(3000);
    }

    throw new Error(`${hash} was not validated`);
  }

  // The newest validated transaction of `type` sent by `account`, for steps whose page shows no hash.
  async newestTx(account: string, type: string, after = 0) {
    for (let tries = 0; tries < 40; tries++) {
      const reply = await rpc<{
        transactions?: Array<{
          hash?: string;
          tx_json?: { TransactionType: string; hash?: string };
          validated: boolean;
        }>;
      }>('account_tx', { account, api_version: 2, forward: false, limit: 20 }).catch(() => ({
        transactions: [],
      }));
      const found = reply.transactions?.find(
        (entry) => entry.validated && entry.tx_json?.TransactionType === type,
      );
      const hash = found?.hash ?? found?.tx_json?.hash;

      if (hash && !this.proofs.some((proof) => proof.hash === hash) && tries >= after) {
        return hash;
      }

      await sleep(3000);
    }

    throw new Error(`no validated ${type} from ${account}`);
  }

  // Checks `hash` on the ledger, then films its page on the testnet explorer (drawn off camera: it can take 15 s and
  // its cookie banner covers the heading).
  async explorer(device: Device, hash: string, what: string, expect = 'tesSUCCESS', seconds = 5) {
    const tx = await this.off(() => this.ledgerTx(hash));
    const result = tx.meta?.TransactionResult ?? 'unknown';

    if (result !== expect) {
      throw new Error(`${what}: ${hash} is ${result}, expected ${expect}`);
    }

    this.proofs.push({
      account: tx.Account,
      destination: tx.Destination,
      hash,
      result,
      type: tx.TransactionType,
      what,
    });
    console.log(`  ${tx.TransactionType} ${result} ${hash} (${what})`);
    const page = await this.track(await device.context.newPage());
    await this.off(async () => {
      await page.goto(`${EXPLORER}/${hash}`, { timeout: 120_000, waitUntil: 'domcontentloaded' });
      await page
        .getByText(expect === 'tesSUCCESS' ? /^(Success|成功)$/ : new RegExp(expect.slice(3), 'i'))
        .first()
        .waitFor({ timeout: 60_000 })
        .catch(() => undefined);
      await page.addStyleTag({ content: '[class*="osano-cm-"] { display: none !important; }' });
    });
    this.film(page);
    await this.hold(seconds);
    await page.close();
    this.film(device.page);
  }

  // Ends the take: closes every browser, then cuts the filmed spans out of the page videos and joins them.
  async finish(file: string) {
    this.cut();
    const videos = new Map<Page, string>();
    const pages = [...this.starts.keys()];
    const paths = await Promise.all(pages.map((page) => page.video()?.path()));
    pages.forEach((page, index) => {
      const path = paths[index];

      if (path) {
        videos.set(page, path);
      }
    });
    await Promise.all([...this.devices.map(({ context }) => context.close()), this.cards?.close()]);

    const parts: Array<string> = [];

    for (const [index, span] of this.spans.entries()) {
      const source = videos.get(span.page);
      const length = ((span.to ?? 0) - span.from) / 1000;

      if (!source || length < 0.2) {
        continue;
      }

      const part = `${this.work}/part-${String(index).padStart(3, '0')}.mp4`;
      execFileSync('ffmpeg', [
        '-y',
        '-loglevel',
        'error',
        '-ss',
        String(Math.max(0, span.from / 1000)),
        '-i',
        source,
        '-t',
        String(length),
        '-vf',
        `fps=25,scale=${SIZE.width}:${SIZE.height}:force_original_aspect_ratio=decrease,pad=${SIZE.width}:${SIZE.height}:(ow-iw)/2:(oh-ih)/2,format=yuv420p`,
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '20',
        '-an',
        part,
      ]);
      parts.push(part);
    }

    const list = `${this.work}/parts.txt`;
    // The concat demuxer reads a list's paths relative to the list itself.
    writeFileSync(list, parts.map((part) => `file '${resolve(part)}'`).join('\n'));
    execFileSync('ffmpeg', [
      '-y',
      '-loglevel',
      'error',
      '-f',
      'concat',
      '-safe',
      '0',
      '-i',
      list,
      '-c',
      'copy',
      file,
    ]);
  }
}
