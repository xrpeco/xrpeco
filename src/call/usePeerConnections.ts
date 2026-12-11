import { type RefObject, useCallback, useRef, useState } from 'react';
import type { connect } from 'void/ws';
import { capVideoBitrate } from '../call/bitrate.ts';
import { reconnectPlan } from '../call/reconnect.ts';

/** One RTCPeerConnection per peer: tracks, ICE candidates, and the reconnect plan (restart the offer or give up). */
export default function usePeerConnections({
  localStreamRef,
  socketRef,
}: {
  localStreamRef: RefObject<MediaStream | null>;
  socketRef: RefObject<ReturnType<typeof connect<'/call/[room]'>> | null>;
}) {
  const [remoteStreams, setRemoteStreams] = useState<Record<string, MediaStream>>({});
  const pcsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const iceServersRef = useRef<Array<RTCIceServer>>([]);
  // Per peer: whether we sent the offer (only that side restarts ICE), how many restarts so far, and the pending timer.
  const offeredRef = useRef<Set<string>>(new Set());
  const restartsRef = useRef<Map<string, number>>(new Map());
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const [connectFailed, setConnectFailed] = useState(false);

  const closePeer = useCallback(
    (peerId: string) => {
      const pc = pcsRef.current.get(peerId);
      clearTimeout(timersRef.current.get(peerId));
      timersRef.current.delete(peerId);
      offeredRef.current.delete(peerId);
      restartsRef.current.delete(peerId);

      if (pc) {
        pc.onicecandidate = null;
        pc.ontrack = null;
        pc.close();
        pcsRef.current.delete(peerId);
      }

      setRemoteStreams((current) => {
        if (!(peerId in current)) {
          return current;
        }

        const next = { ...current };
        delete next[peerId];

        return next;
      });
    },
    [setRemoteStreams],
  );

  const sendOffer = useCallback(
    async (peerId: string, pc: RTCPeerConnection, iceRestart = false) => {
      const offer = await pc.createOffer(iceRestart ? { iceRestart: true } : undefined);
      await pc.setLocalDescription(offer);

      if (offer.sdp) {
        socketRef.current?.send({ sdp: offer.sdp, to: peerId, type: 'rtc.offer' });
      }
    },
    [socketRef],
  );

  const ensurePeerConnection = useCallback(
    (peerId: string) => {
      const existing = pcsRef.current.get(peerId);

      if (existing) {
        return existing;
      }

      const pc = new RTCPeerConnection({ iceServers: iceServersRef.current });

      for (const track of localStreamRef.current?.getTracks() ?? []) {
        if (localStreamRef.current) {
          pc.addTrack(track, localStreamRef.current);
        }
      }

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          socketRef.current?.send({
            candidate: JSON.stringify(event.candidate.toJSON()),
            to: peerId,
            type: 'rtc.ice',
          });
        }
      };

      pc.ontrack = (event) => {
        const [stream] = event.streams;

        if (stream) {
          setRemoteStreams((current) => ({ ...current, [peerId]: stream }));
        }
      };

      pc.onconnectionstatechange = () => {
        clearTimeout(timersRef.current.get(peerId));

        if (pc.connectionState === 'connected') {
          restartsRef.current.delete(peerId);
          setConnectFailed(false);

          void capVideoBitrate(pc);

          return;
        }

        if (pc.connectionState === 'closed') {
          closePeer(peerId);

          return;
        }

        const plan = reconnectPlan({
          offerer: offeredRef.current.has(peerId),
          state: pc.connectionState,
          tries: restartsRef.current.get(peerId) ?? 0,
        });

        if (plan.action === 'none') {
          return;
        }

        timersRef.current.set(
          peerId,
          setTimeout(() => {
            if (pcsRef.current.get(peerId) !== pc || pc.connectionState === 'connected') {
              return;
            }

            if (plan.action === 'restart') {
              restartsRef.current.set(peerId, (restartsRef.current.get(peerId) ?? 0) + 1);
              void sendOffer(peerId, pc, true);

              return;
            }

            closePeer(peerId);
            setConnectFailed(true);
          }, plan.afterMs),
        );
      };

      pcsRef.current.set(peerId, pc);

      return pc;
    },
    [closePeer, localStreamRef, sendOffer, setConnectFailed, socketRef],
  );

  return {
    remoteStreams,
    pcsRef,
    iceServersRef,
    offeredRef,
    connectFailed,
    setConnectFailed,
    closePeer,
    sendOffer,
    ensurePeerConnection,
  };
}
