import { defineHead } from 'void';

// Without this the tab reads "xrpeco | xrpeco" (site title plus the "%s | xrpeco" template).
export const head = defineHead(() => ({ title: 'Not found' }));
