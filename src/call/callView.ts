import type { PeerMode, PresenceStatus } from './protocol.ts';

type OwnTile = { mode: PeerMode; status: PresenceStatus };

// The own tile shows what is actually sent: with the camera off it is audio only, whatever the mode chosen.
export const ownTileState = (camEnabled: boolean, callMode: PeerMode): OwnTile => {
  if (!camEnabled) {
    return { mode: 'audio', status: 'audio-only' };
  }
  return { mode: callMode, status: callMode === 'video' ? 'online' : 'audio-only' };
};
