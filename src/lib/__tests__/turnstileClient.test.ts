import { afterEach, expect, test, vi } from 'vite-plus/test';
import { getTurnstileToken } from '../turnstileClient.ts';

type Options = {
  callback: (token: string) => void;
  language: string;
  size: string;
  theme: string;
};

const box = (clientWidth = 328) => ({ clientWidth }) as HTMLElement;

const page = (lang = 'en-US', theme: string | null = null) =>
  vi.stubGlobal('document', { documentElement: { getAttribute: () => theme, lang } });

afterEach(() => {
  vi.useRealTimers();
});

// The sign-up page asks again when its effect re-runs; the abandoned challenge must not hold the next one.
test('an aborted challenge is removed at once and the next call gets its token', async () => {
  const callbacks = new Map<string, (token: string) => void>();
  const render = vi.fn((_container: unknown, options: Options) => {
    const id = `w${callbacks.size + 1}`;
    callbacks.set(id, options.callback);

    return id;
  });
  const remove = vi.fn<(widgetId: string) => void>();
  // The first widget waits for a click that never comes; the second passes at once.
  const execute = (id: string) => id === 'w2' && callbacks.get(id)?.('token-2');

  vi.stubGlobal('turnstile', { execute, remove, render });
  page();

  const controller = new AbortController();
  const abandoned = getTurnstileToken('site-key', 'signup', box(), controller.signal);

  await vi.waitFor(() => expect(render).toHaveBeenCalledOnce());
  controller.abort();

  await expect(abandoned).rejects.toMatchObject({ reason: 'aborted' });
  expect(remove).toHaveBeenCalledWith('w1');
  await expect(getTurnstileToken('site-key', 'signup', box())).resolves.toBe('token-2');
});

test('a challenge nobody answers gives up after a minute and removes its widget', async () => {
  vi.useFakeTimers();
  const remove = vi.fn<(widgetId: string) => void>();

  vi.stubGlobal('turnstile', { execute: () => undefined, remove, render: () => 'w1' });
  page();

  const unanswered = expect(getTurnstileToken('site-key', 'signup', box())).rejects.toMatchObject({
    reason: 'timeout',
  });
  await vi.advanceTimersByTimeAsync(59_999);
  expect(remove).not.toHaveBeenCalled();

  await vi.advanceTimersByTimeAsync(1);
  await unanswered;
  expect(remove).toHaveBeenCalledWith('w1');
});

test('the widget renders in the box it is given, in the app’s language and theme, compact in a narrow box', async () => {
  const render = vi.fn((_container: HTMLElement, options: Options) => {
    queueMicrotask(() => options.callback('token'));

    return 'w1';
  });

  vi.stubGlobal('turnstile', { execute: () => undefined, remove: () => undefined, render });

  page('ja-JP', 'eco-dark');
  const narrow = box(280);
  await getTurnstileToken('site-key', 'signup', narrow);
  expect(render).toHaveBeenLastCalledWith(
    narrow,
    expect.objectContaining({ language: 'ja-jp', size: 'compact', theme: 'dark' }),
  );

  // No `data-theme` means the app follows the OS, and so does the widget.
  page('', null);
  const wide = box(328);
  await getTurnstileToken('site-key', 'faucet', wide);
  expect(render).toHaveBeenLastCalledWith(
    wide,
    expect.objectContaining({ language: 'auto', size: 'flexible', theme: 'auto' }),
  );
});

// A crawling network or a blocker that swallows the request fires neither `load` nor `error`.
test('a script that never loads gives up, and the next call asks for it again', async () => {
  vi.useFakeTimers();

  const scripts: Array<unknown> = [];

  vi.stubGlobal('document', {
    createElement: () => ({ addEventListener: () => undefined, remove: () => undefined }),
    documentElement: { getAttribute: () => null, lang: 'en-US' },
    head: { appendChild: (script: unknown) => scripts.push(script) },
  });

  const stalled = expect(getTurnstileToken('site-key', 'signup', box())).rejects.toMatchObject({
    reason: 'script',
  });
  await vi.advanceTimersByTimeAsync(60_000);
  await stalled;

  const retried = expect(getTurnstileToken('site-key', 'signup', box())).rejects.toMatchObject({
    reason: 'script',
  });
  expect(scripts).toHaveLength(2);
  await vi.advanceTimersByTimeAsync(60_000);
  await retried;
});
