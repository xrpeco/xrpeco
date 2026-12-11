import { fbs } from 'fbtee';
import type { CuratedEntry } from './curated.ts';

// Shared by /directory and the listed places /search finds in the same list.
export const categoryLabel = (category: CuratedEntry['category']) =>
  category === 'donation'
    ? fbs('Donations', 'Directory: curated category')
    : category === 'merchant'
      ? fbs('Shop', 'Directory: curated category')
      : fbs('Payment service', 'Directory: curated category');
