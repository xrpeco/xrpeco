import { expect, test } from 'vite-plus/test';
import callRoom from '../../../routes/call/[room].ws.ts';
import { partialFake } from '../../test/fakes.ts';

type Message = { from?: string; text?: string; type: string };
type Conn = {
  close: () => void;
  id: string;
  inbox: Array<Message>;
  send: (message: Message) => Promise<void>;
  setState: (state: unknown) => void;
  state?: unknown;
};

const room = () => {
  const conns = new Map<string, Conn>();
  const kv = new Map<string, unknown>();
  const storage = {
    delete: async (key: string) => kv.delete(key),
    get: async (key: string) => kv.get(key),
    put: async (key: string, value: unknown) => {
      kv.set(key, value);
    },
  };
  const api = {
    broadcast: async (message: Message, except: Array<string> = []) => {
      for (const conn of conns.values()) {
        if (!except.includes(conn.id)) {
          await conn.send(message);
        }
      }
    },
    getConnection: (id: string) => conns.get(id),
    getConnections: () => conns.values(),
  };
  type Context = Parameters<NonNullable<typeof callRoom.onMessage>>[0];
  type Event = Parameters<NonNullable<typeof callRoom.onMessage>>[1];
  // SAFETY: the room handler reads the connection's id, state, send, setState and close, the room's
  // broadcast/getConnection/getConnections, and the DO storage get/put/delete; nothing else.
  const ctx = (conn: Conn) =>
    partialFake<{ connection: Conn; room: typeof api; storage: typeof storage }, Context>({
      connection: conn,
      room: api,
      storage,
    });

  const connect = async (id: string) => {
    const conn: Conn = {
      close: () => conns.delete(id),
      id,
      inbox: [],
      send: async (message) => {
        conn.inbox.push(message);
      },
      setState: (state) => {
        conn.state = state;
      },
    };
    conns.set(id, conn);
    await callRoom.onConnect?.(ctx(conn));

    return conn;
  };
  const disconnect = async (conn: Conn) => {
    await callRoom.onClose?.(ctx(conn) as Parameters<NonNullable<typeof callRoom.onClose>>[0], {
      code: 1000,
      reason: '',
      wasClean: true,
    });
    conns.delete(conn.id);
  };
  // SAFETY: each test passes a message of the client schema's shape.
  const say = async (conn: Conn, event: Record<string, string>) =>
    callRoom.onMessage?.(ctx(conn), partialFake<Record<string, string>, Event>(event));

  return { connect, disconnect, kv, say };
};

// A room name is the only key to a call, but whoever joins is listed for everyone. A socket that never joins must
// not be able to exchange media or read the chat unseen.
test('a socket that never joined cannot send offers or hear the chat', async () => {
  const { connect, say } = room();
  const alice = await connect('A');
  await say(alice, { mode: 'video', name: 'Alice', type: 'call.join' });
  const eve = await connect('E');

  await say(eve, { sdp: 'v=0 eve', to: 'A', type: 'rtc.offer' });
  await say(eve, { candidate: 'c', to: 'A', type: 'rtc.ice' });
  await say(alice, { text: 'hello', type: 'call.chat' });

  expect(alice.inbox.filter((m) => m.type.startsWith('rtc.'))).toEqual([]);
  expect(eve.inbox.filter((m) => m.type === 'call.chat')).toEqual([]);
});

test('joined peers still exchange offers and chat', async () => {
  const { connect, say } = room();
  const alice = await connect('A');
  await say(alice, { mode: 'video', name: 'Alice', type: 'call.join' });
  const bob = await connect('B');
  await say(bob, { mode: 'video', name: 'Bob', type: 'call.join' });

  await say(bob, { sdp: 'v=0 bob', to: 'A', type: 'rtc.offer' });
  await say(alice, { text: 'hello', type: 'call.chat' });

  expect(alice.inbox.filter((m) => m.type === 'rtc.offer').map((m) => m.from)).toEqual(['B']);
  expect(bob.inbox.filter((m) => m.type === 'call.chat').map((m) => m.text)).toEqual(['hello']);
});

test('replays recent room chat from DO storage on join/reconnect and wipes it once the room empties', async () => {
  const { connect, disconnect, kv, say } = room();
  const alice = await connect('A');
  await say(alice, { mode: 'video', name: 'Alice', type: 'call.join' });
  await say(alice, { text: 'shelter is open', type: 'call.chat' });

  // Unjoined socket still receives no replayed chat.
  const lurker = await connect('L');
  expect(lurker.inbox.filter((m) => m.type === 'call.chat')).toEqual([]);

  // Joining peer receives the persisted DO chat history.
  const bob = await connect('B');
  await say(bob, { mode: 'audio', name: 'Bob', type: 'call.join' });
  expect(bob.inbox.filter((m) => m.type === 'call.chat').map((m) => m.text)).toEqual([
    'shelter is open',
  ]);

  // Once everyone disconnects, DO storage wipes the chat history.
  await disconnect(lurker);
  await disconnect(bob);
  expect(kv.has('chat')).toBe(true);
  await disconnect(alice);
  expect(kv.has('chat')).toBe(false);
});
