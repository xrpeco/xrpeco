export type Seal = {
  border: 'single' | 'double' | 'thick';
  glyph: string;
  /** 白文: the glyph cut out of a solid seal, instead of 朱文 (the glyph inked inside a frame). */
  inverse: boolean;
  pattern: 'none' | 'ring' | 'dots' | 'eco';
  rotate: number;
  outline: 'round' | 'square' | 'rounded';
};

const OUTLINES = ['round', 'square', 'rounded'] as const;
const BORDERS = ['single', 'double', 'thick'] as const;
const PATTERNS = ['none', 'ring', 'dots', 'eco'] as const;

// FNV-1a: a few lines, stable across runtimes; the seal only needs to look different, not resist anyone.
const fnv = (text: string) => {
  let hash = 0x81_1c_9d_c5;

  for (const char of text) {
    hash = Math.imul(hash ^ char.codePointAt(0)!, 0x01_00_01_93);
  }

  return hash >>> 0;
};

/** The box title's first kanji, or 回 (from 回向) when it has none. */
const sealGlyph = (title: string) => /\p{Script=Han}/u.exec(title)?.[0] ?? '回';

/** Every box has its own seal: the campaign id picks its look, so the same box stamps the same seal in every book. */
export const sealOf = (id: string, title: string): Seal => {
  const hash = fnv(id);

  return {
    border: BORDERS[(hash >>> 4) % BORDERS.length],
    glyph: sealGlyph(title),
    inverse: ((hash >>> 12) & 1) === 1,
    pattern: PATTERNS[(hash >>> 8) % PATTERNS.length],
    rotate: ((hash >>> 16) % 25) - 12,
    outline: OUTLINES[hash % OUTLINES.length],
  };
};

/** The date written on a page: 2026年11月22日 in Japanese, the locale's long date otherwise. */
export const bookDate = (ms: number, locale: string) => {
  const date = new Date(ms);

  return locale.startsWith('ja')
    ? `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`
    : date.toLocaleDateString(locale, { dateStyle: 'long' });
};
