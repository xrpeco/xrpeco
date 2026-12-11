import { expect, test, vi } from 'vite-plus/test';
import { partialFake } from '../../test/fakes.ts';
import { capVideoBitrate } from '../bitrate.ts';

const sender = (kind: string, encodings: Array<RTCRtpEncodingParameters>) => {
  const parameters = { encodings };
  const setParameters = vi.fn<(parameters: RTCRtpSendParameters) => Promise<void>>(
    async () => undefined,
  );

  // SAFETY: capVideoBitrate reads only `track.kind`, `getParameters` and `setParameters`.
  const fake: RTCRtpSender = partialFake({
    getParameters: () => parameters,
    setParameters,
    track: { kind },
  });

  return { fake, parameters, setParameters };
};

// SAFETY: capVideoBitrate reads only `getSenders`.
const connection = (...senders: Array<RTCRtpSender>): RTCPeerConnection =>
  partialFake({ getSenders: () => senders });

test('the 250 kbit/s ceiling goes on the video sender and leaves the audio sender alone', async () => {
  const video = sender('video', [{}]);
  const audio = sender('audio', [{}]);

  await capVideoBitrate(connection(video.fake, audio.fake));

  expect(video.parameters.encodings[0]?.maxBitrate).toBe(250_000);
  expect(video.setParameters).toHaveBeenCalledTimes(1);
  expect(audio.setParameters).not.toHaveBeenCalled();
});

test('a sender that already has the ceiling, or has no encoding yet, is not touched', async () => {
  const capped = sender('video', [{ maxBitrate: 250_000 }]);
  const notNegotiated = sender('video', []);

  await capVideoBitrate(connection(capped.fake, notNegotiated.fake));

  expect(capped.setParameters).not.toHaveBeenCalled();
  expect(notNegotiated.setParameters).not.toHaveBeenCalled();
});

test('a browser that refuses the parameter does not break the call', async () => {
  const refusing = sender('video', [{}]);

  refusing.setParameters.mockRejectedValueOnce(new Error('InvalidModificationError'));

  await capVideoBitrate(connection(refusing.fake));
  expect(refusing.setParameters).toHaveBeenCalledTimes(1);
});
