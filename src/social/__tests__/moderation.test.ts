import { expect, test } from 'vite-plus/test';
import { evaluatePostTrust } from '../moderation.ts';

test('flags known disaster animal-escape rumors and scam transfer links', () => {
  const rumor = evaluatePostTrust({
    body: '動物園からライオンが逃げた！拡散希望！',
  });

  expect(rumor.level).toBe('flagged');
  // The animal-escape hoax and the call to share are two separate flags.
  expect(rumor.flags).toHaveLength(2);

  const scam = evaluatePostTrust({
    body: '緊急寄付はこちらの口座番号へ今すぐ送金してください https://evil.example/pay',
  });

  expect(scam.level).toBe('flagged');
  // The transfer request and the outside link are two separate flags.
  expect(scam.flags).toHaveLength(2);
});

test('a single outside link only asks for caution', () => {
  const linked = evaluatePostTrust({
    body: '給水所の地図をまとめました https://example.com/map',
  });

  expect(linked.level).toBe('caution');
  expect(linked.flags).toHaveLength(1);
});

const flagged = (body: string) => evaluatePostTrust({ body }).flags.length;

test('a lookalike of an official domain is an outside link; the real domains are not', () => {
  expect(flagged('公式の案内 https://xrp.eco.evil.example/c/kumamoto')).toBe(1);
  expect(flagged('避難所一覧 https://evil.example/www.jma.go.jp/list')).toBe(1);
  expect(flagged('避難所一覧 https://evil.example/?ref=city.kumamoto.lg.jp')).toBe(1);
  expect(flagged('ログイン https://xrp-eco.example/login')).toBe(1);
  expect(flagged('気象庁 https://www.jma.go.jp/bosai/map.html#5/34.5/137')).toBe(0);
  expect(flagged('熊本市 https://www.city.kumamoto.lg.jp/hpkiji/pub/detail.aspx')).toBe(0);
  expect(flagged('募金箱 https://xrp.eco/c/kumamoto-sonae')).toBe(0);
  expect(flagged('NHK https://www3.nhk.or.jp/news/')).toBe(0);
});

test('keeps ordinary signed citizen reports unverified without false-positive flags', () => {
  const report = evaluatePostTrust({
    body: '押上駅前の給水車は待ち時間15分ほどです。家族は全員無事です。',
    hasLocation: true,
    hasPhoto: true,
  });

  expect(report.level).toBe('unverified');
  expect(report.flags).toEqual([]);
});
