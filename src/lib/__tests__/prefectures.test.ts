import { expect, test } from 'vite-plus/test';
import { prefectureName, prefectureOfJis } from '../prefectures.ts';

test.each(['00', '48', '1', '013', 'TK', '', undefined])(
  'non-JIS code %j maps to no prefecture',
  (code) => {
    expect(prefectureOfJis(code)).toBeNull();
  },
);

test('an English reader sees English prefecture names; Japanese and Chinese readers, and text that is no prefecture, keep the stored text', () => {
  expect(prefectureName('東京都', 'en-US')).toBe('Tokyo');
  expect(prefectureName('沖縄県', 'vi-VN')).toBe('Okinawa');
  expect(prefectureName('東京都', 'ja-JP')).toBe('東京都');
  expect(prefectureName('東京都', 'zh-CN')).toBe('東京都');
  expect(prefectureName('江戸川区', 'en-US')).toBe('江戸川区');
});
