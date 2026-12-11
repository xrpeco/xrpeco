import { type Handler, Hono } from 'hono';
import { beforeEach, expect, test, vi } from 'vite-plus/test';
import { POST } from '../../../routes/api/campaign-photo.ts';
import { GET } from '../../../routes/api/photos/[hash].ts';
import { partialFake } from '../../test/fakes.ts';
import { PHOTO_MAX_BYTES, photoHash } from '../photo.ts';

type Stored = { bytes: Uint8Array; contentType: string };

const { objects } = vi.hoisted(() => ({ objects: new Map<string, Stored>() }));

// R2, as the routes use it: put with a content type, get with the metadata written back to the response headers.
vi.mock('void/storage', () => ({
  storage: {
    get: async (key: string) => {
      const object = objects.get(key);

      return object
        ? {
            body: object.bytes,
            httpEtag: `"${key}"`,
            writeHttpMetadata: (headers: Headers) =>
              headers.set('content-type', object.contentType),
          }
        : null;
    },
    put: async (
      key: string,
      bytes: Uint8Array,
      options: { httpMetadata: { contentType: string } },
    ) => {
      objects.set(key, { bytes, contentType: options.httpMetadata.contentType });
    },
  },
}));

vi.mock('void/auth', () => ({ requireAuth: () => ({ id: 'organizer', role: 'user' }) }));

// SAFETY: the handlers read the body, the params and the Hono response helpers; they never redirect.
const app = new Hono()
  .post('/api/campaign-photo', partialFake<typeof POST, Handler>(POST))
  .get('/api/photos/:hash', partialFake<typeof GET, Handler>(GET));

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);

const upload = (bytes: Uint8Array) =>
  app.request('/api/campaign-photo', {
    body: JSON.stringify({ photo: Buffer.from(bytes).toString('base64') }),
    headers: { 'content-type': 'application/json' },
    method: 'POST',
  });

beforeEach(() => {
  objects.clear();
});

test('an uploaded photo is served back under its hash as a download that never changes', async () => {
  const res = await upload(JPEG);

  expect(await res.json()).toEqual({ hash: photoHash(JPEG) });

  const served = await app.request(`/api/photos/${photoHash(JPEG).toLowerCase()}`);

  expect(served.headers.get('content-type')).toBe('image/jpeg');
  expect(served.headers.get('content-disposition')).toBe('attachment');
  expect(served.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
  expect(new Uint8Array(await served.arrayBuffer())).toEqual(JPEG);
});

test('bytes that are not a JPEG or WebP are refused and not stored', async () => {
  const res = await upload(new TextEncoder().encode('<svg onload=alert(1)>'));

  expect(res.status).toBe(400);
  expect(objects.size).toBe(0);
});

test('a photo over the size limit is refused and not stored', async () => {
  const big = new Uint8Array(PHOTO_MAX_BYTES + 3);
  big.set(JPEG);

  const res = await upload(big);

  expect(res.status).toBe(400);
  expect(objects.size).toBe(0);
});

test('a hash nobody uploaded is not found', async () => {
  const res = await app.request(`/api/photos/${'A'.repeat(64)}`);

  expect(res.status).toBe(404);
});
