import { fbs } from 'fbtee';
import { useSetAtom } from 'jotai';
import { useCallback, useEffect, useRef, useState } from 'react';
import * as v from 'valibot';
import { useWallet } from '../xrpl/walletStore.ts';
import { type Payment, type Step, type Turn, turnsAtom } from './chatState.ts';
import { agentContext } from './context.ts';
import { agentEvent, agentEventName } from './events.ts';
import { type Box, splitSuggestions } from './followUps.ts';
import { requestTurns } from './history.ts';
import { chunkText, type ToolResult } from './schema.ts';

/** The chat viewport: stays pinned to the newest text unless the reader scrolled up, then offers a jump down. */
export function useChatScroll(turns: ReadonlyArray<Turn>, pending: boolean) {
  const chatViewportRef = useRef<HTMLDivElement | null>(null);
  const nearBottomRef = useRef(true);
  const [showJumpDown, setShowJumpDown] = useState(false);

  const scrollToBottom = useCallback((behavior: ScrollBehavior = 'smooth') => {
    const el = chatViewportRef.current;

    if (!el) {
      return;
    }

    el.scrollTo({ behavior, top: el.scrollHeight });
    nearBottomRef.current = true;
    setShowJumpDown(false);
  }, []);

  const handleViewportScroll = useCallback(() => {
    const el = chatViewportRef.current;

    if (!el) {
      return;
    }

    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    const near = distance < 96;
    nearBottomRef.current = near;
    setShowJumpDown(!near && el.scrollHeight > el.clientHeight + 80);
  }, []);

  useEffect(() => {
    if (!nearBottomRef.current) {
      return;
    }

    const id = requestAnimationFrame(() => {
      const el = chatViewportRef.current;

      if (el) {
        el.scrollTop = el.scrollHeight;
      }
    });

    return () => cancelAnimationFrame(id);
  }, [turns, pending]);

  const stickToBottom = () => {
    nearBottomRef.current = true;
    setShowJumpDown(false);
  };

  return { chatViewportRef, handleViewportScroll, scrollToBottom, showJumpDown, stickToBottom };
}

/** One question and its streamed answer: the turns, their tool steps and notices, and the request that fills them. */
export function useChatConversation({
  alert,
  box,
  campaignId,
  from,
  household,
  locale,
  point,
  prefecture,
  run,
  setInput,
  stickToBottom,
  turns,
  wallet,
}: {
  alert: boolean;
  box: Box | null;
  campaignId?: string;
  from?: string | null;
  household?: string;
  locale: string;
  point?: { lat: number; lng: number };
  prefecture: string | undefined;
  run: (task: () => Promise<void>) => void;
  setInput: (text: string) => void;
  stickToBottom: () => void;
  turns: ReadonlyArray<Turn>;
  wallet: ReturnType<typeof useWallet>;
}) {
  const setTurns = useSetAtom(turnsAtom);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  const updateLast = (change: (turn: Turn) => Turn) =>
    setTurns((current) => {
      const last = current.at(-1);

      return last ? [...current.slice(0, -1), change(last)] : current;
    });

  const updateSteps = (change: (steps: Array<Step>) => Array<Step>) =>
    updateLast((turn) => ({ ...turn, steps: change(turn.steps ?? []) }));

  // Into the turn whose list was clicked, not the last one: that may be a newer answer still streaming.
  const addPrepared = (index: number) => (result: ToolResult) =>
    setTurns((current) =>
      current.map((turn, at) =>
        at === index
          ? {
              ...turn,
              steps: [
                ...(turn.steps ?? []),
                { args: result.args, id: turn.steps?.length ?? 0, name: result.name, result },
              ],
            }
          : turn,
      ),
    );

  const setPayment = (index: number, id: number) => (payment: Payment | undefined) =>
    setTurns((current) =>
      current.map((turn, at) =>
        at === index
          ? {
              ...turn,
              steps: turn.steps?.map((step) => (step.id === id ? { ...step, payment } : step)),
            }
          : turn,
      ),
    );

  const converse = async (question: string) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    stickToBottom();

    const history: Array<Turn> = [...turns, { content: question, role: 'user' }];
    setTurns([...history, { content: '', role: 'assistant' }]);
    setInput('');

    const context = v.parse(agentContext, {
      account: wallet?.address,
      alert: alert || undefined,
      box: box?.id ?? (v.is(agentContext.entries.box, campaignId) ? campaignId : undefined),
      from: v.is(agentContext.entries.from, from) ? from : undefined,
      household,
      locale: v.is(agentContext.entries.locale, locale) ? locale : undefined,
      prefecture: prefecture || undefined,
    });

    const response = await fetch('/api/agent', {
      body: JSON.stringify({
        context,
        location: point,
        messages: requestTurns(
          history.map(({ content, role }) => ({ content: splitSuggestions(content).text, role })),
        ),
      }),
      headers: { 'content-type': 'application/json' },
      method: 'POST',
      signal: controller.signal,
    });

    if (response.status === 429) {
      throw new Error(
        fbs(
          'Too many questions from this network. Wait a minute and ask again.',
          'Agent: rate limited',
        ),
      );
    }

    if (!response.ok || !response.body) {
      throw new Error(`HTTP ${response.status}`);
    }

    await readEvents(response, (event, data) => {
      // A frame this client does not know is dropped; read as text it would land in the answer.
      if (!v.is(agentEventName, event)) {
        return;
      }

      const frame = v.parse(agentEvent, { data, event });

      if (frame.event === 'step') {
        const step: Step = frame.data;

        updateSteps((steps) => [...steps, step]);
      } else if (frame.event === 'tool') {
        const { id, result } = frame.data;

        updateSteps((steps) => steps.map((step) => (step.id === id ? { ...step, result } : step)));
      } else if (frame.event === 'fallback') {
        updateLast((turn) => ({ ...turn, fallback: frame.data.reason }));
      } else if (frame.event === 'notice') {
        const { code } = frame.data;

        updateLast((turn) => ({ ...turn, notices: [...(turn.notices ?? []), code] }));
      } else {
        const text = chunkText(frame.data);

        updateLast((turn) => ({ ...turn, content: turn.content + text }));
      }
    });
  };

  // A failed request leaves no empty answer behind to be replayed with the next question. A promise, not
  // try/finally: the React Compiler cannot compile a hook that holds a `finally`.
  const ask = (question: string) =>
    run(() =>
      converse(question).then(
        () => {
          abortRef.current = null;
        },
        (error_: unknown) => {
          abortRef.current = null;

          if (error_ instanceof DOMException && error_.name === 'AbortError') {
            return;
          }

          setTurns((current) => {
            const answer = current.at(-1);

            return answer?.role === 'assistant' && !answer.content && !answer.steps?.length
              ? current.slice(0, -1)
              : current;
          });
          setInput(question);

          throw error_;
        },
      ),
    );

  const stopStreaming = () => {
    abortRef.current?.abort();
    abortRef.current = null;
  };

  return { addPrepared, ask, setPayment, stopStreaming };
}

const parseFrame = (frame: string) => {
  let event = 'message';
  const data: Array<string> = [];

  for (const line of frame.split('\n')) {
    if (line.startsWith('event:')) {
      event = line.slice(6).trim();
    } else if (line.startsWith('data:')) {
      data.push(line.slice(5).trimStart());
    }
  }

  return { data: data.join('\n'), event };
};

const readEvents = async (response: Response, on: (event: string, data: string) => void) => {
  if (!response.body) {
    return;
  }

  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';

  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
    buffer += chunk.value.replaceAll('\r\n', '\n');
    const frames = buffer.split('\n\n');
    buffer = frames.pop() ?? '';

    for (const frame of frames) {
      const { data, event } = parseFrame(frame);

      on(event, data);
    }
  }
};
