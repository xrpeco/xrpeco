import { expect, test } from 'vite-plus/test';
import { ECO_PATH } from '../EcoMark.tsx';
import { qrSvg } from '../qrSvg.ts';

const text = 'xrp.eco/voucher/13108/6f1e';

const widthOf = (svg: string) => Number(/viewBox="0 0 (\d+) \d+"/.exec(svg)?.[1] ?? 0);

test('the plain code is uqr’s own SVG, with one path and no brand tile', () => {
  const svg = qrSvg(text);

  expect(svg.startsWith('<svg ')).toBe(true);
  expect(svg.match(/<path /g)).toHaveLength(1);
  expect(svg).not.toContain('#0f141d');
  expect(widthOf(svg)).toBeGreaterThan(0);
});

test('the branded code adds the 回 mark on a white tile and raises error correction to H', () => {
  const plain = qrSvg(text);
  const branded = qrSvg(text, { brand: true });

  expect(branded).toContain(ECO_PATH);
  expect(branded).toContain('fill="white"');
  expect(branded.match(/<path /g)).toHaveLength(2);
  // H stores more redundancy, so the same text needs a larger symbol than L.
  expect(widthOf(branded)).toBeGreaterThan(widthOf(plain));
});

test('the tile covers about a fifth of the code and sits centred', () => {
  const branded = qrSvg(text, { brand: true });
  const width = widthOf(branded);
  const rect =
    /<rect fill="white" height="([\d.]+)" rx="[\d.]+" width="([\d.]+)" x="([\d.]+)" y="([\d.]+)"\/>/.exec(
      branded,
    );

  expect(rect).not.toBeNull();
  const [, height, rectWidth, x, y] = rect!.map(Number);
  const share = rectWidth / width;

  expect(share).toBeGreaterThan(0.15);
  expect(share).toBeLessThan(0.25);
  expect(x + rectWidth / 2).toBeCloseTo(width / 2, 0);
  expect(Number(y) + height / 2).toBeCloseTo(width / 2, 0);
});
