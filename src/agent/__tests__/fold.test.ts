import { expect, test } from 'vite-plus/test';
import { foldAnswer } from '../fold.ts';

test('fold: a short answer is shown whole', () => {
  expect(foldAnswer('近くの避難所は市民体育館です。')).toEqual({
    lead: '近くの避難所は市民体育館です。',
    rest: '',
  });
});

test('fold: a long answer keeps its opening up to a sentence end, and nothing is lost', () => {
  const first = '要点: 最寄りの避難所は市民体育館で、徒歩 10 分です。';
  const text = `${first}${'詳しい説明が続きます。'.repeat(40)}`;
  const { lead, rest } = foldAnswer(text);

  expect(lead.endsWith('。')).toBe(true);
  expect(lead.length).toBeLessThanOrEqual(240);
  expect(lead.startsWith(first)).toBe(true);
  expect(rest.length).toBeGreaterThan(0);
  expect(lead + rest).toBe(text);
});

test('fold: with no sentence end in reach the opening is cut at 240 characters', () => {
  const { lead, rest } = foldAnswer('a'.repeat(500));

  expect(lead).toHaveLength(240);
  expect(rest).toHaveLength(260);
});
