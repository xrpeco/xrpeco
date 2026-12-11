import { expect, test } from 'vite-plus/test';
import callRoom from '../../../routes/call/[room].ws.ts';
import { partialFake } from '../../test/fakes.ts';
import { ownTileState } from '../callView.ts';
import { newRoomCode } from '../roomCode.ts';

const ROOM_CODE = /^eco-[\da-f]{16}$/;

type Sent = { reason?: string; type: string };

const connect = async (othersOpen: number) => {
  const sent: Array<Sent> = [];
  const closed: Array<number> = [];
  const others = Array.from({ length: othersOpen }, (_, index) => ({ id: `peer-${index}` }));

  const connection = {
    close: (code: number) => closed.push(code),
    id: 'new',
    send: async (message: Sent) => {
      sent.push(message);
    },
  };

  // SAFETY: onConnect reads only `room.getConnections()` and the connection's id, send and close.
  const context = partialFake<
    { connection: typeof connection; room: { getConnections: () => Array<{ id: string }> } },
    Parameters<NonNullable<typeof callRoom.onConnect>>[0]
  >({
    connection,
    room: { getConnections: () => [...others, connection] },
  });

  await callRoom.onConnect?.(context);

  return { closed, sent };
};

test('own tile is audio only while the camera is off, and follows mode while on', () => {
  expect(ownTileState(false, 'video')).toEqual({ mode: 'audio', status: 'audio-only' });
  expect(ownTileState(false, 'audio')).toEqual({ mode: 'audio', status: 'audio-only' });
  expect(ownTileState(true, 'video')).toEqual({ mode: 'video', status: 'online' });
  expect(ownTileState(true, 'audio')).toEqual({ mode: 'audio', status: 'audio-only' });
});

// The room name is the only secret of a call: a 32-bit code (eco- plus 8 hex) can be tried in full, 64 bits cannot.
test('a room code is eco- plus 16 hex digits and never repeats', () => {
  const codes = new Set(Array.from({ length: 1000 }, newRoomCode));

  expect(codes.size).toBe(1000);
  expect([...codes].every((code) => ROOM_CODE.test(code))).toBe(true);
});

test('a call room lets a fourth socket in and turns a fifth away', async () => {
  const fourth = await connect(3);

  expect(fourth.closed).toEqual([]);
  expect(fourth.sent).toEqual([{ peers: [], selfId: 'new', type: 'room.peers' }]);

  const fifth = await connect(4);

  expect(fifth.closed).toEqual([4008]);
  expect(fifth.sent).toEqual([{ maxPeers: 4, type: 'room.full' }]);
});
