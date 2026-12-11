import { defineHandler, defineHead, type InferProps } from 'void';
import { env } from 'void/env';
import { newRoomCode } from '../src/call/roomCode.ts';

export type Props = InferProps<typeof loader>;

export const loader = defineHandler(() => ({
  // Picked per request so the server HTML and the hydrated invite QR show the same room.
  roomCode: newRoomCode(),
  turnConfigured: Boolean(env.CF_REALTIME_TURN_KEY_ID && env.CF_REALTIME_TURN_API_TOKEN),
  vapidPublicKey: env.VAPID_PUBLIC_KEY ?? null,
}));

export const head = defineHead(() => ({
  meta: [
    {
      content:
        'Video and voice calls for family and supporters, straight between browsers (P2P). Direct P2P and emergency voice calls are free.',
      name: 'description',
    },
  ],
  title: 'Video and voice calls',
}));
