import { vi } from 'vite-plus/test';

type Options = { callback: (token: string) => void; 'error-callback': (code: string) => void };

type Outcome = { answer?: () => void; next: 'fail' | 'pass' | 'wait' };

/**
 * Stands in for Cloudflare's api.js: every widget fails or passes as `outcome.next` says when it runs, and each pass
 * hands out the next numbered token. With `wait`, the check runs until the test calls `outcome.answer()`.
 */
export const turnstile = () => {
  const outcome: Outcome = { next: 'pass' };
  const widgets = new Map<string, Options>();
  let issued = 0;

  vi.stubGlobal('turnstile', {
    execute: (id: string) => {
      const options = widgets.get(id);
      const pass = () => options?.callback(`token-${++issued}`);

      if (outcome.next === 'wait') {
        outcome.answer = pass;
      } else if (outcome.next === 'fail') {
        queueMicrotask(() => options?.['error-callback']('300030'));
      } else {
        queueMicrotask(pass);
      }
    },
    remove: () => undefined,
    render: (_box: HTMLElement, options: Options) => {
      const id = `w${widgets.size + 1}`;
      widgets.set(id, options);

      return id;
    },
  });

  return outcome;
};
