import * as v from 'valibot';
import { beforeEach, expect, test, vi } from 'vite-plus/test';
import { flushProxyAnpi, queueProxyAnpi } from '../../proxy/anpi.ts';
import { flushPosts, queuePost } from '../../social/post.ts';
import { freshStorage, signedMessage, testWallet } from '../../test/fakes.ts';
import { anpiMessage, flushAnpi, queueAnpi } from '../../xrpl/anpi.ts';
import { signedOutbox } from '../signedOutbox.ts';

const outboxes = [
  {
    flush: flushAnpi,
    key: 'eco:anpi-outbox',
    name: 'safety reports',
    queue: queueAnpi,
    url: '/api/anpi',
  },
  {
    flush: flushPosts,
    key: 'eco:post-outbox',
    name: 'board posts',
    queue: queuePost,
    url: '/api/posts',
  },
  {
    flush: flushProxyAnpi,
    key: 'eco:proxy-anpi-outbox',
    name: 'proxy reports',
    queue: queueProxyAnpi,
    url: '/api/proxy-anpi',
  },
];

const wallet = testWallet(7);

const report = (note: string) =>
  signedMessage(
    wallet,
    anpiMessage({ address: wallet.address, at: 1_795_000_000, note, status: 'SAFE' }),
  );

let storage: Map<string, string>;

beforeEach(() => {
  storage = freshStorage();
});

const waitingOnDevice = (key: string) => JSON.parse(storage.get(key) ?? '[]');

// The server answers by the report's note; every request is recorded with the URL it went to.
const server = (statusByNote: Record<string, number>) => {
  const sent: Array<string> = [];

  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const { m } = JSON.parse(String(init?.body));
    const note = String(m).split('\n')[4];

    sent.push(`${url} ${note}`);

    return statusByNote[note] === 200
      ? Response.json({ ok: true })
      : new Response(null, { status: statusByNote[note] });
  });

  return sent;
};

// 200 (stored) and 400 (refused) are final; a server error keeps the report for the next time there is signal.
test.each(outboxes)(
  '$name: each report is sent once and kept only while the server cannot take it',
  async ({ flush, key, queue, url }) => {
    const sent = server({ invalid: 400, ok: 200, 'server-error': 503 });

    queue(report('ok'));
    queue(report('ok'));
    queue(report('invalid'));
    queue(report('server-error'));

    expect(await flush()).toEqual({ refused: [report('invalid')], waiting: 1 });
    expect(sent).toEqual([`${url} ok`, `${url} invalid`, `${url} server-error`]);
    expect(waitingOnDevice(key)).toEqual([report('server-error')]);
  },
);

// The browser saying offline must not skip the POST: its failure is what hands the report to the worker's Background
// Sync (src/sw.ts), which sends it after the app is closed.
test.each(outboxes)(
  '$name: offline, the POST is still tried and nothing is lost',
  async ({ flush, key, queue, url }) => {
    const tried: Array<string> = [];

    vi.stubGlobal('navigator', { onLine: false });
    vi.stubGlobal('fetch', async (target: string) => {
      tried.push(target);
      throw new TypeError('fetch failed');
    });

    queue(report('a'));
    queue(report('b'));

    expect(await flush()).toEqual({ refused: [], waiting: 2 });
    expect(tried).toEqual([url]);
    expect(waitingOnDevice(key)).toEqual([report('a'), report('b')]);
  },
);

test('a second flush while the first is sending shares its result, so a refusal is reported to both', async () => {
  let answer!: (res: Response) => void;

  vi.stubGlobal(
    'fetch',
    () =>
      new Promise<Response>((resolve) => {
        answer = resolve;
      }),
  );

  queuePost(report('invalid'));

  const first = flushPosts();
  const second = flushPosts();

  answer(new Response('bad', { status: 400 }));

  expect(await Promise.all([first, second])).toEqual([
    { refused: [report('invalid')], waiting: 0 },
    { refused: [report('invalid')], waiting: 0 },
  ]);
  expect(waitingOnDevice('eco:post-outbox')).toEqual([]);
});

// 425 is the server saying "come back later" (a phone clock ahead of ours): the report must survive until it is valid.
test.each(outboxes)(
  '$name: a refusal is kept aside for the page to show, a retry-later answer keeps the report',
  async ({ flush, key, queue }) => {
    server({ invalid: 400, 'too-early': 425 });

    queue(report('invalid'));
    queue(report('too-early'));

    expect(await flush()).toEqual({ refused: [report('invalid')], waiting: 1 });
    expect(waitingOnDevice(key)).toEqual([report('too-early')]);
    expect(waitingOnDevice(`${key}:refused`)).toEqual([report('invalid')]);
  },
);

test('only the last 20 refused reports are kept', async () => {
  const notes = Array.from({ length: 22 }, (_, i) => `bad-${i}`);

  server(Object.fromEntries(notes.map((note) => [note, 400])));

  for (const note of notes) {
    queueAnpi(report(note));
  }

  await flushAnpi();

  expect(waitingOnDevice('eco:anpi-outbox:refused')).toEqual(notes.slice(2).map(report));
});

// A captive portal (a shelter's Wi-Fi sign-in page) answers every POST with 200 and its own HTML.
test.each(outboxes)(
  '$name: a 200 that is not the server saying ok keeps the report',
  async ({ flush, key, queue }) => {
    vi.stubGlobal(
      'fetch',
      async () =>
        new Response('<html>Sign in to the Wi-Fi</html>', {
          headers: { 'content-type': 'text/html' },
          status: 200,
        }),
    );

    queue(report('a'));

    expect(await flush()).toEqual({ refused: [], waiting: 1 });
    expect(waitingOnDevice(key)).toEqual([report('a')]);
  },
);

test.each(outboxes)(
  '$name: one unreadable entry costs only itself, and its text is kept aside',
  ({ key, queue }) => {
    const raw = JSON.stringify([report('a'), { k: 1 }]);

    storage.set(key, raw);
    queue(report('b'));

    expect(waitingOnDevice(key)).toEqual([report('a'), report('b')]);
    expect(storage.get(`${key}:bad`)).toBe(raw);
  },
);

test('a report queued while a flush is sending is sent by that flush, not left for a trigger that may not come', async () => {
  const sent: Array<string> = [];
  let release!: () => void;

  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });

  vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
    const note = String(JSON.parse(String(init?.body)).m).split('\n')[4];

    sent.push(note);

    if (note === 'first') {
      await gate;
    }

    return Response.json({ ok: true });
  });

  queueAnpi(report('first'));

  const flushing = flushAnpi();

  await vi.waitFor(() => expect(sent).toEqual(['first']));
  queueAnpi(report('second'));
  release();

  expect(await flushing).toEqual({ refused: [], waiting: 0 });
  expect(sent).toEqual(['first', 'second']);
  expect(waitingOnDevice('eco:anpi-outbox')).toEqual([]);
});

// A browser's localStorage: about 5 million characters per site, then QuotaExceededError.
const storageOf = (limit: number) => {
  const items = new Map<string, string>();

  const used = () =>
    [...items].reduce((total, [key, value]) => total + key.length + value.length, 0);

  vi.stubGlobal('localStorage', {
    getItem: (key: string) => items.get(key) ?? null,
    removeItem: (key: string) => void items.delete(key),
    setItem: (key: string, value: string) => {
      if (used() - (items.get(key)?.length ?? 0) + key.length + value.length > limit) {
        throw new DOMException('quota', 'QuotaExceededError');
      }

      items.set(key, value);
    },
  });

  return items;
};

// The size of a real safety report: message, 128-hex signature, 66-hex public key.
const sizedReport = (n: number) => ({
  k: 'ED'.padEnd(66, 'A'),
  m: `xrp.eco/anpi/v1\nrPEPPER7kfTD9w2To4CQk6UCfuHM9c6GDY\nSAFE\n${1_795_800_000 + n}\n家族全員無事です`,
  s: String(n).padStart(128, 'F'),
});

test('when the device is full, a new report is refused with a readable reason and none waiting is lost', () => {
  const limit = 5_000_000;
  const items = storageOf(limit);

  const outbox = signedOutbox(
    'eco:anpi-outbox',
    '/api/anpi',
    v.object({ k: v.string(), m: v.string(), s: v.string() }),
  );

  // Other saved data has left room for about three reports.
  items.set('eco:other', 'x'.repeat(limit - 'eco:other'.length - 'eco:anpi-outbox'.length - 1000));

  outbox.queue(sizedReport(1));
  outbox.queue(sizedReport(2));
  outbox.queue(sizedReport(3));

  // The reason is worded in the reader's language, so the test checks that it is ours and not the browser's.
  let refusal: unknown;

  try {
    outbox.queue(sizedReport(4));
  } catch (error) {
    refusal = error;
  }

  expect(refusal).toBeInstanceOf(Error);
  expect(refusal).not.toBeInstanceOf(DOMException);
  expect(refusal).toMatchObject({
    cause: { name: 'QuotaExceededError' },
    message: expect.not.stringMatching(/quota/i),
  });
  // What the device still holds is what will be sent once online.
  expect(JSON.parse(items.get('eco:anpi-outbox') ?? '[]')).toEqual([
    sizedReport(1),
    sizedReport(2),
    sizedReport(3),
  ]);
});
