import { expect, test } from 'vite-plus/test';
// guideSummary words the guides through fbs, which needs the locale set up as the app does.
import '../../lib/localeSetup.ts';
import type { Turn } from '../chatState.ts';
import { guideSummary } from '../factText.ts';
import { toggleExpanded, turnText, visibleAnswer } from '../turnView.ts';

const answer = (content: string): Turn => ({ content, role: 'assistant' });

test('a streaming answer is never folded', () => {
  const text = turnText(answer('word '.repeat(2000)), true);

  expect(text.folded.rest).toBe('');
  expect(visibleAnswer(text, false)).toBe(text.bodyText);
});

test('a finished long answer shows its lead until opened', () => {
  const text = turnText(answer('word '.repeat(2000)), false);

  expect(text.folded.rest).not.toBe('');
  expect(visibleAnswer(text, false)).toMatch(/ …$/);
  expect(visibleAnswer(text, true)).toBe(text.bodyText);
});

test('a user turn is never folded', () => {
  const text = turnText({ content: 'word '.repeat(2000), role: 'user' }, false);

  expect(text.folded.rest).toBe('');
});

test('an empty fallback answer is not spoken, a plain answer is', () => {
  expect(
    turnText({ content: '', fallback: 'AI unavailable', role: 'assistant' }, false).spoken,
  ).toBe('');
  expect(turnText(answer('Hello'), false).spoken).toBe('Hello');
});

test('with no model answer, the guide summaries its tools found are read aloud', () => {
  // What /api/agent streams for an app_guide call (src/agent/chatState.ts `step`).
  const steps = [
    {
      args: { topic: 'fees' },
      id: 1,
      name: 'app_guide',
      result: {
        args: { topic: 'fees' },
        name: 'app_guide',
        result: { how: 'The network fee only.', topic: 'fees', url: 'https://xrp.eco/give' },
      },
    },
  ];

  expect(
    turnText({ content: '', fallback: 'AI unavailable', role: 'assistant', steps }, false).spoken,
  ).toBe(guideSummary('fees'));
});

test('toggling an index twice restores the set without mutating the input', () => {
  const before: ReadonlySet<number> = new Set([1]);
  const opened = toggleExpanded(before, 2);

  expect([...opened].sort((a, b) => a - b)).toEqual([1, 2]);
  expect([...before]).toEqual([1]);
  expect([...toggleExpanded(opened, 2)]).toEqual([1]);
});
