import { expect, test } from 'vite-plus/test';
import { campaignPins } from '../campaignPins.ts';

const campaigns = [
  { id: 'a', prefecture: '東京都' as const },
  { id: 'b', prefecture: '大阪府' as const },
  { id: 'c', prefecture: '東京都' as const },
];

test('each prefecture with campaigns gets one pin holding its campaigns', () => {
  const pins = campaignPins(campaigns, '');

  expect(pins.map((pin) => pin.campaigns.map((c) => c.id))).toEqual([['a', 'c'], ['b']]);
});

test('a chosen prefecture hides the pins of every other prefecture', () => {
  const pins = campaignPins(campaigns, '大阪府');

  expect(pins.map((pin) => pin.campaigns.map((c) => c.id))).toEqual([['b']]);
});
