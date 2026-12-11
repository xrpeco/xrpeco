// Records the relief demo (runs and scenes in docs/demo/script.md) scene by scene against a
// live deployment, one 1920×1080 mp4 per scene with a .json of what the pointer went to and the screen
// language, plus hashes.json with every testnet transaction the scenes sent.
//
//   vpx tools/demo/record.ts [--url https://xrp.eco] [--out tools/demo/out] [--locale ja-JP]
//                            [--pace 1] [--scenes intro,eligibility,...] [--no-cursor] [--headed]
//                            [--storage-state <signed-in browser>] [--storage-state-2 <second staff member>]
//                            [--credential-tx <hash>] [--credential-household <id>] [--return-tx <hash>]
//                            [--escrow-tx <hash>] [--verify-tx <EscrowCreate hash>] [--preflight]
//
// The takes of one video show the app in one language (--locale; assemble-v2.ts does not check, so each beat's
// clip.file must name a run in the right language). Filming is in runs
// (docs/demo/script.md, "撮り方"): the scenes of a run hand the claim codes to the next, and `anpi` posts a safety
// report, so it is filmed on a build of one's own and never on the public deployment.
//
//   vpx tools/demo/record.ts --preflight --storage-state tools/demo/out/staff.json   # reads only
//   vpx tools/demo/record.ts --out tools/demo/out/film30 --storage-state … --storage-state-2 … --scenes eligibility,credential,alerts,verify,box
//   vpx tools/demo/record.ts --out tools/demo/out/film31 --storage-state … --scenes escrow,refusal,claim,expiry
//   vpx tools/demo/record.ts --out tools/demo/out/film32 --storage-state … --scenes escrow,self-return
//   vpx tools/demo/record.ts --url <a build of one's own> --out tools/demo/out/film11 --scenes anpi
//   vpx tools/demo/record.ts --out tools/demo/out/film14 --scenes threat,outro   # the plain style only
//
// offline-claim and voucher are not in the video now: their steps go by the English words of the pages.
// offline-claim needs 67–90 s of setup, longer than the 60 s global escrow, so it cannot share a run with expiry;
// voucher starts from a new wallet, stops on one left by an earlier scene, and opens one more public box on the
// deployment each run.
//
// --pace multiplies every hold (2 = twice as slow). Scenes run in order and hand cookies and localStorage (the claim
// codes) to the next one, so escrow → refusal → claim → expiry must run in one invocation. Testnet only: the
// relief steps sign with the server's demo accounts (RELIEF_DEMO_SEED), never with a browser wallet; `refusal` signs
// with a new wallet from the public faucet that holds no credential.
/* eslint-disable no-console -- a command-line tool whose output is the report */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { type Browser, type BrowserContext, chromium, type Locator, type Page } from 'playwright';
import * as v from 'valibot';
import { autofill, createRpcClient, NETWORK_PRESETS, submitAndWait } from 'xrp-dev/client';
import { users } from '../../db/demo/data.ts';
import { type Check, readReliefStatus, reliefChecks } from '../../src/demo/reliefReadiness.ts';
import { MOCK_HOUSEHOLDS } from '../../src/demo/scenario.ts';
import { E2E_TOKEN_HEADER } from '../../src/lib/turnstile.ts';
import { type LedgerGrant, buildClaimTx } from '../../src/relief/engine.ts';
import { keypairFromEntropy, signTransaction } from '../../src/xrpl/keys.ts';
import { historyClient } from '../../src/xrpl/serverClient.ts';

const { values: args } = parseArgs({
  allowNegative: true,
  options: {
    cursor: { default: true, type: 'boolean' },
    headed: { default: false, type: 'boolean' },
    locale: { default: 'ja-JP', type: 'string' },
    out: { default: 'tools/demo/out', type: 'string' },
    pace: { default: '1', type: 'string' },
    'credential-household': { type: 'string' },
    'credential-tx': { type: 'string' },
    'escrow-tx': { type: 'string' },
    'verify-tx': { type: 'string' },
    'return-tx': { type: 'string' },
    preflight: { default: false, type: 'boolean' },
    'storage-state': { type: 'string' },
    'storage-state-2': { type: 'string' },
    scenes: { type: 'string' },
    url: { default: 'https://xrp.eco', type: 'string' },
  },
});

const BASE = args.url.replace(/\/$/, '');
const PACE = Number(args.pace);
const SIZE = { height: 720, width: 1280 };

// The page lays out at SIZE and is drawn this much larger, so a frame is 1920×1080 and text stays sharp when the
// camera moves in. Chromium then takes pointer coordinates in the drawn size, not in CSS px, so Locator.click,
// check and hover would miss: `press`, `tick` and `show` scale the point themselves.
const DRAW = 1.5;
const FRAME = { height: SIZE.height * DRAW, width: SIZE.width * DRAW };
const HOUSEHOLD = 'hh-sato';
// Where that household lives (墨田区京島): the shelter map opens here, not at the prefecture's centre.
const HOME = { lat: 35.7183, lng: 139.8178 };

// TURNSTILE_E2E_TOKEN (from the environment, never printed) makes the deploy hand this browser Turnstile's test keys,
// so the faucet is not stopped by a challenge (src/lib/turnstile.ts). The header goes to the deploy's origin only:
// extraHTTPHeaders would also send it to the XRPL nodes and the challenge host, whose CORS preflight refuses it.
// Routes miss the Service Worker's own fetches (src/sw.ts serves pages network-first), so the worker is blocked while
// the token is in use unless `anpi` (which reloads while offline) is among the selected scenes.
const e2eToken = process.env.TURNSTILE_E2E_TOKEN;

const passTurnstile = async (context: BrowserContext) => {
  if (!e2eToken) {
    return;
  }

  const { origin } = new URL(BASE);

  await context.route(
    (url) => url.origin === origin,
    (route) =>
      route.continue({ headers: { ...route.request().headers(), [E2E_TOKEN_HEADER]: e2eToken } }),
  );
};

// A household with no eligibility credential on the ledger yet, so the scene sends a new CredentialCreate. The
// credential is the household's for good: once issued, pick another (check with account_objects type=credential) or
// leave this at HOUSEHOLD to film only the "issued" state.
const CREDENTIAL_HOUSEHOLD = args['credential-household'] ?? HOUSEHOLD;

// Once the issuer has a SignerList (tools/demo/relief-accounts.ts --multisig), a credential needs two of its three
// signers (src/relief/cosign.ts): one staff member asks for it and a different one approves.
// --storage-state and --storage-state-2 are their signed-in browsers; without a file, an instance with the demo seed
// (db/demo/data.ts) signs in its admin (first) and organizer (second), and the admin makes the organizer staff.
const SEED_STAFF = ['admin', 'organizer'].map((name) => {
  const user = users.find((entry) => entry.data.username === name);

  if (!user) {
    throw new Error(`seed user ${name} missing from db/demo/data.ts`);
  }

  return user;
});

const signInStaff = (page: Page, which: 0 | 1) =>
  offCamera(page, async () => {
    const context = page.context();
    const file = [args['storage-state'], args['storage-state-2']][which];

    await context.clearCookies();

    if (file) {
      // SAFETY: Playwright's storageState file is { cookies, origins }.
      const state = JSON.parse(readFileSync(file, 'utf8')) as {
        cookies: Parameters<BrowserContext['addCookies']>[0];
      };

      await context.addCookies(state.cookies);

      return;
    }

    const { email, password } = SEED_STAFF[which];
    const signedIn = await page.request.post(`${BASE}/api/auth/sign-in/email`, {
      data: { email, password },
      headers: { origin: BASE },
    });

    if (!signedIn.ok()) {
      throw new Error(`signing in ${email}: HTTP ${signedIn.status()} (needs the demo seed)`);
    }

    if (which === 1 || args['storage-state-2']) {
      return;
    }

    const second = SEED_STAFF[1].email;
    const found = await page.request.get(
      `${BASE}/api/staff-roles?find=${encodeURIComponent(second)}`,
    );
    const { account } = v.parse(
      v.object({ account: v.nullable(v.object({ id: v.string(), role: v.string() })) }),
      await found.json(),
    );

    if (!account) {
      throw new Error(`${second} is not on this instance`);
    }

    if (account.role !== 'admin' && account.role !== 'staff') {
      const granted = await page.request.put(`${BASE}/api/staff-roles`, {
        data: { role: 'staff', userId: account.id },
        headers: { origin: BASE },
      });

      if (!granted.ok()) {
        throw new Error(`making ${second} staff: HTTP ${granted.status()} ${await granted.text()}`);
      }
    }
  });

type Grant = {
  amountRlusd: number;
  cancelAfterUnix: number;
  createHash: string;
  donorId: string;
  householdId: string;
  settleHash?: string;
  status: 'claimed' | 'escrowed' | 'expired_ready' | 'reclaimed';
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const hold = (seconds: number) => sleep(seconds * 1000 * PACE);

const grants = async (): Promise<Array<Grant>> => {
  const response = await fetch(`${BASE}/api/relief-ledger`);

  // SAFETY: routes/api/relief-ledger.ts answers GET with { configured, grants: LedgerGrant[] }.
  return ((await response.json()) as { grants: Array<Grant> }).grants;
};

const openGrants = async () =>
  (await grants()).filter(
    (grant) =>
      grant.householdId === HOUSEHOLD && grant.status !== 'claimed' && grant.status !== 'reclaimed',
  );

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

// A dot that follows the mouse, a ring on every click, and a frame around what is being shown with the rest of the
// page a little darker (the `eco-spot` event); Playwright's own pointer is invisible in recordings.
const cursorScript = () => {
  addEventListener('DOMContentLoaded', () => {
    const dot = document.createElement('div');
    Object.assign(dot.style, {
      background: 'rgba(255, 196, 0, 0.55)',
      border: '2px solid rgba(255, 140, 0, 0.9)',
      borderRadius: '50%',
      height: '28px',
      left: '-40px',
      pointerEvents: 'none',
      position: 'fixed',
      top: '-40px',
      transform: 'translate(-50%, -50%)',
      transition: 'transform 120ms',
      width: '28px',
      zIndex: '2147483647',
    });
    document.body.appendChild(dot);
    addEventListener('mousemove', (event) => {
      dot.style.left = `${event.clientX}px`;
      dot.style.top = `${event.clientY}px`;
    });
    addEventListener('mousedown', () => (dot.style.transform = 'translate(-50%, -50%) scale(1.8)'));
    addEventListener('mouseup', () => (dot.style.transform = 'translate(-50%, -50%) scale(1)'));

    const spot = document.createElement('div');
    Object.assign(spot.style, {
      border: '3px solid rgba(255, 140, 0, 0.85)',
      borderRadius: '10px',
      boxShadow: '0 0 0 9999px rgba(20, 25, 22, 0.22)',
      opacity: '0',
      pointerEvents: 'none',
      position: 'fixed',
      transition: 'all 250ms',
      zIndex: '2147483646',
    });
    document.body.appendChild(spot);
    addEventListener('eco-spot', (event) => {
      // SAFETY: dispatched only by `spotlight` below, with a box or null.
      const box = (event as CustomEvent<Box | null>).detail;

      if (!box) {
        spot.style.opacity = '0';

        return;
      }

      Object.assign(spot.style, {
        height: `${box.height + 12}px`,
        left: `${box.x - 6}px`,
        opacity: '1',
        top: `${box.y - 6}px`,
        width: `${box.width + 12}px`,
      });
    });
  });
};

// The server always renders Japanese and the client switches after hydration (src/lib/LocaleContext.tsx), so a take
// in another language would flash Japanese: such a page stays hidden until <html lang> reports the switch.
// ?demo-lang=<locale> on a page address overrides the locale for that load (the offline-claim scene films in English).
const pinLocale = ({ locale, origin }: { locale: string; origin: string }) => {
  const wanted = new URLSearchParams(location.search).get('demo-lang') ?? locale;
  localStorage.setItem('fbtee:locale', wanted);

  if (location.origin !== origin || wanted.startsWith('ja')) {
    return;
  }

  const hide = (root: HTMLElement) => {
    const style = document.createElement('style');
    style.textContent = 'html { visibility: hidden !important; }';
    root.appendChild(style);
    // Shown after 15 s regardless, so a switch that never comes shows in the take instead of a blank page.
    setTimeout(() => style.remove(), 15_000);
    new MutationObserver((_, observer) => {
      if (root.lang === wanted) {
        observer.disconnect();
        style.remove();
      }
    }).observe(root, { attributeFilter: ['lang'] });
  };

  if (document.documentElement) {
    hide(document.documentElement);

    return;
  }

  new MutationObserver((_, observer) => {
    if (document.documentElement) {
      observer.disconnect();
      hide(document.documentElement);
    }
  }).observe(document, { childList: true });
};

// Hydrated = React attached its fiber to <main> (same signal as .agents/skills/verify-eco/scripts/journeys.mjs).
// The page comes to the front first: with several devices open, a passkey prompt on one that is not in front can
// wait for focus until the step times out.
const open = async (page: Page, path: string) => {
  await page.bringToFront();
  await page.goto(path.startsWith('http') ? path : `${BASE}${path}`, {
    timeout: 120_000,
    waitUntil: 'domcontentloaded',
  });

  if (!path.startsWith('http')) {
    await page.waitForFunction(
      () => {
        const main = document.querySelector('main');
        // The switch to another language draws the page again (pinLocale): what was found before it is gone after.
        const wanted = localStorage.getItem('fbtee:locale') ?? 'ja';

        return (
          main !== null &&
          Object.keys(main).some((key) => key.startsWith('__reactFiber')) &&
          (wanted.startsWith('ja') || document.documentElement.lang === wanted)
        );
      },
      undefined,
      { timeout: 120_000 },
    );
  }

  // A new page is seen whole: the camera does not glide to it from where it was on the last one.
  look(page, WHOLE_PAGE);
};

type Box = { height: number; width: number; x: number; y: number };

// Where `target` is once it has stopped moving (a dialog sliding in), and the point to aim at in the drawn frame.
const pointAt = async (target: Locator) => {
  await target.scrollIntoViewIfNeeded();
  let box = await target.boundingBox();

  for (let tries = 0; tries < 20; tries++) {
    await sleep(100);
    const next = await target.boundingBox();
    const still = box && next && box.x === next.x && box.y === next.y;
    box = next;

    if (still) {
      break;
    }
  }

  return box
    ? { box, x: (box.x + box.width / 2) * DRAW, y: (box.y + box.height / 2) * DRAW }
    : null;
};

// Nothing listens without the cursor script (--no-cursor), or on a page that is navigating away.
const spotlight = (page: Page, box: Box | null) =>
  page
    .evaluate((detail) => dispatchEvent(new CustomEvent('eco-spot', { detail })), box)
    .catch(() => undefined);

// The pointer rests at the lower right corner of what is shown, so the dot does not cover the words; `on` puts it in
// the middle, where a click is about to land.
const show = async (target: Locator, seconds = 2, on = false) => {
  const point = await pointAt(target);

  if (point) {
    const { box } = point;

    look(target.page(), box);
    await spotlight(target.page(), box);
    await target
      .page()
      .mouse.move(
        on ? point.x : Math.min(SIZE.width - 8, box.x + box.width + 12) * DRAW,
        on ? point.y : Math.min(SIZE.height - 8, box.y + box.height + 8) * DRAW,
        { steps: 20 },
      );
  }

  await hold(seconds);
  await spotlight(target.page(), null);
};

const press = async (target: Locator, timeout = 60_000) => {
  const end = Date.now() + timeout;

  await target.waitFor({ timeout });

  while (!(await target.isEnabled())) {
    if (Date.now() > end) {
      throw new Error(`a control stayed disabled for ${timeout / 1000}s`);
    }

    await sleep(200);
  }

  const point = await pointAt(target);

  if (!point) {
    throw new Error('a control to press is not on the page');
  }

  await target.page().mouse.click(point.x, point.y);
};

const tick = async (target: Locator) => {
  if (!(await target.isChecked())) {
    await press(target);
  }
};

const click = async (target: Locator, seconds = 1) => {
  await show(target, 0.6, true);
  await press(target);
  await hold(seconds);
};

const WHOLE_PAGE: Box = { height: SIZE.height, width: SIZE.width, x: 0, y: 0 };

const cardOf = (inside: Locator) =>
  inside.locator(
    'xpath=ancestor::*[contains(concat(" ", normalize-space(@class), " "), " card ")][1]',
  );

// The camera pulls back to the whole page while it scrolls, then goes to what is in view of `target`.
const scrollTo = async (target: Locator, seconds: number) => {
  look(target.page(), WHOLE_PAGE);
  await target.evaluate((element) => {
    // The site header is sticky (64 px); without the margin the target ends up behind it.
    element.style.scrollMarginTop = '96px';
    element.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  const settle = Math.min(seconds, 0.9);

  await hold(settle);
  const box = await target.boundingBox();

  if (box) {
    const x = Math.max(0, box.x);
    const y = Math.max(0, box.y);

    look(target.page(), {
      height: Math.min(SIZE.height, box.y + box.height) - y,
      width: Math.min(SIZE.width, box.x + box.width) - x,
      x,
      y,
    });
  }

  await hold(seconds - settle);
};

const hashes: Record<string, Array<string>> = {};

type SceneEnv = { browser: Browser; index: number; outDir: string };

// A scene returns a reason when it cannot be filmed yet for something the owner can fix: the run goes on and prints
// a WARN.
type Scene = { name: string; run: (page: Page, env: SceneEnv) => Promise<string | void> };

// Other people's devices (own context, own localStorage). One without a file is a device nobody films.
const devices: Array<{ context: BrowserContext; file?: string; page: Page }> = [];

// A page's recording: its frames as they were drawn, and what the pointer went to. Spans that tell nothing (setup,
// waits on the ledger) are not kept, so a scene plays at the speed it was filmed. `frames` and `focus` are in seconds
// on camera; `away` is the time spent off it, in ms.
type Take = {
  away: number;
  dir: string;
  ended?: number;
  focus: Array<{ at: number; box: Box; cut: boolean }>;
  frames: Array<number>;
  held?: string;
  hidden: number;
  hiddenSince?: number;
  live: boolean;
  /** The language the pages were in: one video shows one language (tools/demo/assemble-v2.ts). */
  locale: string;
  start: number;
  stop: () => Promise<void>;
};

const takes = new Map<Page, Take>();

const onCamera = (take: Take) => ((take.hiddenSince ?? Date.now()) - take.start - take.away) / 1000;

const keepFrame = (take: Take, data: string) => {
  writeFileSync(`${take.dir}/${take.frames.length}.jpg`, Buffer.from(data, 'base64'));
  take.frames.push(onCamera(take));
};

function look(page: Page, box: Box) {
  const take = takes.get(page);

  // Off camera the time stands still, so what is looked at there is where the camera is when the picture returns.
  if (take) {
    take.focus.push({ at: onCamera(take), box, cut: take.hidden > 0 });
  }
}

// Every page is drawn DRAW times its layout, filmed or not, so that pointing works the same on all of them.
// Playwright's own recorder is not used: it scales each frame down to the layout size, and it encodes 1080p several
// times slower than it plays. Chromium's screencast hands over each frame as it is drawn; a still page sends none.
const newTakePage = async (context: BrowserContext, locale: string, dir?: string) => {
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);

  page.setDefaultTimeout(60_000);
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    deviceScaleFactor: 1,
    dontSetVisibleSize: true,
    height: SIZE.height,
    mobile: false,
    scale: DRAW,
    width: SIZE.width,
  });

  if (!dir) {
    return page;
  }

  mkdirSync(dir, { recursive: true });

  const take: Take = {
    away: 0,
    dir,
    focus: [],
    frames: [],
    hidden: 0,
    live: false,
    locale,
    start: Date.now(),
    stop: async () => {
      take.ended ??= onCamera(take);
      await cdp.send('Page.stopScreencast').catch(() => undefined);
    },
  };

  // The blank page before the first navigation is not part of a scene.
  page.once('domcontentloaded', () => {
    take.live = true;
  });
  cdp.on('Page.screencastFrame', ({ data, sessionId }) => {
    void cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => undefined);

    if (!take.live || take.ended !== undefined) {
      return;
    }

    if (take.hidden > 0) {
      take.held = data;
    } else {
      keepFrame(take, data);
    }
  });
  await cdp.send('Page.startScreencast', {
    format: 'jpeg',
    maxHeight: FRAME.height,
    maxWidth: FRAME.width,
    quality: 92,
  });
  takes.set(page, take);

  return page;
};

const offCamera = async <T>(page: Page, work: () => Promise<T>) => {
  const take = takes.get(page);

  if (take && take.hidden++ === 0) {
    take.hiddenSince = Date.now();
  }

  try {
    return await work();
  } finally {
    if (take && --take.hidden === 0 && take.hiddenSince !== undefined) {
      take.away += Date.now() - take.hiddenSince;
      take.hiddenSince = undefined;

      // The page as it is now: no frame comes for it if it stands still from here on.
      if (take.held) {
        keepFrame(take, take.held);
        take.held = undefined;
      }
    }
  }
};

// A page arrives blank, then as a skeleton while its data streams in (up to 3 s together); neither is filmed.
const openReady = (page: Page, path: string) =>
  offCamera(page, async () => {
    await open(page, path);
    await page
      .locator('main .skeleton')
      .first()
      .waitFor({ state: 'detached', timeout: 10_000 })
      .catch(() => undefined);
  });

// Frames come as the page changes, not at a fixed rate: each is shown until the next one.
const saveTake = (take: Take, file: string) => {
  const { ended = onCamera(take), frames } = take;
  const first = frames[0];

  // Nothing left on camera is a failed take, not a file to assemble.
  if (first === undefined || ended - first < 1) {
    throw new Error(`${file}: nothing is left on camera`);
  }

  const list = frames.map(
    (at, index) =>
      `file '${index}.jpg'\nduration ${Math.max(0.001, (frames[index + 1] ?? ended) - at).toFixed(3)}`,
  );

  // The concat demuxer reads the last duration only when the file is named once more.
  writeFileSync(
    `${take.dir}/frames.txt`,
    `ffconcat version 1.0\n${list.join('\n')}\nfile '${frames.length - 1}.jpg'\n`,
  );
  execFileSync('ffmpeg', [
    '-v',
    'error',
    '-y',
    '-f',
    'concat',
    '-i',
    `${take.dir}/frames.txt`,
    '-vf',
    'fps=30,format=yuv420p',
    '-an',
    '-c:v',
    'libx264',
    '-preset',
    'fast',
    '-crf',
    '14',
    file,
  ]);
  writeFileSync(
    file.replace(/\.mp4$/, '.json'),
    `${JSON.stringify({
      focus: take.focus.map(({ at, ...rest }) => ({
        at: Number(Math.max(0, at - first).toFixed(2)),
        ...rest,
      })),
      locale: take.locale,
      seconds: Number((ended - first).toFixed(2)),
    })}\n`,
  );
  console.log(`take ${file}: ${frames.length} frames, ${(ended - first).toFixed(1)}s on camera`);
};

const CLAIM_CODES_KEY = 'xrp.eco/relief/claim-codes';

const withAuthenticator = async (page: Page) => {
  const cdp = await page.context().newCDPSession(page);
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
};

// The claim code the relief page kept in this browser for `createHash`, read from the context's storage.
const claimCodeFor = async (context: BrowserContext, createHash: string) => {
  const { origins } = await context.storageState();

  const raw = origins
    .flatMap((origin) => origin.localStorage)
    .find((item) => item.name === CLAIM_CODES_KEY)?.value;

  const parsed = v.safeParse(v.record(v.string(), v.string()), JSON.parse(raw ?? '{}'));

  return parsed.success
    ? Object.entries(parsed.output).find(
        ([hash]) => hash.toUpperCase() === createHash.toUpperCase(),
      )?.[1]
    : undefined;
};

// The address of the passkey wallet this device holds (localStorage eco:wallet).
const walletAddress = async (page: Page) => {
  const stored = await page.evaluate(() => localStorage.getItem('eco:wallet'));
  const wallet = v.safeParse(v.object({ address: v.string() }), JSON.parse(stored ?? 'null'));

  if (!wallet.success) {
    throw new Error('no wallet on this device (eco:wallet)');
  }

  return wallet.output.address;
};

// The credential action's `proxy` argument: the server issues ECO_DAIRI to this address and has the household
// authorize it. Like "1. Issue the credential" it needs the staff sign-in (--storage-state), and the page's request
// context carries those cookies.
const issueProxyCredential = async (page: Page, proxy: string) => {
  const response = await page.request.post(`${BASE}/api/relief-ledger`, {
    data: { action: 'credential', householdId: HOUSEHOLD, proxy },
  });

  if (!response.ok()) {
    // 401 no sign-in; 409 proxy_limit (3 proxies in force: relief-accounts.ts --reset-credentials clears expired ones);
    // 422 proxy_not_funded / no_proxy_needed.
    throw new Error(
      `issuing ECO_DAIRI to the proxy wallet: HTTP ${response.status()} ${await response.text()}`,
    );
  }

  const body = v.safeParse(
    v.object({ hashes: v.optional(v.array(v.string())) }),
    await response.json(),
  );

  hashes['offline-claim:proxy-credential'] = body.success ? (body.output.hashes ?? []) : [];
};

// The testnet faucet button on /wallet (the app's own /api/faucet), for the wallet that has just been created.
const fundFromFaucet = async (page: Page) => {
  await click(page.getByRole('button', { name: 'Get test XRP' }), 1);
  await page.getByText('Test XRP arrived in your wallet.').waitFor({ timeout: 90_000 });
};

// The wallet shows its recovery words once (src/ui/WalletBackup.tsx). They are the key, so none of this is on camera:
// the picture the camera returns with is of the page loaded again after the words were gone, not of a frame that was
// still on its way while they showed. `lang` pins the page to one language, for a scene whose steps know only that
// language's words.
const createWallet = (page: Page, lang?: string) =>
  offCamera(page, async () => {
    const path = lang ? `/wallet?demo-lang=${lang}` : '/wallet';

    await open(page, path);
    await press(page.getByRole('button', { name: /^(Create wallet|ウォレットを作る)$/ }));
    const done = page.getByRole('button', { name: /^(I wrote it down|書き留めました)$/ });
    await done.waitFor();
    const words = page.locator('ol.font-mono');
    // Each item starts with its label (A–H, or 1–n), a span before the text of the part.
    const backup = (
      await words
        .locator('li')
        .evaluateAll((items) => items.map((item) => item.lastChild?.textContent ?? ''))
    ).join(' ');
    // The page is drawn scaled (DRAW), where Playwright's own check() misses the box; press() clicks where it is drawn.
    await press(
      page
        .locator('label')
        .filter({ hasText: /I copied it onto paper|紙に書き写し/ })
        .locator('input[type="checkbox"]'),
    );
    await press(done);
    await words.waitFor({ state: 'detached' });
    await sleep(500);
    const take = takes.get(page);

    if (take) {
      take.held = undefined;
    }

    await open(page, path);

    return { address: await walletAddress(page), backup };
  });

// Another person's device: its own context, so its own wallet and its own passkey. `file` films it.
const device = async (browser: Browser, outDir: string, file?: string) => {
  const context = await browser.newContext({
    locale: 'en-US',
    serviceWorkers: e2eToken ? 'block' : 'allow',
    viewport: FRAME,
  });

  await passTurnstile(context);
  await context.addInitScript(pinLocale, { locale: 'en-US', origin: new URL(BASE).origin });

  if (args.cursor) {
    await context.addInitScript(cursorScript);
  }

  const page = await newTakePage(
    context,
    'en-US',
    file && `${outDir}/.raw/${file.slice(file.lastIndexOf('/') + 1, -'.mp4'.length)}`,
  );

  devices.push({ context, file, page });
  await withAuthenticator(page);

  return page;
};

// The newest transaction of a type an account sent, for the explorer.
const newestHash = async (account: string, type: string) => {
  const { transactions = [] } = await rpc<{
    transactions?: Array<{
      hash?: string;
      tx?: { TransactionType?: string; hash?: string };
      tx_json?: { TransactionType?: string; hash?: string };
    }>;
  }>('account_tx', { account, limit: 20 });

  // Clio answers with tx_json (API v2) or tx (v1).
  const found = transactions.find((entry) => (entry.tx_json ?? entry.tx)?.TransactionType === type);
  const hash = found?.hash ?? (found?.tx_json ?? found?.tx)?.hash;

  if (!hash) {
    throw new Error(`no ${type} from ${account} on the ledger`);
  }

  return hash;
};

// Each device in the voucher scene starts with no voucher, so any balance means the transfer arrived.
const holdsVouchers = async (account: string) => {
  const { account_objects: objects = [] } = await rpc<{
    account_objects?: Array<{ MPTAmount?: string }>;
  }>('account_objects', { account, type: 'mptoken' });

  return objects.some((item) => Number(item.MPTAmount ?? 0) > 0);
};

// The claim scene takes the metro (else national) escrow; the offline claim takes the latest deadline left.
const claimable = async (seconds: number) =>
  (await openGrants())
    .filter(
      (item) => item.status === 'escrowed' && item.cancelAfterUnix > Date.now() / 1000 + seconds,
    )
    .sort((a, b) => b.cancelAfterUnix - a.cancelAfterUnix)[0];

// Relief claim without signal, told as the proxy's own story. A new passkey wallet (virtual authenticator, as in
// .agents/skills/verify-eco's passkey-funded journey) is funded from the faucet, the server issues it ECO_DAIRI (valid 24 h, so film within that), it
// accepts the credential and reserves its own Tickets, keeps the claim while online, signs with no signal and shows a
// QR; a second device with signal reads the QR on /receive and relays it. No key is imported or shown anywhere.
// The setup takes about a minute of ledger waits, so the escrow is chosen only after it, with time to spare.
const offlineClaim = async (page: Page, { browser, index, outDir }: SceneEnv) => {
  const household = MOCK_HOUSEHOLDS.find((item) => item.id === HOUSEHOLD);

  if (!household) {
    throw new Error(`${HOUSEHOLD} is not in the mock households`);
  }

  // Before spending a faucet account on the setup: it needs about 75 s, then 30 s to sign and relay.
  if (!(await offCamera(page, () => claimable(105)))) {
    return 'no open escrow with 105 s or more left (needs metro and national both created, one claimed online)';
  }

  const context = page.context();

  try {
    await withAuthenticator(page);
    const { address } = await createWallet(page, 'en-US');

    await offCamera(page, async () => {
      // The server refuses an account that is not on the ledger yet (422 proxy_not_funded), so fund first.
      await fundFromFaucet(page);
      await issueProxyCredential(page, address);

      await open(page, '/wallet?demo-lang=en-US');
      // Times out when the server did not issue the credential to this address.
      await page
        .getByText(/credentials? are waiting for you to accept/)
        .waitFor({ timeout: 90_000 });
    });
    await show(page.getByText(/credentials? are waiting for you to accept/), 2);
    const accept = page.getByRole('button', { name: 'Accept the known ones' });
    await click(accept, 1);
    await offCamera(page, () => accept.waitFor({ state: 'detached', timeout: 90_000 }));

    // The proxy's own Tickets, so no owner step is needed.
    await open(page, '/pay?demo-lang=en-US');
    await click(page.getByRole('button', { name: /Add \d+ payments/ }), 1);
    const tickets = page.locator('.stat', { hasText: 'Payments you can make without signal' });
    await offCamera(page, () => tickets.getByText(/^[1-9]\d*$/).waitFor({ timeout: 90_000 }));
    await show(tickets, 2);

    const grant = await claimable(30);
    const code = grant ? await claimCodeFor(context, grant.createHash) : undefined;

    if (!grant || !code) {
      throw new Error(
        'no escrow with a claim code in this browser is left after the proxy setup; run it after the escrow scene, and see the timing',
      );
    }

    await open(page, '/proxy?demo-lang=en-US');
    await page.getByLabel('Household address').fill(household.wallet);
    await page.getByLabel('Claim code').fill(code);
    await click(page.getByRole('button', { name: 'Save for offline use' }), 2);
    const sign = page.getByRole('button', { name: 'Sign and show QR' });
    await show(sign, 2);

    // From here the proxy has no signal. The second device stays online.
    await context.setOffline(true);
    await click(sign, 1);
    const qr = page.getByRole('img', { name: 'Signed relief claim QR code' });
    await qr.waitFor();
    await show(qr, 5);

    // The same text the QR carries; the signed blob is also queued in the device's outbox.
    const stored = (await page.evaluate(() => localStorage.getItem('eco:outbox'))) ?? '';
    const blob = [...stored.matchAll(/"blob":"([0-9A-Fa-f]+)"/g)].at(-1)?.[1];

    if (!blob) {
      throw new Error('the signed claim is not in the outbox (eco:outbox)');
    }

    // The second device's part; the proxy's QR stays on its screen, off camera.
    await offCamera(page, async () => {
      const relay = await device(
        browser,
        outDir,
        `${outDir}/${String(index + 1).padStart(2, '0')}-offline-claim-relay.mp4`,
      );

      await createWallet(relay);
      await offCamera(relay, () => open(relay, '/receive'));
      await relay.getByLabel('Paste a code').fill(blob);
      await click(relay.getByRole('button', { exact: true, name: 'Read' }), 2);
      await relay.getByText('Relief claim to relay').first().waitFor();
      await hold(2);
      await offCamera(relay, () =>
        until(
          'the relayed EscrowFinish',
          async () =>
            (await grants()).some(
              (item) => item.createHash === grant.createHash && item.status === 'claimed',
            ),
          90,
        ),
      );
      hashes['offline-claim'] = [
        (await grants()).find((item) => item.createHash === grant.createHash)?.settleHash ?? '',
      ];
      await hold(4);
    });
  } finally {
    await context.setOffline(false);
  }
};

// The box a voucher run opens on the deployment. A wallet may open one box and the box stays public, so its text
// says what it is.
const VOUCHER_BOX = {
  description:
    '被災した世帯に、加盟店で使える食事券を商品券（MPT）として配るデモ用の募金箱です。testnet のみで、実際のお金は動きません。',
  title: '商店街で使える食事券（デモ）',
};

// A box hands out vouchers (MPT, XLS-33) and a household spends them at a shop. Three passkey wallets, each on its
// own device; the organizer's is the box account. One device is on camera at a time: the organizer's recording
// drops what the household does and the other way round, along with the setup and the waits on the ledger.
// /new needs a sign-in, so the run needs --storage-state.
const voucher = async (page: Page, { browser, index, outDir }: SceneEnv) => {
  const { home, shop } = await offCamera(page, async () => ({
    home: await device(
      browser,
      outDir,
      `${outDir}/${String(index + 1).padStart(2, '0')}-voucher-relay.mp4`,
    ),
    shop: await device(browser, outDir),
  }));

  const handOut = page.locator('form', { hasText: 'Hand out vouchers' });

  const organizerPart = async () => {
    const { box, homeAddress, organizer, shopAddress } = await offCamera(page, async () => {
      await withAuthenticator(page);
      const { address: organizer, backup } = await createWallet(page, 'en-US');

      // The box is this wallet and stays public after the run. Without its key nobody could pay shops, take vouchers
      // back or empty and close the box, so the backup is kept beside the recording (out/ is git-ignored; testnet).
      writeFileSync(
        `${outDir}/voucher-organizer.txt`,
        `${organizer}\n${backup}\nImport on /wallet ("Restore from a backup") to act as this box.\n`,
      );
      await fundFromFaucet(page);
      const { address: homeAddress } = await createWallet(home);
      await fundFromFaucet(home);
      const { address: shopAddress } = await createWallet(shop);
      await fundFromFaucet(shop);

      await open(page, '/new?demo-lang=en-US');
      await page.getByLabel('Title').fill(VOUCHER_BOX.title);
      await page.getByLabel('What the money is for').fill(VOUCHER_BOX.description);
      await press(page.getByRole('button', { exact: true, name: 'Open' }));
      await page.waitForURL(/\/c\/[^/?]+/, { timeout: 90_000 });
      const box = new URL(page.url()).pathname;

      await open(page, `${box}?demo-lang=en-US`);
      const credential = page.locator('form', { hasText: 'Issue a credential' });

      for (const [kind, address] of [
        ['Disaster certificate', homeAddress],
        ['Participating shop', shopAddress],
      ] as const) {
        await credential.getByLabel('Recipient address').fill(address);
        await tick(credential.getByRole('radio', { name: kind }));
        await press(credential.getByRole('button', { exact: true, name: 'Issue' }));
        // The form empties the address once the CredentialCreate is on the ledger.
        await until(
          `the ${kind} credential`,
          async () => (await credential.getByLabel('Recipient address').inputValue()) === '',
          90,
        );
      }

      for (const person of [home, shop]) {
        await open(person, '/wallet?demo-lang=en-US');
        const accept = person.getByRole('button', { name: 'Accept the known ones' });
        await press(accept, 90_000);
        await accept.waitFor({ state: 'detached', timeout: 90_000 });
      }

      return { box, homeAddress, organizer, shopAddress };
    });

    await page.bringToFront();
    // The expiry is what lets the box take unspent vouchers back; the narration says so.
    await page
      .getByLabel('Vouchers expire on (optional)')
      .fill(new Date(Date.now() + 30 * 86_400_000).toLocaleDateString('sv-SE'));
    const issue = page.getByRole('button', { name: 'Issue vouchers (MPT)' });
    await show(issue, 2);
    await press(issue);
    await offCamera(page, () => handOut.waitFor({ timeout: 90_000 }));
    hashes.voucher = [await offCamera(page, () => newestHash(organizer, 'MPTokenIssuanceCreate'))];
    await showTransaction(page, `https://testnet.xrpl.org/transactions/${hashes.voucher[0]}`, 5);

    // Both receivers allow the voucher (MPTokenAuthorize) before anything can be sent to them.
    await offCamera(page, async () => {
      for (const person of [home, shop]) {
        await open(person, `${box}?demo-lang=en-US`);
        await press(person.getByRole('button', { name: 'Accept this voucher' }));
        await person.getByText('Ready to receive vouchers').waitFor({ timeout: 90_000 });
      }

      await open(page, `${box}?demo-lang=en-US`);
      await handOut.waitFor({ timeout: 90_000 });
    });

    await show(handOut, 1);
    await handOut.getByLabel('Recipient address').fill(homeAddress);
    await handOut.getByLabel('Number of vouchers').fill('500');
    await click(handOut.getByRole('button', { exact: true, name: 'Send' }), 1);
    await offCamera(page, () =>
      until('the vouchers to reach the household', () => holdsVouchers(homeAddress), 90),
    );
    await hold(2);

    return { homeAddress, shopAddress };
  };

  const { homeAddress, shopAddress } = await offCamera(home, organizerPart);

  // The household's device: its vouchers, then a payment to the shop.
  await offCamera(page, async () => {
    const shopField = home.getByLabel('Shop address');

    await offCamera(home, async () => {
      await open(home, '/wallet?demo-lang=en-US');
      await shopField.waitFor({ timeout: 90_000 });
    });
    await show(shopField, 2);
    await shopField.fill(shopAddress);
    await home.getByLabel('Number of vouchers').fill('200');
    await click(home.getByRole('button', { name: 'Pay with vouchers' }), 1);
    await offCamera(home, async () => {
      await until('the vouchers to reach the shop', () => holdsVouchers(shopAddress), 90);
      await home.getByText(/×\s*300/).waitFor({ timeout: 90_000 });
    });
    await hold(2);
    hashes['voucher:pay'] = [await offCamera(home, () => newestHash(homeAddress, 'Payment'))];
    await showTransaction(
      home,
      `https://testnet.xrpl.org/transactions/${hashes['voucher:pay'][0]}`,
      5,
    );
  });
};

const reliefScenes: Array<Scene> = [
  {
    name: 'intro',
    run: async (page) => {
      await openReady(page, '/relief');
      // The disaster, the four steps, then the card for someone like Mrs. Sato: the narration names them in this order.
      await show(page.locator('main .alert').first(), 4.5);
      await show(page.locator('main ul.steps').first(), 3.5);
      await show(cardOf(page.getByText(/How older people|高齢の方/).first()), 4);
    },
  },
  {
    name: 'eligibility',
    run: async (page) => {
      await openReady(page, '/relief');
      // The damage map first: the reports drop in over about 7 s, then the wards pulse, then Mrs. Sato's pin opens her
      // grants (the household picked by default).
      await scrollTo(page.locator('main #damage-map'), 8);
      await click(page.locator('main #damage-map .leaflet-marker-icon[title]').first(), 4);
      // The statute table only in passing: the AI oracle table below carries this beat.
      await scrollTo(page.locator('main table').first(), 2);
      await show(page.locator('main table').first().locator('tbody tr').last(), 2);
      // Layer 1's AI oracle: each ward's AI counts beside the municipal tally, its score and severity tier (which sizes
      // only the international fund's grant), then where its hash sits on the ledger (the anchor link, or the line
      // saying the next grant will carry it). Scoped to main: just after hydration the streamed server copy still sits
      // outside main, hidden.
      const oracle = page.locator('main #oracle');

      await offCamera(page, () =>
        oracle.locator('table, [role="status"]').first().waitFor({ timeout: 30_000 }),
      );

      if ((await oracle.locator('table').count()) === 0) {
        throw new Error(
          'the eligibility scene needs a recorded AI assessment: /relief shows none (no AI binding, not run yet, or unreadable)',
        );
      }

      await scrollTo(oracle.locator('table'), 7);
      await show(
        oracle
          .getByText(/Ledger anchor|Not on the ledger yet|台帳上の記録|まだ台帳にありません/)
          .first(),
        3,
      );
      // Household C's half-destroyed home: only the international relief fund pays it, sized by its ward's tier.
      const household = page.locator('main select:has(option[value="hh-nguyen"])');
      await household.selectOption('hh-nguyen');
      await show(household, 1.5);
      await show(
        page
          .locator('main tr')
          .filter({ hasText: /International relief fund|国際支援基金/ })
          .first(),
        5,
      );
    },
  },
  {
    name: 'credential',
    run: async (page) => {
      if ((await openGrants()).length > 0) {
        throw new Error(
          `${HOUSEHOLD} still has open escrows; return them first ("Return all expired")`,
        );
      }

      await signInStaff(page, 0);
      await openReady(page, '/relief');
      // Scoped to main: just after hydration the streamed server copy still sits outside main, hidden.
      await page
        .locator(`main select:has(option[value="${CREDENTIAL_HOUSEHOLD}"])`)
        .selectOption(CREDENTIAL_HOUSEHOLD);
      const asked = page.waitForResponse(
        (response) =>
          response.url().endsWith('/api/relief-ledger') && response.request().method() === 'POST',
        { timeout: 120_000 },
      );
      await click(page.getByRole('button', { name: /^1\. / }));
      const { pending } = await offCamera(page, async () => {
        const response = await asked;

        if (!response.ok()) {
          throw new Error(`"1." answered HTTP ${response.status()} ${await response.text()}`);
        }

        return v.parse(
          v.object({ pending: v.optional(v.object({ txHash: v.string() })) }),
          await response.json(),
        );
      });
      const links = page.locator('main a.link-success');

      if (pending) {
        // This take's request, by its hash: an earlier failed take may have left another one open.
        const request = page.locator('main section li').filter({ hasText: pending.txHash });
        const card = request.locator('xpath=ancestor::section[1]');

        await offCamera(page, () => request.waitFor({ timeout: 60_000 }));
        // The asker's own "Approve and send" stays disabled.
        await show(card, 3);
        await signInStaff(page, 1);
        await openReady(page, '/relief');
        await offCamera(page, () => request.scrollIntoViewIfNeeded());
        await show(card, 1.5);
        await click(request.getByRole('button'), 0.5);
        // The multisigned CredentialCreate, then the household's CredentialAccept, each waits for validation.
        await offCamera(page, () => links.first().waitFor({ timeout: 120_000 }));
        await show(links.first().locator('xpath=ancestor::div[1]'), 3);
        await openExplorer(page, links, 3);
        // The Detailed tab lists the two Signers and the 30-drop fee; Simple shows neither.
        await click(page.locator('a[href$="/detailed"]'), 4.5);
        await signInStaff(page, 0);

        return;
      }

      // An eligibility credential already on the ledger sends nothing, so the button only turns into "issued".
      const issued = page.getByRole('button', { name: /credential issued|発行済み/ });
      await links.first().or(issued).first().waitFor({ timeout: 120_000 });

      if ((await links.count()) === 0) {
        await show(issued, 5);

        // Already issued: show the CredentialCreate that did it, on the explorer.
        if (args['credential-tx']) {
          await showTransaction(
            page,
            `https://testnet.xrpl.org/transactions/${args['credential-tx']}`,
            8,
          );
        }

        return;
      }

      await show(links.first(), 4);
      await openExplorer(page, links, 6);
    },
  },
  {
    name: 'escrow',
    run: async (page) => {
      await openReady(page, '/relief');
      await page.locator(`main select:has(option[value="${HOUSEHOLD}"])`).selectOption(HOUSEHOLD);
      // A retake pays a household that an earlier take already paid, which the app refuses unless asked.
      await tick(page.getByRole('checkbox', { name: /Pay again|もう一度給付/ }));
      await click(page.getByRole('button', { name: /^2\. / }));
      const links = page.locator('main a.link-success');
      // Three EscrowCreate take about 20 s to validate; on camera that is a button with nothing happening.
      await offCamera(page, () => links.first().waitFor({ timeout: 120_000 }));
      await show(links.first(), 3);
      // Each donor whose account lacks RLUSD fails on its own (src/relief/ledger.ts createGrantEscrows).
      const created = await links.count();
      await offCamera(page, () =>
        until(
          `${created} escrows on the ledger`,
          async () => (await openGrants()).length >= created,
          90,
        ),
      );
      await openExplorer(page, links, 4);
      await openReady(page, '/relief');
      // The monitor's "Time left" cells, longest first: each donor has its own CancelAfter (180 / 120 / 60 s).
      const mine = (await openGrants()).sort((a, b) => b.cancelAfterUnix - a.cancelAfterUnix);
      const rowOf = (grant: Grant) => page.locator(`main tr:has(a[href*="${grant.createHash}"])`);

      if (mine[0]) {
        await scrollTo(rowOf(mine[0]), 1);
      }

      for (const grant of mine) {
        await show(rowOf(grant).locator('td').nth(3), 2.5);
      }
    },
  },
  {
    // Someone without ECO_DAIRI holds the claim code and sends the very EscrowFinish the proxy would, minus its
    // CredentialIDs. The household's DepositPreauth makes the ledger refuse it (tecNO_PERMISSION) and the refusal stays
    // on the ledger. The signer is a new wallet from the public faucet, never a demo account, and nothing is simulated
    // first: the app itself never sends such a claim.
    name: 'refusal',
    run: async (page) => {
      const open_ = (await openGrants()).filter((grant) => grant.status === 'escrowed');
      const grant = open_.find((item) => item.donorId === 'metro') ?? open_[0];

      if (!grant) {
        throw new Error('no open escrow of this household to try a claim on');
      }

      const code = await claimCodeFor(page.context(), grant.createHash);

      if (!code) {
        throw new Error(`no claim code in this browser for ${grant.createHash}`);
      }

      const { hash, result, stranger } = await offCamera(page, async () => {
        const client = createRpcClient({ url: NETWORK_PRESETS['xrpl:testnet'].rpc });
        const keypair = keypairFromEntropy(crypto.getRandomValues(new Uint8Array(16)), 'ed25519');
        await fetch('https://faucet.altnet.rippletest.net/accounts', {
          body: JSON.stringify({ destination: keypair.address }),
          headers: { 'content-type': 'application/json' },
          method: 'POST',
        });
        await until(
          `the faucet to fund ${keypair.address}`,
          async () =>
            Boolean(
              await client
                .request('account_info', { account: keypair.address, ledger_index: 'validated' })
                .catch(() => null),
            ),
          60,
        );
        // SAFETY: routes/api/relief-ledger.ts answers GET with LedgerGrant rows; this is one of them.
        const full = (
          (await (await fetch(`${BASE}/api/relief-ledger`)).json()) as {
            grants: Array<LedgerGrant>;
          }
        ).grants.find((item) => item.createHash === grant.createHash);

        if (!full) {
          throw new Error(`escrow ${grant.createHash} left the ledger`);
        }

        const tx = await autofill(client, buildClaimTx(full, keypair.address, code));
        const sent = await submitAndWait(client, signTransaction(keypair, tx).tx_blob);

        return { hash: sent.hash, result: sent.transaction_result, stranger: keypair.address };
      });

      hashes.refusal = [hash];
      hashes['refusal:account'] = [stranger];

      if (result !== 'tecNO_PERMISSION') {
        throw new Error(`the ledger answered ${result}, not tecNO_PERMISSION (${hash})`);
      }

      await showTransaction(
        page,
        `https://testnet.xrpl.org/transactions/${hash}`,
        10,
        /tecNO_PERMISSION/,
      );
    },
  },
  {
    name: 'claim',
    run: async (page) => {
      // The ledger says "escrowed" until EscrowCancel lands, but the page hides the claim buttons past CancelAfter.
      const open_ = (await openGrants()).filter(
        (grant) => grant.status === 'escrowed' && grant.cancelAfterUnix > Date.now() / 1000 + 20,
      );

      const grant =
        open_.find((item) => item.donorId === 'metro') ??
        open_.find((item) => item.donorId === 'national');

      if (!grant) {
        throw new Error('no escrowed metro or national grant left to claim');
      }

      if (grant.donorId !== 'metro') {
        console.warn('metro escrow missing; claiming the national one instead');
      }

      await openReady(page, '/relief');
      const row = page.locator(`main tr:has(a[href*="${grant.createHash}"])`);
      await scrollTo(row, 2);
      await click(row.getByRole('button', { name: /Claim via proxy|代理で受け取る|ECO_DAIRI/ }), 0);
      await until(
        'EscrowFinish',
        async () =>
          (await grants()).some(
            (item) => item.createHash === grant.createHash && item.status === 'claimed',
          ),
        90,
      );
      // The page's own "EscrowFinish (claim confirmed …)" line with its hash, then the transaction on the explorer.
      const links = page.locator('main a.link-success');
      await offCamera(page, () => links.first().waitFor({ timeout: 60_000 }));
      await show(links.first().locator('xpath=ancestor::div[1]'), 4);
      await openExplorer(page, links, 5);
    },
  },
  {
    name: 'offline-claim',
    run: offlineClaim,
  },
  {
    name: 'expiry',
    run: async (page) => {
      await openReady(page, '/relief');
      const button = page.getByRole('button', { name: /Return all expired|期限切れ/ });
      await scrollTo(button, 4);
      // The scenario decides which donors lock for this household (the global pool only tops up repeat disasters),
      // so the scene waits for whatever share the claim scene left in escrow, not for a fixed donor.
      const left = (await openGrants())
        .filter((grant) => grant.status === 'escrowed' || grant.status === 'expired_ready')
        .sort((a, b) => a.cancelAfterUnix - b.cancelAfterUnix)[0];

      if (!left) {
        throw new Error('no escrow of this household is left to expire');
      }

      // The wait is the relief card; the escrow runs out meanwhile.
      await scrollTo(page.locator('a[href="/proxy"]').first(), 10);
      const waitSeconds = left.cancelAfterUnix - Date.now() / 1000;

      if (waitSeconds > 0) {
        await sleep(waitSeconds * 1000 + 5000);
      }

      await until(
        'the escrow to expire',
        async () =>
          (await grants()).some(
            (item) => item.createHash === left.createHash && item.status !== 'escrowed',
          ) || Date.now() / 1000 > left.cancelAfterUnix,
        60,
      );
      await scrollTo(button, 2);

      // crons/ also sends EscrowCancel a minute after the deadline; when it got there first the row already says returned.
      if (await button.isEnabled()) {
        await click(button, 0);
      }

      await until(
        'EscrowCancel',
        async () =>
          (await grants()).some(
            (item) => item.createHash === left.createHash && item.status === 'reclaimed',
          ),
        150,
      );
      await hold(4);
      await scrollTo(page.locator('main table').nth(2), 8);
    },
  },
  {
    // v3's offline beat: the proxy page (accredited proxies, Ticket QR relay, paper vouchers) as someone with a wallet
    // sees it. The wallet is a new, unfunded passkey wallet made off camera; nothing is sent.
    name: 'proxy',
    run: async (page) => {
      await withAuthenticator(page);
      await createWallet(page);
      await openReady(page, '/proxy');
      await show(page.locator('main h1, main h2').first(), 4);
      const cards = page.locator('main .card');
      const count = Math.min(4, await cards.count());

      for (let i = 0; i < count; i++) {
        await scrollTo(cards.nth(i), 5);
      }
    },
  },
  {
    // v3's closing beat: /status, where the ledger totals and the checks anyone can run are. Sends nothing.
    name: 'status',
    run: async (page) => {
      await openReady(page, '/status');
      await show(page.locator('main h1, main h2').first(), 4);
      const sections = page.locator('main .card, main section');
      const count = Math.min(5, await sections.count());

      for (let i = 0; i < count; i++) {
        await scrollTo(sections.nth(i), 5);
      }
    },
  },
  {
    name: 'return',
    run: async (page) => {
      if (!args['return-tx']) {
        throw new Error('the return scene needs --return-tx <EscrowCancel hash>');
      }

      await showTransaction(page, `https://testnet.xrpl.org/transactions/${args['return-tx']}`, 10);
    },
  },
  {
    // A visitor's own passkey wallet signs EscrowCancel on /relief after CancelAfter + 20 s (before the keeper's 60 s
    // window). Expects a short open escrow on the ledger (e.g. `tools/demo/repeat-disaster.ts hh-tanaka`).
    name: 'self-return',
    run: async (page) => {
      const targetHash = args['escrow-tx']?.toUpperCase();
      const findOpen = async () => {
        const list = (await grants()).filter(
          (item) => item.status === 'escrowed' || item.status === 'expired_ready',
        );

        if (targetHash) {
          return list.find((item) => item.createHash.toUpperCase() === targetHash);
        }

        return list.sort((a, b) => a.cancelAfterUnix - b.cancelAfterUnix)[0];
      };

      const { address, grant } = await offCamera(page, async () => {
        let found: Grant | undefined;

        await until(
          'an open or expired escrow on /api/relief-ledger',
          async () => {
            found = await findOpen();

            return found !== undefined;
          },
          60,
        );

        if (!found) {
          throw new Error('no open or expired escrow found on /api/relief-ledger');
        }

        await withAuthenticator(page);
        const created = await createWallet(page);

        const faucetRes = await fetch('https://faucet.altnet.rippletest.net/accounts', {
          body: JSON.stringify({ destination: created.address }),
          headers: { 'content-type': 'application/json' },
          method: 'POST',
        });

        if (!faucetRes.ok) {
          throw new Error(
            `testnet faucet failed: HTTP ${faucetRes.status} ${await faucetRes.text()}`,
          );
        }

        await until(
          `funded visitor account ${created.address} on testnet`,
          async () => {
            const res = await fetch('https://s.altnet.rippletest.net:51234', {
              body: JSON.stringify({
                method: 'account_info',
                params: [{ account: created.address, ledger_index: 'validated' }],
              }),
              headers: { 'content-type': 'application/json' },
              method: 'POST',
            }).catch(() => null);

            if (!res?.ok) {
              return false;
            }

            // SAFETY: rippled account_info answers { result: { account_data?: { Balance: string } } }.
            const body = (await res.json()) as {
              result?: { account_data?: { Balance?: string } };
            };

            return Number(body.result?.account_data?.Balance ?? 0) > 0;
          },
          60,
        );

        const waitMs = (found.cancelAfterUnix + 20) * 1000 - Date.now();

        if (waitMs > 0) {
          console.log(
            `self-return: waiting ${Math.ceil(waitMs / 1000)}s until CancelAfter + 20s for ${found.createHash}`,
          );
          await sleep(waitMs);
        }

        await openReady(page, '/relief');
        // The EN page renders two #monitor cards; only one is on screen.
        const monitor = page.locator('#monitor:visible');
        await monitor.waitFor({ timeout: 60_000 });
        const row = monitor
          .locator('tr')
          .filter({ has: page.locator(`a[href*="${found.createHash}"]`) })
          .first();
        const returnBtn = row.getByRole('button', {
          name: /^(Return it with my wallet|ウォレットで返還する)$/,
        });
        await returnBtn.waitFor({ state: 'visible', timeout: 90_000 });
        await monitor.evaluate((element) => {
          element.style.scrollMarginTop = '76px';
          element.scrollIntoView({ behavior: 'instant', block: 'start' });
        });
        await sleep(400);

        return { address: created.address, grant: found };
      });

      const monitor = page.locator('#monitor');
      const row = monitor
        .locator('tr')
        .filter({ has: page.locator(`a[href*="${grant.createHash}"]`) })
        .first();
      const returnBtn = row.getByRole('button', {
        name: /^(Return it with my wallet|ウォレットで返還する)$/,
      });

      await hold(1.2);
      await show(row, 2.2);
      await click(returnBtn, 0.5);

      const banner = monitor.locator('.alert-success[role="status"]').first();
      const failureBanner = monitor
        .locator(
          '.alert-error[role="alert"], .alert-warning[role="alert"], .alert-info[role="status"]',
        )
        .first();

      await offCamera(page, async () => {
        await banner.or(failureBanner).waitFor({ state: 'visible', timeout: 90_000 });

        if (!(await banner.isVisible())) {
          throw new Error(`self-return failed on /relief: ${await failureBanner.innerText()}`);
        }

        await monitor.evaluate((element) => {
          element.style.scrollMarginTop = '76px';
          element.scrollIntoView({ behavior: 'instant', block: 'start' });
        });
        await sleep(300);
      });

      const cancelHash = (await banner.locator('a[href*="/transactions/"]').innerText()).trim();
      hashes['self-return'] = [cancelHash];
      hashes['self-return:account'] = [address];
      hashes['self-return:escrow'] = [grant.createHash];
      console.log(`self-return: visitor ${address} sent EscrowCancel ${cancelHash}`);

      await show(banner, 5.5);
      await hold(2.5);
    },
  },
  {
    // Reads only. The alerts are the weather agency's own, whatever they are on the day of filming.
    name: 'alerts',
    run: async (page) => {
      await openReady(page, '/news');
      const pushHeading = page.getByRole('heading', { name: /^(Notifications|通知)$/ });
      const pushVisible = await pushHeading
        .waitFor({ state: 'visible', timeout: 4000 })
        .then(() => true)
        .catch(() => false);

      if (pushVisible) {
        await show(cardOf(pushHeading), 4);
      }

      const prefecture = page.getByRole('combobox', { name: /^(Prefecture|都道府県)$/ });
      await show(prefecture, 1.5);
      // The empty option selects the whole country.
      await prefecture.selectOption('');
      const items = page.locator('main li').filter({ has: page.locator('a[href^="http"]') });
      await offCamera(page, () => items.first().waitFor());
      await show(items.first(), 4);
      await openReady(page, `/map?lat=${HOME.lat}&lng=${HOME.lng}`);
      // The dots are drawn before the map under them has arrived, and a map of dots on white is not filmed. A tile
      // that failed counts as arrived, so a hole in the tile server does not hold the take up. The map may move once
      // more when the shelters come in, which asks for new tiles: hence the second look.
      const tilesArrived = () =>
        page.waitForFunction(
          () => {
            const tiles = [
              ...document.querySelectorAll<HTMLImageElement>('.leaflet-tile-pane img'),
            ];

            return tiles.length > 0 && tiles.every((tile) => tile.complete);
          },
          undefined,
          { timeout: 30_000 },
        );

      await offCamera(page, async () => {
        await page
          .locator('.leaflet-marker-icon')
          .first()
          .waitFor({ timeout: 30_000 })
          .catch(() => undefined);
        await tilesArrived();
        // Leaflet fades a tile in over 0.2 s.
        await sleep(600);
        await tilesArrived();
      });
      await show(page.locator('.leaflet-container').first(), 4);
      await show(cardOf(page.getByText(/^(Nearest shelters|近くの避難所)$/)), 4.5);
    },
  },
  {
    // Posts a safety report, so this is filmed on a build of one's own (`--url`; `vp run build`, then `vp preview`),
    // never on the public deployment. A build has the Service Worker that answers while there is no signal.
    name: 'anpi',
    run: async (page) => {
      await withAuthenticator(page);
      const { address } = await createWallet(page);

      // The worker saves the pages when it installs; before that, a load with no signal has nothing to show.
      await offCamera(page, () =>
        page.waitForFunction(
          async () => (await (await caches.open('tools')).keys()).length >= 10,
          undefined,
          { timeout: 60_000 },
        ),
      );
      await openReady(page, '/anpi');
      const status = (name: RegExp) => page.getByRole('button', { name });
      const posted = page.getByText(/^(Posted|送信しました)$/);
      await show(cardOf(status(/^(Safe|無事)$/)), 2.5);
      await click(status(/^(Safe|無事)$/), 0);
      await offCamera(page, () => posted.waitFor({ timeout: 60_000 }));
      await show(
        page.getByRole('img', {
          name: /Signed safety report QR code|署名した安否報告の QR コード/,
        }),
        3.5,
      );
      await openReady(page, `/anpi/${address}`);
      await show(page.locator('main .card').first(), 3.5);

      // From here the device has no signal. Chromium cuts the network of the whole context, but a page loaded after
      // that reads `navigator.onLine` as true again until the page itself is told (measured: fetch fails, onLine is
      // true). A phone with no signal reads false there, and the badge in the header goes by it.
      const signal = await page.context().newCDPSession(page);
      const setSignal = (on: boolean) =>
        signal.send('Network.emulateNetworkConditions', {
          downloadThroughput: -1,
          latency: 0,
          offline: !on,
          uploadThroughput: -1,
        });
      const noSignal = page.locator('header .badge-warning').first();

      await page.context().setOffline(true);

      try {
        await offCamera(page, async () => {
          await openReady(page, '/anpi');
          await setSignal(false);
          await noSignal.waitFor();
        });
        await show(noSignal, 3);
        await click(status(/^(Evacuated|避難済み)$/), 0);
        const waiting = page.getByText(/Waiting for signal|電波を待っています/);
        await offCamera(page, () => waiting.waitFor({ timeout: 60_000 }));
        await show(waiting, 3.5);
        await show(page.locator('header .badge-info').first(), 2.5);
      } finally {
        await setSignal(true);
        await page.context().setOffline(false);
      }

      // The report kept on the device goes out by itself; the wait for it tells nothing.
      await offCamera(page, () => posted.waitFor({ timeout: 90_000 }));
      await show(posted, 3);
    },
  },
  { name: 'voucher', run: voucher },
  {
    // Read-only: clicks Verify on a live testnet grant to show field-by-field PASS, shows the Layer 3 donor flows
    // card (held, claimed & returned), then opens /status to show the signed CLEAN independent audit.
    name: 'verify',
    run: async (page) => {
      await openReady(page, '/relief');
      const monitor = page.locator('#monitor');
      await offCamera(page, () => monitor.waitFor({ timeout: 30_000 }));
      // --verify-tx picks a grant whose memo carries the oracle hash (`orc`), so Verify checks the AI record too.
      const target = args['verify-tx']
        ? monitor.locator(`tr:has(a[href*="${args['verify-tx'].toUpperCase()}"])`)
        : monitor;
      const verifyBtn = target.getByRole('button', { name: /^(Verify|検証する)$/ }).first();
      const settledSummary = (
        args['verify-tx']
          ? monitor.locator('details').filter({
              has: page.locator(`tr:has(a[href*="${args['verify-tx'].toUpperCase()}"])`),
            })
          : monitor.locator('details')
      )
        .locator('summary')
        .first();
      await offCamera(page, () =>
        Promise.race([
          verifyBtn.waitFor({ timeout: 30_000 }),
          settledSummary.waitFor({ timeout: 30_000 }),
        ]),
      );

      if (!(await verifyBtn.isVisible()) && (await settledSummary.isVisible())) {
        await click(settledSummary, 0.5);
      }

      await offCamera(page, () => verifyBtn.waitFor({ timeout: 15_000 }));
      await show(verifyBtn, 1.4);
      await click(verifyBtn, 0.4);
      const resultCell = monitor.locator('td').filter({ hasText: '✓ PASS' }).first();
      await offCamera(page, () => resultCell.waitFor({ timeout: 15_000 }));
      await show(resultCell, 5.2);

      const donorFlowHeading = page
        .getByRole('heading', { name: /Layered donor flows|支援団体・基金ごとの資金の流れ/ })
        .first();
      await show(cardOf(donorFlowHeading), 5.0);

      await openReady(page, '/status');
      const auditSection = page.locator('section[aria-labelledby="check-yourself"]').first();
      await offCamera(page, () => auditSection.waitFor({ timeout: 15_000 }));
      await show(auditSection, 5.0);
    },
  },
  {
    // Read-only: shows a live glass donation box (/c/amakusa-meals) with on-chain balances, the Senbazuru (thousand
    // paper cranes) grid where each crane links to a ledger tx, and the Money Trail / Spending Reports tab.
    name: 'box',
    run: async (page) => {
      await openReady(page, '/c/amakusa-meals');
      const cranesHeading = page.getByRole('heading', { name: /^(Thousand cranes|千羽鶴)$/ });
      await offCamera(page, () => cranesHeading.waitFor({ timeout: 30_000 }));
      await show(page.locator('.stats').first(), 3.0);
      await show(cardOf(cranesHeading), 5.0);

      const trailTab = page.locator('input.tab[aria-label]').filter({
        has: page.locator(
          'xpath=self::*[contains(@aria-label,"Where the money went") or contains(@aria-label,"お金の行き先")]',
        ),
      });
      await click(trailTab.first(), 0.5);
      const trailHeading = page.getByRole('heading', {
        name: /^(Where the money went|お金の行き先)$/,
      });
      await offCamera(page, () => trailHeading.waitFor({ timeout: 15_000 }));
      await show(cardOf(trailHeading), 5.2);
    },
  },
  {
    name: 'threat',
    run: async (page) => {
      await page.setContent(slide(threatModelHtml()));
      await hold(15);
      look(page, WHOLE_PAGE);
      await page.mouse.wheel(0, 600);
      await hold(20);
    },
  },
  {
    name: 'outro',
    run: async (page) => {
      await page.setContent(
        slide(`<h1>xrpeco</h1>
<p class="big">安全に託し、台帳で確かめ、直接届ける。<br>Safe to give. Open to verify. Direct to reach.</p>
<p><code>${BASE}/relief</code></p>
<p><code>docker compose up</code></p>`),
      );
      await hold(10);
    },
  },
];

// Opens each hash shown by the last relief step on the testnet explorer, records it, and returns to the page.
async function openExplorer(page: Page, links: Locator, seconds: number) {
  const scene = currentScene;

  const hrefs = await links.evaluateAll((items) =>
    items.map((item) => item.getAttribute('href') ?? ''),
  );

  hashes[scene] = hrefs.map((href) => href.split('/').pop() ?? href);

  if (hrefs[0]) {
    await showTransaction(page, hrefs[0], seconds);
  }
}

// The explorer can take 15 s to draw a transaction, and its cookie banner (Osano) arrives after the page and covers
// the heading. Neither is filmed: the camera comes back once the result badge, the last thing drawn, is there.
async function showTransaction(
  page: Page,
  url: string,
  seconds: number,
  drawn: RegExp = /^(Success|成功)$/,
) {
  await offCamera(page, async () => {
    await open(page, url);
    await page
      .getByText(drawn)
      .first()
      .waitFor({ timeout: 60_000 })
      .catch(() => undefined);
    await page.addStyleTag({ content: '[class*="osano-cm-"] { display: none !important; }' });
  });
  await hold(seconds);
}

const slide = (
  body: string,
) => `<!doctype html><meta charset="utf-8"><body style="margin:0;padding:48px;
font:20px/1.5 system-ui,'Hiragino Sans',sans-serif;background:#0f172a;color:#f8fafc">${body}
<style>h1{font-size:44px;margin:0 0 16px}.big{font-size:30px}code{color:#fbbf24}
table{border-collapse:collapse;font-size:15px}td,th{border:1px solid #334155;padding:6px 10px;vertical-align:top}</style>`;

const cell = (tag: string, text: string) => `<${tag}>${text.replaceAll('<', '&lt;')}</${tag}>`;

const threatModelHtml = () => {
  const doc = readFileSync('docs/hackathon.md', 'utf8');
  const lines = doc.split('\n');
  const start = lines.findIndex((line) => line.includes('脅威モデル（Threat Model）'));
  const length = lines.slice(start + 1).findIndex((line) => line.startsWith('## '));
  const section = lines.slice(start, length < 0 ? undefined : start + 1 + length).join('\n');

  const rows = section
    .split('\n')
    .filter((line) => line.startsWith('|') && !/^\|\s*-/.test(line))
    .map((line) =>
      line
        .split('|')
        .slice(1, -1)
        .map((cell) => cell.trim().replaceAll('**', '').replaceAll('`', '')),
    );

  return `<h1>脅威モデル / Threat model</h1><table>${rows
    .map(
      (row, index) =>
        `<tr>${row.map((text) => cell(index === 0 ? 'th' : 'td', text)).join('')}</tr>`,
    )
    .join('')}</table>`;
};

let currentScene = '';

// --preflight: reads production and the ledger, sends nothing, prints what is missing for a recording and exits 1 if
// a recording would fail. The checks stand in for the manual list in docs/demo/checklist.md.
type Level = Check['level'];

const CLIO_RPC = 'https://clio.altnet.rippletest.net:51234';

type RpcParams = Record<string, boolean | number | string>;

const git = (...gitArgs: Array<string>) =>
  execFileSync('git', gitArgs, { encoding: 'utf8' }).trim();

const rpc = async <T>(method: string, params: RpcParams): Promise<T> => {
  const response = await fetch(CLIO_RPC, {
    body: JSON.stringify({ method, params: [params] }),
    headers: { 'content-type': 'application/json' },
    method: 'POST',
  });

  // SAFETY: each caller names the shape of the rippled result it reads (account_lines, account_objects, account_tx).
  return ((await response.json()) as { result: T }).result;
};

const preflight = async () => {
  const results: Array<{ detail: string; level: Level; name: string }> = [];

  const note = (level: Level, name: string, detail: string) =>
    results.push({ detail, level, name });

  const health = await fetch(`${BASE}/api/health`).then(
    // SAFETY: /api/health answers { ok, network, ... } (routes/api/health).
    (response) => response.json() as Promise<{ network?: string; ok?: boolean }>,
    () => null,
  );

  note(
    health?.ok && health.network === 'xrpl:testnet' ? 'ok' : 'fail',
    'health',
    health ? `ok=${health.ok} network=${health.network}` : 'no answer',
  );

  const page = await fetch(`${BASE}/relief`, { redirect: 'manual' }).catch(() => null);
  note(
    page?.status === 200 ? 'ok' : 'fail',
    'page',
    page?.status === 200 ? '/relief opens' : `/relief answered ${page?.status ?? 'nothing'}`,
  );

  // Issuing the credential ("1.") and setting up escrows ("2.") both need a sign-in
  // (routes/api/relief-ledger.ts). An unknown household is refused after the sign-in check and before anything is
  // signed, so these probes send nothing.
  const probes = await Promise.all(
    (['credential', 'escrow'] as const).map((action) =>
      fetch(`${BASE}/api/relief-ledger`, {
        body: JSON.stringify({ action, householdId: 'hh-preflight-probe' }),
        headers: { 'content-type': 'application/json' },
        method: 'POST',
      }).then(
        (response) => response.status,
        () => null,
      ),
    ),
  );

  if (!probes.some((status) => status === 401 || status === 403)) {
    note(
      probes.includes(null) ? 'fail' : 'ok',
      'sign-in',
      probes.includes(null)
        ? 'a probe got no answer'
        : `not required on this deployment (credential/escrow probes answered ${probes.join('/')})`,
    );
  } else if (!args['storage-state']) {
    note(
      'fail',
      'sign-in',
      `this deployment requires it for "1. Issue the credential" (${probes[0]}) and "2. Set up escrows" (${probes[1]}); save a signed-in browser with: playwright open --save-storage=tools/demo/out/staff.json <url>/login, then pass --storage-state`,
    );
  } else {
    // SAFETY: Playwright's storageState file is { cookies: [{ name, value, expires, domain }] }.
    const state = JSON.parse(readFileSync(args['storage-state'], 'utf8')) as {
      cookies: Array<{ domain: string; expires: number; name: string; value: string }>;
    };

    const cookie = state.cookies
      .filter(
        (item) =>
          new URL(BASE).hostname.endsWith(item.domain.replace(/^\./, '')) &&
          (item.expires === -1 || item.expires > Date.now() / 1000),
      )
      .map((item) => `${item.name}=${item.value}`)
      .join('; ');

    const session = await fetch(`${BASE}/api/auth/get-session`, { headers: { cookie } }).then(
      // SAFETY: Better Auth answers { user, session } or null.
      (response) => response.json() as Promise<{ user?: { email?: string } } | null>,
      () => null,
    );

    note(
      session?.user ? 'ok' : 'fail',
      'sign-in',
      session?.user
        ? `${args['storage-state']} is signed in (${session.user.email ?? 'user'})`
        : `${args['storage-state']} has no live session; sign in again and save it`,
    );
  }

  const view = await fetch(`${BASE}/api/relief-ledger`).then(
    // SAFETY: routes/api/relief-ledger.ts answers GET with { configured, grants }.
    (response) => response.json() as Promise<{ configured: boolean; grants: Array<Grant> }>,
    () => null,
  );

  note(
    view?.configured ? 'ok' : 'fail',
    'demo accounts on the server',
    view?.configured ? 'RELIEF_DEMO_SEED is set' : 'the server cannot sign (not configured)',
  );

  // The ledger reads (open escrows, donor RLUSD against one cycle, credentials, Tickets) are src/demo/reliefReadiness.ts,
  // the same checks as tools/demo/relief-accounts.ts --status.
  const status = await readReliefStatus(historyClient('xrpl:testnet'), HOUSEHOLD);

  for (const { detail, level, name } of reliefChecks(status)) {
    note(level, name, detail);
  }

  const sato = MOCK_HOUSEHOLDS.find((household) => household.id === HOUSEHOLD);

  note(
    'ok',
    'recording arguments',
    'a household under "not issued" in eligibility credentials lets the credential scene send a new CredentialCreate (--credential-household <id>); with every household issued, pass the --credential-tx below',
  );

  if (
    sato &&
    status.credentials.some(
      (credential) =>
        credential.kind === 'RISAI' &&
        credential.subject === sato.wallet &&
        credential.state !== 'missing',
    )
  ) {
    const { transactions = [] } = await rpc<{
      transactions?: Array<{
        hash?: string;
        tx?: { TransactionType?: string; hash?: string };
        tx_json?: { TransactionType?: string; hash?: string };
      }>;
    }>('account_tx', { account: sato.wallet, forward: true, limit: 200 });

    // Clio answers with tx_json (API v2) or tx (v1).
    const create = transactions.find(
      (entry) => (entry.tx_json ?? entry.tx)?.TransactionType === 'CredentialCreate',
    );

    const createHash = create?.hash ?? (create?.tx_json ?? create?.tx)?.hash;

    note(
      createHash ? 'ok' : 'warn',
      `${HOUSEHOLD} CredentialCreate`,
      createHash ? `--credential-tx ${createHash}` : 'not found in the first 200 transactions',
    );
  }

  try {
    // SAFETY: wrangler's --json output is an array of deployments with created_on.
    const list = JSON.parse(
      execFileSync('vp', ['exec', 'wrangler', 'deployments', 'list', '--name', 'eco', '--json'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }),
    ) as Array<{ created_on: string }>;

    const deployed = list.at(-1)?.created_on;

    const newer = git(
      'log',
      `--since=${deployed}`,
      '--format=%h %s',
      '--',
      'pages',
      'routes',
      'src',
      'crons',
      'db',
      'middleware',
      'void.config.ts',
    )
      .split('\n')
      .filter(Boolean);

    note(
      newer.length === 0 ? 'ok' : 'warn',
      'deployed commit',
      `last deploy ${deployed}; HEAD ${git('rev-parse', '--short', 'HEAD')} has ${newer.length} app commit(s) after it${newer.length > 0 ? ` (newest: ${newer[0]})` : ''}. Production does not report its commit, so this compares times`,
    );
  } catch {
    note(
      'warn',
      'deployed commit',
      'wrangler deployments list failed (Cloudflare credentials?); ask the owner which commit is live',
    );
  }

  for (const { detail, level, name } of results) {
    console.log(
      `${level === 'ok' ? 'OK  ' : level === 'warn' ? 'WARN' : 'FAIL'} ${name}: ${detail}`,
    );
  }

  const failed = results.filter((result) => result.level === 'fail');
  console.log(
    failed.length === 0 ? 'preflight: ready to record' : `preflight: ${failed.length} blocking`,
  );

  return failed.length === 0 ? 0 : 1;
};

if (args.preflight) {
  process.exit(await preflight());
}

const selected = new Set(
  (args.scenes ?? 'intro,eligibility,credential,escrow,refusal,claim,expiry,threat,outro').split(
    ',',
  ),
);

const scenes = reliefScenes.filter((scene) => selected.has(scene.name));
const outDir = args.out;

mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({ headless: !args.headed });

// One context for every scene keeps the claim codes in localStorage; a page per scene gives a file per scene.
const context = await browser.newContext({
  locale: args.locale,
  serviceWorkers: e2eToken && !selected.has('anpi') ? 'block' : 'allow',
  storageState: args['storage-state'],
  viewport: FRAME,
});

await passTurnstile(context);

await context.addInitScript(pinLocale, { locale: args.locale, origin: new URL(BASE).origin });

if (args.cursor) {
  await context.addInitScript(cursorScript);
}

const filmed: Array<{ file: string; take: Take }> = [];
const report: Array<{ error?: string; scene: string; seconds: number; skipped?: string }> = [];

for (const [index, scene] of scenes.entries()) {
  currentScene = scene.name;

  const file = `${outDir}/${String(index + 1).padStart(2, '0')}-${scene.name}.mp4`;
  const page = await newTakePage(context, args.locale, `${outDir}/.raw/${scene.name}`);
  page.on('response', async (response) => {
    if (response.url().endsWith('/api/relief-ledger') && response.request().method() === 'POST') {
      // SAFETY: routes/api/relief-ledger.ts answers POST with ActionResponse (pages/relief.tsx) or a JSON error.
      const body = (await response.json().catch(() => ({}))) as {
        escrows?: Array<{ createHash: string }>;
        hashes?: Array<string>;
      };

      hashes[`${scene.name}:api`] = [
        ...(hashes[`${scene.name}:api`] ?? []),
        ...(body.hashes ?? []),
        ...(body.escrows ?? []).map((item) => item.createHash),
      ];
    }
  });
  const started = Date.now();
  let error: string | undefined;
  let skipped: string | undefined;

  try {
    skipped = (await scene.run(page, { browser, index, outDir })) || undefined;
  } catch (error_) {
    error = error_ instanceof Error ? error_.message : String(error_);
  }

  // A second device films its own scene only; nothing after it belongs in its file.
  for (const other of devices) {
    await takes.get(other.page)?.stop();
  }

  const take = takes.get(page);

  await take?.stop();
  await page.close();

  if (take && !skipped) {
    filmed.push({ file, take });
  }

  const seconds = Math.round((Date.now() - started) / 1000);
  report.push({ error, scene: scene.name, seconds, skipped });
  console.log(
    skipped
      ? `WARN skipped ${scene.name}: ${skipped}`
      : `${error ? 'FAIL' : 'OK  '} ${scene.name} ${seconds}s ${file}${error ? ` — ${error}` : ''}`,
  );
}

await context.close();
await Promise.all(devices.map((other) => other.context.close()));
await browser.close();

for (const other of devices) {
  const take = takes.get(other.page);

  if (other.file && take) {
    filmed.push({ file: other.file, take });
  }
}

// Encoded after the last scene: the escrow → claim → expiry chain runs against 60–180 s ledger deadlines.
for (const { file, take } of filmed) {
  try {
    saveTake(take, file);
  } catch (error_) {
    const error = error_ instanceof Error ? error_.message : String(error_);

    report.push({ error, scene: file, seconds: 0 });
    console.log(`FAIL ${error}`);
  }
}

rmSync(`${outDir}/.raw`, { force: true, recursive: true });

writeFileSync(
  `${outDir}/hashes.json`,
  `${JSON.stringify({ base: BASE, hashes, report }, null, 2)}\n`,
);

process.exit(report.some((item) => item.error) ? 1 : 0);
