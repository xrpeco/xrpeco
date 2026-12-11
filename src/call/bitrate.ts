// With no ceiling a Chromium browser sends up to 1.7 Mbit/s of video at 640x480 (libwebrtc's default for that size).
// A fixed ceiling cuts the data a caller uses, and the bytes a TURN relay bills, to under a fifth, and lets a call fit
// a congested mobile network. Congestion control still goes lower on its own; this only stops it from going higher.
// One value for every room size: a room of three or four is a mesh, where each phone uploads one stream per person.
const VIDEO_MAX_BPS = 250_000;

/** Sets the ceiling on every video sender of the connection. A browser that refuses the parameter keeps its default. */
export const capVideoBitrate = (pc: RTCPeerConnection) =>
  Promise.all(
    pc
      .getSenders()
      .filter((sender) => sender.track?.kind === 'video')
      .map(async (sender) => {
        const parameters = sender.getParameters();
        const [encoding] = parameters.encodings;

        // No encoding yet means the sender is not negotiated: the next `connected` sets it.
        if (!encoding || encoding.maxBitrate === VIDEO_MAX_BPS) {
          return;
        }

        encoding.maxBitrate = VIDEO_MAX_BPS;
        await sender.setParameters(parameters).catch(() => undefined);
      }),
  );
