import '../../App.css';
// ShelterMap imports Leaflet on mount. Loading it with this file keeps that cold import, over 5 s in a full run with
// the dev server busy, out of the 1 s expect.poll in waitForMapReady.
import 'leaflet';
import 'leaflet/dist/leaflet.css';
import { expect, test, vi } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser/context';
import { browserRender } from '../../test/browserRender.tsx';
import ShelterMap from '../ShelterMap.tsx';

const shelter = {
  a: '千代田区丸の内1丁目',
  h: [1],
  lat: 35.6812,
  lng: 139.7671,
  n: '東京駅前広場',
};

// Real browser events drive this test, so it renders without act(): React warns about act() outside a test
// environment and about real events inside one. The expect.element/poll waits below are the synchronisation.
const render = browserRender();

// Every GSI tile becomes an empty image, so the test never waits on the real tile server.
vi.mock('leaflet', async (original) => {
  const leaflet = await original<{ default: typeof import('leaflet') }>();
  leaflet.default.TileLayer.prototype.getTileUrl = () =>
    'data:image/gif;base64,R0lGODlhAQABAAAAACw=';
  return leaflet;
});

const waitForMapReady = async (map: ReturnType<typeof page.getByRole>) => {
  await expect
    .poll(() => {
      const region = map.query();

      if (!region) {
        return false;
      }

      const rect = region.getBoundingClientRect();
      const canvas = region.querySelector<HTMLCanvasElement>('.leaflet-overlay-pane canvas');

      if (
        rect.width <= 0 ||
        rect.height <= 0 ||
        !canvas ||
        canvas.width <= 0 ||
        canvas.height <= 0
      ) {
        return false;
      }

      // Leaflet sizes the padded overlay canvas from map.getSize(); wait until it covers the settled region.
      const canvasRect = canvas.getBoundingClientRect();

      if (canvasRect.width < rect.width || canvasRect.height < rect.height) {
        return false;
      }

      if (region.querySelectorAll('img.leaflet-tile').length === 0) {
        return false;
      }

      const ctx = canvas.getContext('2d');

      if (!ctx) {
        return false;
      }

      // Markers paint on Leaflet's requestAnimationFrame redraw; non-zero alpha proves the marker and its hit bounds exist.
      const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);

      for (let i = 3; i < data.length; i += 4) {
        if (data[i]! > 0) {
          return true;
        }
      }

      return false;
    })
    .toBe(true);
};

// Markers are drawn on a canvas, so only a real browser can tell whether a tap reaches one.
test('tapping a shelter shows its name, address and directions', async () => {
  // The test browser reports en-US; a saved choice keeps the Japanese labels this test reads.
  localStorage.setItem('fbtee:locale', 'ja-JP');

  render(<ShelterMap center={shelter} onMove={() => {}} shelters={[shelter]} />);

  const map = page.getByRole('region');
  await waitForMapReady(map);
  await map.click();

  await expect.element(page.getByText(shelter.n)).toBeVisible();
  await expect.element(page.getByText(shelter.a)).toBeVisible();
  await expect
    .element(page.getByRole('link', { name: '道順' }))
    .toHaveAttribute('href', 'https://www.google.com/maps/dir/?api=1&destination=35.6812,139.7671');
  const tiles = [...map.element().querySelectorAll<HTMLImageElement>('img.leaflet-tile')];
  expect(tiles.length).toBeGreaterThan(0);
  expect(tiles.filter((tile) => !tile.src.startsWith('data:'))).toEqual([]);
});

// The feed is a third party; its place names reach Leaflet, which turns a string popup into innerHTML.
test('a quake place name from the feed is shown as text, not run as HTML', async () => {
  localStorage.setItem('fbtee:locale', 'ja-JP');
  const hostileName = '<img src="x" onerror="globalThis.__quakeXss = true">';

  render(
    <ShelterMap
      center={shelter}
      onMove={() => {}}
      quakes={[
        {
          depth: 10,
          hypocenter: hostileName,
          lat: shelter.lat,
          lng: shelter.lng,
          magnitude: 5,
          maxScale: 45,
          prefectures: [],
          time: '2026-12-05T12:00:00+09:00',
          tsunami: 'None',
        },
      ]}
      shelters={[]}
    />,
  );

  const map = page.getByRole('region');
  await waitForMapReady(map);
  await map.click();
  await expect
    .poll(() => document.querySelector('.leaflet-popup-content')?.textContent ?? '')
    .toContain(hostileName);
  expect(document.querySelector('.leaflet-popup img')).toBeNull();
  expect((globalThis as { __quakeXss?: boolean }).__quakeXss).toBeUndefined();
});
