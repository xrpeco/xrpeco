// A long answer shows its opening and keeps the rest behind "Read more"; the opening is cut at a sentence or paragraph
// end so it reads as a whole. The system prompt asks the model to state the answer in its first sentence.
const FOLD_CHARS = 240;

const MIN_LEAD = 40;
const END = /[。！？]|[.!?](?=\s)|\n\n/g;

type Folded = { lead: string; rest: string };

export const foldAnswer = (text: string): Folded => {
  if (text.length <= FOLD_CHARS) {
    return { lead: text, rest: '' };
  }

  let cut = FOLD_CHARS;

  for (const found of text.slice(0, FOLD_CHARS).matchAll(END)) {
    const end = found.index + found[0].length;

    if (end >= MIN_LEAD) {
      cut = end;
    }
  }

  return { lead: text.slice(0, cut).trimEnd(), rest: text.slice(cut).trimStart() };
};
