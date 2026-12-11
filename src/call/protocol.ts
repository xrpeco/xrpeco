import * as v from 'valibot';

export const PeerMode = v.picklist(['video', 'audio']);
export const PresenceStatus = v.picklist(['online', 'audio-only', 'away']);

export const PeerInfo = v.object({
  joinedAt: v.number(),
  mode: PeerMode,
  name: v.string(),
  peerId: v.string(),
  status: PresenceStatus,
});

export const ClientMessage = v.variant('type', [
  v.object({
    mode: PeerMode,
    name: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(40)),
    type: v.literal('call.join'),
  }),
  v.object({
    mode: PeerMode,
    status: PresenceStatus,
    type: v.literal('call.presence'),
  }),
  v.object({
    sdp: v.pipe(v.string(), v.minLength(1), v.maxLength(24_000)),
    to: v.pipe(v.string(), v.minLength(1), v.maxLength(80)),
    type: v.literal('rtc.offer'),
  }),
  v.object({
    sdp: v.pipe(v.string(), v.minLength(1), v.maxLength(24_000)),
    to: v.pipe(v.string(), v.minLength(1), v.maxLength(80)),
    type: v.literal('rtc.answer'),
  }),
  v.object({
    candidate: v.pipe(v.string(), v.minLength(1), v.maxLength(4000)),
    to: v.pipe(v.string(), v.minLength(1), v.maxLength(80)),
    type: v.literal('rtc.ice'),
  }),
  v.object({
    text: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(400)),
    type: v.literal('call.chat'),
  }),
  v.object({
    type: v.literal('call.leave'),
  }),
]);

export const ServerMessage = v.variant('type', [
  v.object({
    peers: v.array(PeerInfo),
    selfId: v.string(),
    type: v.literal('room.peers'),
  }),
  v.object({
    peer: PeerInfo,
    type: v.literal('peer.joined'),
  }),
  v.object({
    peerId: v.string(),
    type: v.literal('peer.left'),
  }),
  v.object({
    mode: PeerMode,
    peerId: v.string(),
    status: PresenceStatus,
    type: v.literal('peer.presence'),
  }),
  v.object({
    from: v.string(),
    sdp: v.string(),
    type: v.literal('rtc.offer'),
  }),
  v.object({
    from: v.string(),
    sdp: v.string(),
    type: v.literal('rtc.answer'),
  }),
  v.object({
    candidate: v.string(),
    from: v.string(),
    type: v.literal('rtc.ice'),
  }),
  v.object({
    at: v.number(),
    from: v.string(),
    name: v.string(),
    text: v.string(),
    type: v.literal('call.chat'),
  }),
  v.object({
    maxPeers: v.number(),
    type: v.literal('room.full'),
  }),
]);

export type PeerMode = v.InferOutput<typeof PeerMode>;
export type PresenceStatus = v.InferOutput<typeof PresenceStatus>;
export type PeerInfo = v.InferOutput<typeof PeerInfo>;
