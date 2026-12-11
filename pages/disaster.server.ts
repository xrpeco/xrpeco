import { defineHandler, defineHead } from 'void';

export const loader = defineHandler(() => ({}));

export const head = defineHead(() => ({ title: 'Disaster information' }));
