import { defineHandler, defineHead } from 'void';
import { getUser } from 'void/auth';
import { safeNext } from '../src/user/next.ts';

export const loader = defineHandler((c) => {
  if (getUser()) {
    return c.redirect(safeNext(c.req.query('next')));
  }

  return {};
});

export const head = defineHead(() => ({ title: 'Sign Up' }));
