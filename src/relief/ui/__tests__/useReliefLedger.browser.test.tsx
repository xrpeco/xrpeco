import { afterEach, expect, test, vi } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser/context';
import { browserRender } from '../../../test/browserRender.tsx';
import { LEDGER_POLL_MS } from '../reliefView.ts';
import useReliefLedger from '../useReliefLedger.ts';

const render = browserRender();

function Reader() {
  useReliefLedger();

  return null;
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(document, 'hidden');
});

test('a hidden tab stops reading the ledger, and reads it once when it is shown again', async () => {
  let hidden = false;
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });

  const realFetch = globalThis.fetch;
  let ledgerReads = 0;

  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
    if (!new Request(input).url.includes('/api/relief-ledger')) {
      return realFetch(input, init);
    }

    ledgerReads += 1;

    return Promise.resolve(Response.json({ grants: [] }));
  });

  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  render(<Reader />);
  // The first read, or two when the test browser's locale remounts the page.
  await expect.poll(() => ledgerReads).toBeGreaterThan(0);
  const shown = ledgerReads;

  hidden = true;
  vi.advanceTimersByTime(LEDGER_POLL_MS * 3);
  expect(ledgerReads).toBe(shown);

  hidden = false;
  document.dispatchEvent(new Event('visibilitychange'));
  expect(ledgerReads).toBe(shown + 1);

  await vi.advanceTimersByTimeAsync(LEDGER_POLL_MS);
  expect(ledgerReads).toBe(shown + 2);
});

test('an escrow becomes returnable by the validated ledger close time, not the browser clock', async () => {
  const realFetch = globalThis.fetch;
  const cancelAfterUnix = Math.floor(Date.now() / 1000) - 30;
  let ledgerCloseUnix = cancelAfterUnix - 1;
  const statuses: Array<string | undefined> = [];

  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) =>
    new Request(input).url.includes('/api/relief-ledger')
      ? Promise.resolve(
          Response.json({ grants: [{ cancelAfterUnix, status: 'escrowed' }], ledgerCloseUnix }),
        )
      : realFetch(input, init),
  );

  function Status() {
    const { liveGrants, refresh } = useReliefLedger();
    statuses.push(liveGrants[0]?.status);

    return (
      <button onClick={refresh} type="button">
        refresh
      </button>
    );
  }

  render(<Status />);
  await expect.poll(() => statuses.at(-1)).toBe('escrowed');

  ledgerCloseUnix = cancelAfterUnix + 1;
  await page.getByRole('button', { name: 'refresh' }).click();
  await expect.poll(() => statuses.at(-1)).toBe('expired_ready');
});

function PollStatus() {
  const { ledger, loadError } = useReliefLedger();

  return (
    <output>
      {ledger ? 'loaded' : 'empty'}:{loadError ? 'err' : 'ok'}
    </output>
  );
}

test('slow polls do not overlap, and a failed poll sets loadError without dropping previous data', async () => {
  const realFetch = globalThis.fetch;
  let calls = 0;
  const gate = Promise.withResolvers<Response>();

  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
    if (!new Request(input).url.includes('/api/relief-ledger')) {
      return realFetch(input, init);
    }

    calls += 1;
    if (calls === 1) {
      return gate.promise;
    }

    return Promise.resolve(new Response('timeout', { status: 500 }));
  });

  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  render(<PollStatus />);
  await expect.poll(() => calls).toBe(1);
  // While the first request is still in flight, interval ticks must not stack more requests.
  vi.advanceTimersByTime(LEDGER_POLL_MS * 3);
  expect(calls).toBe(1);

  gate.resolve(Response.json({ grants: [] }));
  await expect.element(page.getByRole('status')).toHaveTextContent('loaded:ok');

  // Next poll fails with 500: old data stays and loadError turns true.
  vi.advanceTimersByTime(LEDGER_POLL_MS);
  await expect.element(page.getByRole('status')).toHaveTextContent('loaded:err');
});
