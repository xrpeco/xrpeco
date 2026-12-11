import { defineHandler, defineHead, type InferProps } from 'void';
import { env } from 'void/env';
import { siteHostsOf } from '../src/xrpl/did.ts';

export type Props = InferProps<typeof loader>;

export const loader = defineHandler(() => ({ siteHosts: siteHostsOf(env.AUTH_ORIGINS) }));

export const head = defineHead(() => ({ title: 'Vouchers (MPT)' }));
