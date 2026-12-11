import * as v from 'valibot';
import { defineRoom } from 'void/ws';
import { ClientMessage, PeerInfo, ServerMessage } from '../../src/call/protocol.ts';

const MAX_PEERS_PER_ROOM = 4;
const MAX_ROOM_CHAT_HISTORY = 30;
const CHAT_STORAGE_KEY = 'chat';

type PeerState = v.InferOutput<typeof PeerInfo>;

const storedChatEntry = v.object({
  at: v.number(),
  from: v.string(),
  name: v.string(),
  text: v.string(),
  type: v.literal('call.chat'),
});

const storedChatList = v.array(storedChatEntry);
type StoredChatEntry = v.InferOutput<typeof storedChatEntry>;

// The room's Durable Object storage: Void always provides it, so a room never has to ask whether it exists.
type RoomStorage = {
  delete: (key: string) => Promise<boolean> | boolean;
  get: <T = Array<StoredChatEntry>>(key: string) => Promise<T | undefined> | T | undefined;
  put: <T>(key: string, value: T) => Promise<void> | void;
};

const readChatHistory = async (
  storage: RoomStorage | undefined,
): Promise<Array<StoredChatEntry>> => {
  if (!storage?.get) {
    return [];
  }

  const parsed = v.safeParse(storedChatList, await storage.get(CHAT_STORAGE_KEY));

  return parsed.success ? parsed.output : [];
};

const clearChatIfEmpty = async ({
  connections,
  leavingId,
  storage,
}: {
  connections: Iterable<{ id: string }>;
  leavingId: string;
  storage: RoomStorage;
}) => {
  const isEmpty = [...connections].every((conn) => conn.id === leavingId);

  if (isEmpty) {
    await storage.delete(CHAT_STORAGE_KEY);
  }
};
const readPeers = (connections: Iterable<{ id: string; state?: unknown }>): Array<PeerState> => {
  const peers: Array<PeerState> = [];

  for (const conn of connections) {
    const parsed = v.safeParse(PeerInfo, conn.state);

    if (parsed.success) {
      peers.push(parsed.output);
    }
  }

  return peers;
};

const isJoined = (conn: { state?: unknown } | undefined) =>
  conn !== undefined && v.is(PeerInfo, conn.state);

// Sockets that are open but never sent `call.join`: nobody sees them in the list, so they get nothing to read.
const unjoinedIds = (connections: Iterable<{ id: string; state?: unknown }>) =>
  [...connections].flatMap((conn) => (isJoined(conn) ? [] : [conn.id]));

/**
 * Durable Object signaling + presence room for P2P WebRTC video & voice calls.
 * Media streams travel directly peer-to-peer (or via CF Realtime TURN free tier) and never touch Workers bandwidth.
 */
export default defineRoom({
  messages: {
    client: ClientMessage,
    server: ServerMessage,
  },
  async onClose(ctx) {
    // `call.leave` broadcasts before closing and clears the state; a socket that already left stays silent here.
    if (isJoined(ctx.connection)) {
      await ctx.room.broadcast({ peerId: ctx.connection.id, type: 'peer.left' }, [
        ctx.connection.id,
      ]);
    }

    await clearChatIfEmpty({
      connections: ctx.room.getConnections(),
      leavingId: ctx.connection.id,
      storage: ctx.storage,
    });
  },
  async onConnect(ctx) {
    // Every open socket counts toward the cap, joined or not, so unjoined sockets cannot crowd the room unseen.
    const others = [...ctx.room.getConnections()].filter((conn) => conn.id !== ctx.connection.id);

    if (others.length >= MAX_PEERS_PER_ROOM) {
      await ctx.connection.send({ maxPeers: MAX_PEERS_PER_ROOM, type: 'room.full' });
      ctx.connection.close(4008, 'Room is full');

      return;
    }

    const existing = readPeers(others);

    await ctx.connection.send({
      peers: existing,
      selfId: ctx.connection.id,
      type: 'room.peers',
    });
  },
  async onMessage(ctx, event) {
    if (event.type === 'call.join') {
      const peer: PeerState = {
        joinedAt: Date.now(),
        mode: event.mode,
        name: event.name,
        peerId: ctx.connection.id,
        status: event.mode === 'audio' ? 'audio-only' : 'online',
      };

      ctx.connection.setState(peer);

      const peers = readPeers(ctx.room.getConnections()).filter(
        (p) => p.peerId !== ctx.connection.id,
      );

      await ctx.connection.send({ peers, selfId: ctx.connection.id, type: 'room.peers' });
      await ctx.room.broadcast({ peer, type: 'peer.joined' }, [ctx.connection.id]);

      // Replay recent room chat from DO SQLite storage so a reconnecting peer does not miss messages across hibernation.
      for (const message of await readChatHistory(ctx.storage)) {
        await ctx.connection.send(message);
      }

      return;
    }

    if (event.type === 'call.presence') {
      const current = v.safeParse(PeerInfo, ctx.connection.state);

      // Only a joined peer has a presence to change or announce.
      if (!current.success) {
        return;
      }

      const updated: PeerState = {
        ...current.output,
        mode: event.mode,
        status: event.status,
      };

      ctx.connection.setState(updated);

      await ctx.room.broadcast(
        {
          mode: event.mode,
          peerId: ctx.connection.id,
          status: event.status,
          type: 'peer.presence',
        },
        [ctx.connection.id],
      );

      return;
    }

    // Signaling runs only between listed peers: a socket that never joined could otherwise make a peer's browser
    // answer it and send its camera and microphone to someone nobody sees in the call.
    if (event.type === 'rtc.offer' || event.type === 'rtc.answer' || event.type === 'rtc.ice') {
      const target = ctx.room.getConnection(event.to);

      if (!isJoined(ctx.connection) || !isJoined(target)) {
        return;
      }

      await target?.send(
        event.type === 'rtc.ice'
          ? { candidate: event.candidate, from: ctx.connection.id, type: 'rtc.ice' }
          : { from: ctx.connection.id, sdp: event.sdp, type: event.type },
      );

      return;
    }

    if (event.type === 'call.chat') {
      const current = v.safeParse(PeerInfo, ctx.connection.state);

      // Only a joined peer has a name to show; the client sends `call.join` before any chat.
      if (!current.success) {
        return;
      }

      const { name } = current.output;
      const entry: StoredChatEntry = {
        at: Date.now(),
        from: ctx.connection.id,
        name,
        text: event.text,
        type: 'call.chat',
      };

      if (ctx.storage?.put) {
        const history = await readChatHistory(ctx.storage);
        await ctx.storage.put(CHAT_STORAGE_KEY, [
          ...history.slice(-(MAX_ROOM_CHAT_HISTORY - 1)),
          entry,
        ]);
      }

      await ctx.room.broadcast(entry, unjoinedIds(ctx.room.getConnections()));

      return;
    }

    if (event.type === 'call.leave') {
      await ctx.room.broadcast({ peerId: ctx.connection.id, type: 'peer.left' }, [
        ctx.connection.id,
      ]);
      await clearChatIfEmpty({
        connections: ctx.room.getConnections(),
        leavingId: ctx.connection.id,
        storage: ctx.storage,
      });
      // Leave the list before closing so `onClose` does not announce the same departure twice.
      ctx.connection.setState(null);
      ctx.connection.close(1000, 'Left room');
    }
  },
});
