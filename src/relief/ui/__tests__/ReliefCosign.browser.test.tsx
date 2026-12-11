import { expect, test, vi } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser/context';
import { browserRender } from '../../../test/browserRender.tsx';
import ReliefCosign from '../ReliefCosign.tsx';

const reply = (txHash: string) =>
  Response.json({
    requests: [
      {
        createdBy: 'staff-a',
        expiresAt: Date.now() + 600_000,
        householdId: 'household',
        id: txHash,
        signers: ['staff-a'],
        tx: { TransactionType: 'CredentialCreate' },
        txHash,
      },
    ],
  });

const render = browserRender();

test('a reply to an older request never replaces the list a newer request already showed', async () => {
  // The test browser reports en-US: switching to it remounts the panel, which sends an extra request.
  localStorage.setItem('fbtee:locale', 'ja-JP');

  const older = Promise.withResolvers<Response>();
  const replies = [older.promise, Promise.resolve(reply('NEWER'))];
  const realFetch = globalThis.fetch;
  let cosignCalls = 0;

  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
    if (!new Request(input).url.includes('/api/relief-cosign')) {
      return realFetch(input, init);
    }

    cosignCalls += 1;

    return replies.shift() ?? Promise.reject(new Error('unexpected request'));
  });

  render(<ReliefCosign onSent={() => {}} reloads={0} userId="staff-b" />);
  await expect.poll(() => cosignCalls).toBe(1);
  render(<ReliefCosign onSent={() => {}} reloads={1} userId="staff-b" />);
  await expect.element(page.getByText('NEWER')).toBeVisible();

  older.resolve(reply('OLDER'));
  await older.promise;
  // Two frames: the stale reply's state update and its re-render have both run.
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

  expect(page.getByText('OLDER').query()).toBeNull();
  await expect.element(page.getByText('NEWER')).toBeVisible();
});
