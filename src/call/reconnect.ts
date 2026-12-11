/** How many times the side that made the offer tries a new ICE round before it tells the person the call did not connect. */
export const RESTART_MAX = 3;

const DISCONNECT_GRACE_MS = 4000;
const ANSWERER_PATIENCE_MS = 60_000;

type ReconnectPlan = { action: 'none' } | { action: 'give-up' | 'restart'; afterMs: number };

/**
 * What to do when a peer connection changes state. Only the side that sent the offer restarts ICE (two sides offering
 * at once collide); the other side waits for the new offer and gives up only after the offerer would have run out.
 * `disconnected` often heals on its own, so it gets a short grace before a restart.
 */
export const reconnectPlan = ({
  offerer,
  state,
  tries,
}: {
  offerer: boolean;
  state: RTCPeerConnectionState;
  tries: number;
}): ReconnectPlan => {
  if (state !== 'failed' && state !== 'disconnected') {
    return { action: 'none' };
  }

  if (!offerer) {
    return state === 'failed'
      ? { action: 'give-up', afterMs: ANSWERER_PATIENCE_MS }
      : { action: 'none' };
  }

  if (tries >= RESTART_MAX) {
    return { action: 'give-up', afterMs: 0 };
  }

  return { action: 'restart', afterMs: state === 'failed' ? 0 : DISCONNECT_GRACE_MS };
};
