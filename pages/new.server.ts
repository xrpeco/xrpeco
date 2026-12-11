import { defineHandler, defineHead } from 'void';
import { getUser } from 'void/auth';

export const loader = defineHandler((c) => {
  if (!getUser()) {
    return c.redirect('/login?next=/new');
  }

  return {};
});

export const head = defineHead(() => ({ title: 'New donation box' }));
