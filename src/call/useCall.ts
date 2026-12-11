import { useShared } from '@void/react';
import { fbs } from 'fbtee';
import { useQueryState } from 'nuqs';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as v from 'valibot';
import { connect } from 'void/ws';
import { type PeerInfo, type PeerMode, ServerMessage } from '../call/protocol.ts';
import { newRoomCode } from '../call/roomCode.ts';
import type { SharedData } from '../lib/shared.ts';
import useOnline from '../lib/useOnline.ts';
import useTask from '../lib/useTask.ts';
import { useWallet } from '../xrpl/walletStore.ts';
import usePeerConnections from './usePeerConnections.ts';

type ChatEntry = {
  at: number;
  from: string;
  name: string;
  text: string;
};

type IceConfigPayload = {
  iceServers: Array<RTCIceServer>;
  mode: PeerMode;
  policy: string;
  relayConfigured: boolean;
  relayEnabled: boolean;
  relayLimited: boolean;
  ttlSeconds: number;
};

const iceSchema = v.object({
  iceServers: v.array(
    v.object({
      credential: v.optional(v.string()),
      urls: v.union([v.string(), v.array(v.string())]),
      username: v.optional(v.string()),
    }),
  ),
  mode: v.picklist(['audio', 'video']),
  policy: v.string(),
  relayConfigured: v.boolean(),
  relayEnabled: v.boolean(),
  relayLimited: v.boolean(),
  ttlSeconds: v.number(),
});

const iceCandidateSchema = v.object({
  candidate: v.optional(v.string()),
  sdpMLineIndex: v.optional(v.nullable(v.number())),
  sdpMid: v.optional(v.nullable(v.string())),
  usernameFragment: v.optional(v.nullable(v.string())),
});

const sanitizeRoom = (raw: string) =>
  raw
    .trim()
    .toLowerCase()
    .replaceAll(/[^a-z0-9_-]/g, '')
    .slice(0, 32);

type CallSocket = ReturnType<typeof connect<'/call/[room]'>>;
type CallEvent = v.InferOutput<typeof ServerMessage>;

// A refused or missing device resolves to null, so each fallback is one plain await.
const mediaOrNull = (constraints: MediaStreamConstraints) =>
  navigator.mediaDevices.getUserMedia(constraints).catch(() => null);

// Falls back to audio only when the camera is unavailable or denied, then to no media at all (chat and watching).
const acquireMedia = async (
  callMode: PeerMode,
): Promise<{ mode: PeerMode; note: string | null; stream: MediaStream | null }> => {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    return { mode: callMode, note: null, stream: null };
  }

  const full = await mediaOrNull({
    audio: { echoCancellation: true, noiseSuppression: true },
    video:
      callMode === 'video'
        ? { facingMode: 'user', height: { ideal: 480 }, width: { ideal: 640 } }
        : false,
  });

  if (full) {
    return { mode: callMode, note: null, stream: full };
  }

  const audio = await mediaOrNull({ audio: true, video: false });

  return audio
    ? {
        mode: 'audio',
        note: fbs(
          'The camera is unavailable, so you joined with audio only.',
          'Call status: camera fallback to audio',
        ),
        stream: audio,
      }
    : {
        mode: 'audio',
        note: fbs(
          'You joined without a microphone or camera (text chat and watching only).',
          'Call status: joined without media',
        ),
        stream: null,
      };
};

/** The call: signalling socket, one RTCPeerConnection per peer, local media, chat and the reconnect plan. */
export default function useCall({ roomCode }: { roomCode: string }) {
  const online = useOnline();
  const wallet = useWallet();
  const [roomParam, setRoomParam] = useQueryState('room');
  const [peerParam] = useQueryState('peer');
  const [modeParam] = useQueryState('mode');

  const [roomInput, setRoomInput] = useState(() => sanitizeRoom(roomParam ?? '') || roomCode);

  const [displayName, setDisplayName] = useState(
    () =>
      peerParam?.trim() ||
      (wallet
        ? fbs(
            ['Device ', fbs.param('id', wallet.address.slice(0, 6))],
            'Call: default display name, followed by the start of the wallet address',
          )
        : fbs('Family or supporter', 'Call: default display name without a wallet')),
  );

  const [callMode, setCallMode] = useState<PeerMode>(modeParam === 'audio' ? 'audio' : 'video');
  const [useRelay, setUseRelay] = useState(true);

  const [connected, setConnected] = useState(false);
  const [activeRoom, setActiveRoom] = useState<string | null>(null);
  const [iceInfo, setIceInfo] = useState<IceConfigPayload | null>(null);
  const [peers, setPeers] = useState<Array<PeerInfo>>([]);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [micEnabled, setMicEnabled] = useState(true);
  const [camEnabled, setCamEnabled] = useState(true);
  const [chatLog, setChatLog] = useState<Array<ChatEntry>>([]);
  const [chatDraft, setChatDraft] = useState('');
  const [statusNote, setStatusNote] = useState<string | null>(null);

  const { error, pending, run } = useTask();

  const socketRef = useRef<CallSocket | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const {
    remoteStreams,
    pcsRef,
    iceServersRef,
    offeredRef,
    connectFailed,
    setConnectFailed,
    closePeer,
    sendOffer,
    ensurePeerConnection,
  } = usePeerConnections({ localStreamRef, socketRef });

  const leaveCall = useCallback(() => {
    try {
      socketRef.current?.send({ type: 'call.leave' });
    } catch {
      // Socket may already be closed.
    }

    socketRef.current?.close();
    socketRef.current = null;

    for (const peerId of pcsRef.current.keys()) {
      closePeer(peerId);
    }

    for (const track of localStreamRef.current?.getTracks() ?? []) {
      track.stop();
    }

    localStreamRef.current = null;
    setLocalStream(null);
    setPeers([]);
    setConnected(false);
    setActiveRoom(null);
    setConnectFailed(false);
    setStatusNote(fbs('Call ended.', 'Call status: left the call'));
  }, [closePeer, pcsRef, setConnectFailed]);

  useEffect(() => () => leaveCall(), [leaveCall]);
  const onCallMessage = (socket: CallSocket, event: CallEvent) => {
    switch (event.type) {
      case 'room.full':
        setStatusNote(
          fbs(
            [
              'This call room is full (up to ',
              fbs.param('max', event.maxPeers),
              ' people, to keep P2P quality).',
            ],
            'Call status: room full',
          ),
        );
        leaveCall();
        return;
      case 'room.peers':
        setPeers(event.peers);

        // The server sends the list once on connect and again after `call.join`: offer to each peer only once.
        for (const peer of event.peers) {
          if (pcsRef.current.has(peer.peerId)) {
            continue;
          }

          offeredRef.current.add(peer.peerId);
          void sendOffer(peer.peerId, ensurePeerConnection(peer.peerId));
        }
        return;
      case 'peer.joined':
        setPeers((current) => [
          ...current.filter((p) => p.peerId !== event.peer.peerId),
          event.peer,
        ]);
        setStatusNote(
          fbs([fbs.param('name', event.peer.name), ' joined.'], 'Call status: a peer joined'),
        );
        return;
      case 'peer.left':
        closePeer(event.peerId);
        setPeers((current) => current.filter((p) => p.peerId !== event.peerId));
        return;
      case 'peer.presence':
        setPeers((current) =>
          current.map((p) =>
            p.peerId === event.peerId ? { ...p, mode: event.mode, status: event.status } : p,
          ),
        );
        return;
      case 'rtc.offer':
        void (async () => {
          const pc = ensurePeerConnection(event.from);
          await pc.setRemoteDescription({ sdp: event.sdp, type: 'offer' });
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);

          if (answer.sdp) {
            socket.send({ sdp: answer.sdp, to: event.from, type: 'rtc.answer' });
          }
        })();
        return;
      case 'rtc.answer':
        void (async () => {
          const pc = pcsRef.current.get(event.from);

          if (pc && pc.signalingState === 'have-local-offer') {
            await pc.setRemoteDescription({ sdp: event.sdp, type: 'answer' });
          }
        })();
        return;
      case 'rtc.ice':
        void (async () => {
          const pc = pcsRef.current.get(event.from);

          if (pc) {
            const parsed = v.safeParse(iceCandidateSchema, JSON.parse(event.candidate));

            if (parsed.success) {
              await pc.addIceCandidate(parsed.output).catch(() => void 0);
            }
          }
        })();
        return;
      case 'call.chat':
        setChatLog((current) => [...current.slice(-49), event]);
    }
  };

  const startCall = () =>
    run(async () => {
      const room = sanitizeRoom(roomInput) || newRoomCode();
      setRoomInput(room);
      void setRoomParam(room);
      setStatusNote(
        fbs('Getting ready (fetching ICE servers and media)…', 'Call status: preparing'),
      );

      const query = new URLSearchParams({ mode: callMode, relay: useRelay ? '1' : '0' });
      const iceResponse = await fetch(`/api/call/ice?${query.toString()}`);

      if (!iceResponse.ok) {
        throw new Error(
          fbs(
            'Could not get the call server (ICE/TURN) settings. Check your connection.',
            'Call error: ICE config request failed',
          ),
        );
      }

      const parsedIce = v.parse(iceSchema, await iceResponse.json());
      setIceInfo(parsedIce);
      iceServersRef.current = parsedIce.iceServers;

      const { mode, note, stream } = await acquireMedia(callMode);

      // Joining with no media at all keeps the chosen mode, so the next try asks for the camera again.
      if (stream && mode !== callMode) {
        setCallMode(mode);
      }

      localStreamRef.current = stream;
      setLocalStream(stream);
      setMicEnabled(Boolean(stream?.getAudioTracks().length));
      setCamEnabled(Boolean(stream?.getVideoTracks().length));

      const socket = connect('/call/[room]', { params: { room } });
      socketRef.current = socket;

      socket.on('open', () => {
        socket.send({
          mode,
          name: displayName.trim() || fbs('Participant', 'Call: name sent when the name is empty'),
          type: 'call.join',
        });
      });

      socket.on('message', (event) => onCallMessage(socket, event));

      setActiveRoom(room);
      setConnected(true);
      const ready = parsedIce.relayEnabled
        ? fbs(
            'Ready to connect through the call relay server and P2P.',
            'Call status: ready with TURN relay',
          )
        : parsedIce.relayLimited
          ? fbs(
              'Many people are calling, so the relay server is paused. Calls connect directly only, and some networks may not connect.',
              'Call status: relay paused because of heavy use, direct connection only',
            )
          : fbs(
              'Ready to connect over public STUN (free P2P). Share the invite link with the other person.',
              'Call status: ready with STUN only',
            );

      // The media fallback note says what the other person will not see or hear, so it stays in front of the
      // connection status instead of being replaced by it.
      setStatusNote(note ? `${note} ${ready}` : ready);
    });

  const toggleMic = () => {
    const tracks = localStreamRef.current?.getAudioTracks() ?? [];
    const next = !micEnabled;

    for (const track of tracks) {
      track.enabled = next;
    }

    setMicEnabled(next);
  };

  const toggleCamera = () => {
    const tracks = localStreamRef.current?.getVideoTracks() ?? [];
    const next = !camEnabled;

    for (const track of tracks) {
      track.enabled = next;
    }

    setCamEnabled(next);
    const nextMode: PeerMode = next && tracks.length > 0 ? 'video' : 'audio';
    setCallMode(nextMode);
    socketRef.current?.send({
      mode: nextMode,
      status: nextMode === 'audio' ? 'audio-only' : 'online',
      type: 'call.presence',
    });
  };

  const sendChat = (e: { preventDefault: () => void }) => {
    e.preventDefault();
    const text = chatDraft.trim();

    if (!text || !socketRef.current) {
      return;
    }

    socketRef.current.send({ text, type: 'call.chat' });
    setChatDraft('');
  };

  // The origin comes from the request, so the server renders the same invite QR the browser hydrates.
  const { origin } = useShared<SharedData>();

  const shareUrl = useMemo(() => {
    const room = activeRoom ?? (sanitizeRoom(roomInput) || 'family');

    return `${origin}/call?room=${encodeURIComponent(room)}`;
  }, [activeRoom, origin, roomInput]);

  return {
    online,
    roomInput,
    setRoomInput,
    displayName,
    setDisplayName,
    callMode,
    setCallMode,
    useRelay,
    setUseRelay,
    connected,
    activeRoom,
    iceInfo,
    peers,
    remoteStreams,
    localStream,
    micEnabled,
    camEnabled,
    chatLog,
    chatDraft,
    setChatDraft,
    statusNote,
    error,
    pending,
    connectFailed,
    leaveCall,
    startCall,
    toggleMic,
    toggleCamera,
    sendChat,
    shareUrl,
  };
}
