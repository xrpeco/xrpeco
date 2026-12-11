import { afterEach, expect, test, vi } from 'vite-plus/test';
import { browserRender } from '../../test/browserRender.tsx';
import useNewsFeed from '../useNewsFeed.ts';

const { connect, online } = vi.hoisted(() => ({
  connect: vi.fn(),
  online: { value: true },
}));

vi.mock('void/live/client', () => ({ connectLiveStream: connect }));

vi.mock('../../lib/useOnline.ts', () => ({ default: () => online.value }));

// The list request never answers: only the live stream is under test.
vi.stubGlobal('fetch', () => new Promise<Response>(() => {}));

const render = browserRender();

const Feed = () => {
  useNewsFeed('');

  return null;
};

const streamThatAccepts = () => ({
  close: () => {},
  subscribe: () => Promise.resolve(),
});

afterEach(() => {
  connect.mockReset();
});

test('the live stream is not opened while the page is offline, so no failed request is logged', async () => {
  online.value = false;
  connect.mockReturnValue(streamThatAccepts());

  render(<Feed />);

  expect(connect).not.toHaveBeenCalled();
});

test('the live stream opens when the page is online', async () => {
  online.value = true;
  connect.mockReturnValue(streamThatAccepts());

  render(<Feed />);

  await vi.waitFor(() => expect(connect).toHaveBeenCalledWith('/api/news-live', expect.anything()));
});
