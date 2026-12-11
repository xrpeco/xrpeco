import type { Turn } from './chatState.ts';
import { guidesSpoken } from './factText.ts';
import { foldAnswer } from './fold.ts';
import { mergeFollowUps, quickPrompts, splitSuggestions, toolFollowUps } from './followUps.ts';
import { promptText } from './promptText.ts';

type Screen = Parameters<typeof quickPrompts>[0];

type TurnText = {
  bodyText: string;
  folded: ReturnType<typeof foldAnswer>;
  spoken: string;
};

// Only a finished assistant answer folds: a streaming one must show every token as it lands.
export const turnText = (turn: Turn, streaming: boolean): TurnText => {
  const bodyText = splitSuggestions(turn.content).text;
  const folded =
    turn.role === 'assistant' && !streaming ? foldAnswer(bodyText) : { lead: bodyText, rest: '' };
  // With no model answer, the page reads aloud the guide summaries the tools found instead.
  const spoken = bodyText || (turn.fallback ? guidesSpoken(turn.steps ?? []) : '');

  return { bodyText, folded, spoken };
};

export const visibleAnswer = ({ bodyText, folded }: TurnText, open: boolean) =>
  open || !folded.rest ? bodyText : `${folded.lead} …`;

export const toggleExpanded = (current: ReadonlySet<number>, index: number) => {
  const next = new Set(current);

  if (!next.delete(index)) {
    next.add(index);
  }

  return next;
};

// Follow-ups for the last answer, or the starter prompts before any answer.
export const chatChips = (turns: ReadonlyArray<Turn>, screen: Screen, prefecture: string) => {
  const last = turns.at(-1);

  if (last?.role !== 'assistant') {
    return quickPrompts(screen).map((prompt) => promptText(prompt, prefecture));
  }

  const asked = turns.findLast((turn) => turn.role === 'user')?.content ?? '';

  return mergeFollowUps(
    splitSuggestions(last.content).suggestions,
    toolFollowUps(
      (last.steps ?? []).flatMap((step) => (step.result ? [step.result] : [])),
      screen,
    ).map((prompt) => promptText(prompt, prefecture)),
    asked,
  );
};
