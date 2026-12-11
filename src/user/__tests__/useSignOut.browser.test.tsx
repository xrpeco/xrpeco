import { afterEach, expect, test, vi } from 'vite-plus/test';
import { OFFLINE_CACHE, STAGED_OFFLINE_CACHE } from '../../lib/offlinePaths.ts';
import { clearSignedInCaches } from '../useSignOut.ts';

const signedIn = () => new Response('<header>Account menu: Taro</header>');

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all((await caches.keys()).map((name) => caches.delete(name)));
});

const seedSignedIn = async () => {
  const tools = await caches.open(OFFLINE_CACHE);
  await tools.put('/pay', signedIn());
  // A new version waiting to take over saved its own copies, which go live on activation.
  await (await caches.open(STAGED_OFFLINE_CACHE)).put('/pay', signedIn());
  await (await caches.open('pages')).put('/', signedIn());
  // Contact addresses ride in the read cache's URLs.
  await (await caches.open('reads')).put('/api/posts?author=rX', signedIn());

  return tools;
};

const expectNoSignedInCache = async () => {
  expect(await caches.has(STAGED_OFFLINE_CACHE)).toBe(false);
  expect(await caches.has('pages')).toBe(false);
  expect(await caches.has('reads')).toBe(false);
};

// The tool pages are saved with the header of whoever was signed in; on a shared phone the next person opens them
// offline. Online, each is saved again signed out.
test('sign-out online saves the tool pages again signed out and drops every signed-in cache', async () => {
  vi.spyOn(Cache.prototype, 'add').mockImplementation(async function (this: Cache, path) {
    await this.put(path, new Response('<header>Sign in</header>'));
  });
  const tools = await seedSignedIn();

  await clearSignedInCaches();

  expect(await (await tools.match('/pay'))?.text()).toBe('<header>Sign in</header>');
  await expectNoSignedInCache();
});

test('sign-out offline deletes the signed-in tool pages it cannot save again', async () => {
  vi.spyOn(Cache.prototype, 'add').mockRejectedValue(new TypeError('Failed to fetch'));
  const tools = await seedSignedIn();

  await clearSignedInCaches();

  expect(await tools.match('/pay')).toBeUndefined();
  await expectNoSignedInCache();
});
