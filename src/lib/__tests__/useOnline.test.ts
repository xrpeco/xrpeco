import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';

type Answer = Response | Error;

// The browser around the module: its network flag, its events, and what the network answers the probe.
const browser = (answers: Array<Answer>, onLine = true) => {
  const win = new EventTarget();
  const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  const nav = { onLine };
  const asked: Array<string> = [];

  vi.stubGlobal('window', win);
  vi.stubGlobal('document', doc);
  vi.stubGlobal('navigator', nav);
  vi.stubGlobal('fetch', async (url: string) => {
    asked.push(url);
    const answer = answers.length > 1 ? answers.shift()! : answers[0];

    if (answer instanceof Error) {
      throw answer;
    }

    return answer;
  });

  return { asked, doc, nav, win };
};

const manifest = () =>
  new Response(null, { headers: { 'content-type': 'application/manifest+json' }, status: 200 });
const noRoute = new TypeError('Failed to fetch');

const load = async () => {
  vi.resetModules();
  const { isOnline, subscribeOnline } = await import('../useOnline.ts');
  const changes = { count: 0 };
  const unsubscribe = subscribeOnline(() => changes.count++);

  // Lets the probe the first subscriber starts settle.
  await vi.advanceTimersByTimeAsync(0);

  return { changes, isOnline, unsubscribe };
};

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test('a network that answers keeps the app online, after one request for a static file', async () => {
  const { asked } = browser([manifest()]);
  const { isOnline } = await load();

  expect(isOnline()).toBe(true);
  expect(asked).toEqual(['/manifest.webmanifest']);
});

test('a Wi-Fi with no internet reads as offline although the browser says online', async () => {
  browser([noRoute]);
  const { changes, isOnline } = await load();

  expect(isOnline()).toBe(false);
  expect(changes.count).toBe(1);
});

test('a captive portal that answers every request with its login page does not count as online', async () => {
  browser([
    new Response('<html>Log in to Shelter Wi-Fi</html>', {
      headers: { 'content-type': 'text/html' },
    }),
  ]);
  const { isOnline } = await load();

  expect(isOnline()).toBe(false);
});

test('it reads as online again once the internet comes back, without any browser event', async () => {
  browser([noRoute, noRoute, manifest()]);
  const { isOnline } = await load();

  await vi.advanceTimersByTimeAsync(15_000);
  expect(isOnline()).toBe(false);

  await vi.advanceTimersByTimeAsync(15_000);
  expect(isOnline()).toBe(true);
});

test('the browser saying offline is offline, and the network is asked again when it says online', async () => {
  const { asked, nav, win } = browser([manifest()], false);
  const { changes, isOnline } = await load();

  expect(isOnline()).toBe(false);
  expect(asked).toEqual([]);

  nav.onLine = true;
  win.dispatchEvent(new Event('online'));
  await vi.advanceTimersByTimeAsync(0);

  expect(isOnline()).toBe(true);
  expect(changes.count).toBe(1);
  expect(asked).toEqual(['/manifest.webmanifest']);
});

test('coming back to the front asks the network again, so a signal lost meanwhile shows', async () => {
  const { doc } = browser([manifest(), noRoute]);
  const { isOnline } = await load();

  expect(isOnline()).toBe(true);

  doc.dispatchEvent(new Event('visibilitychange'));
  await vi.advanceTimersByTimeAsync(0);

  expect(isOnline()).toBe(false);
});

// A dead shelter network can last hours: a phone in a pocket must not keep waking up for it.
test('a hidden tab stops asking the network, and asks again when it comes back to the front', async () => {
  const { asked, doc } = browser([noRoute, noRoute, manifest()]);
  const { isOnline } = await load();

  doc.visibilityState = 'hidden';
  await vi.advanceTimersByTimeAsync(15_000);
  expect(asked).toHaveLength(2);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(asked).toHaveLength(2);

  doc.visibilityState = 'visible';
  doc.dispatchEvent(new Event('visibilitychange'));
  await vi.advanceTimersByTimeAsync(0);

  expect(asked).toHaveLength(3);
  expect(isOnline()).toBe(true);
});

test('nothing is asked once no component listens', async () => {
  const { asked } = browser([noRoute]);
  const { unsubscribe } = await load();

  unsubscribe();
  await vi.advanceTimersByTimeAsync(60_000);

  expect(asked).toHaveLength(1);
});
