import { afterEach, expect, test, vi } from 'vite-plus/test';
import { announceSent, SENT_EVENT } from '../sent.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

test('a send on the Worker, which has no window, announces nothing and does not throw', () => {
  vi.stubGlobal('window', undefined);

  expect(() => announceSent()).not.toThrow();
});

test('a send in the browser tells /wallet to reread', () => {
  const target = new EventTarget();
  const heard = vi.fn();
  target.addEventListener(SENT_EVENT, heard);
  vi.stubGlobal('window', target);

  announceSent();

  expect(heard).toHaveBeenCalledOnce();
});
