import { afterEach, expect, test } from 'vite-plus/test';
import focusPageStart, { focusAfterNavigation } from '../focusPageStart.ts';

const page = (html: string) => {
  const main = document.body.appendChild(document.createElement('main'));
  main.innerHTML = html;

  return main;
};

afterEach(() => {
  document.body.replaceChildren();
});

test('focus lands on the page heading, so a screen reader reads where it landed', () => {
  const main = page('<h1>Pay</h1><p>Amount</p>');

  focusPageStart(main);

  expect(document.activeElement).toBe(main.querySelector('h1'));
  expect(main.hasAttribute('tabindex')).toBe(false);
});

// Still loading, the page has no heading yet. Left focusable, <main> would take focus on every click in its text.
test('without a heading <main> takes focus, and stops being focusable once focus moves on', () => {
  const main = page('<p>Loading…</p><button>Next</button>');

  focusPageStart(main);
  expect(document.activeElement).toBe(main);

  main.querySelector('button')!.focus();

  expect(main.hasAttribute('tabindex')).toBe(false);
});

test('after a navigation focus moves to the new page heading', () => {
  const main = page('<h1>Pay</h1>');

  focusAfterNavigation(main, { hash: '', navigated: true });

  expect(document.activeElement).toBe(main.querySelector('h1'));
});

// On a page load the browser's own start point stays; taking focus would scroll and announce every page twice.
test('the first render takes no focus', () => {
  const main = page('<h1>Pay</h1>');

  focusAfterNavigation(main, { hash: '', navigated: false });

  expect(document.activeElement).toBe(document.body);
});

test('a link to an anchor keeps the browser’s own focus', () => {
  const main = page('<h1>Home</h1><section id="boxes">Boxes</section>');

  focusAfterNavigation(main, { hash: '#boxes', navigated: true });

  expect(document.activeElement).toBe(document.body);
});

test('a page that focused its own field keeps that focus', () => {
  const main = page('<h1>Search</h1><input aria-label="Search">');
  const field = main.querySelector('input')!;
  field.focus();

  focusAfterNavigation(main, { hash: '', navigated: true });

  expect(document.activeElement).toBe(field);
});
