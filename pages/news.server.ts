import { defineHandler, defineHead, type InferProps } from 'void';
import { env } from 'void/env';

export type Props = InferProps<typeof loader>;

export const loader = defineHandler(() => ({ vapidPublicKey: env.VAPID_PUBLIC_KEY ?? null }));

export const head = defineHead(() => ({ title: 'Alerts' }));
