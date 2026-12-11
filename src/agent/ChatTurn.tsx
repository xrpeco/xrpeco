import { fbs } from 'fbtee';
import { Check, Copy, Volume2, VolumeX } from 'lucide-react';
import { useState } from 'react';
import { Sources, StepView, Steps } from './ChatParts.tsx';
import type { Turn } from './chatState.ts';
import { formatReply } from './formatReply.tsx';
import type { useReadAloud } from './speech.ts';
import { turnText, visibleAnswer } from './turnView.ts';
import type { useChatConversation } from './useChat.ts';

type Conversation = ReturnType<typeof useChatConversation>;

export const ChatTurn = ({
  addPrepared,
  index,
  open,
  onToggle,
  readAloud,
  setPayment,
  streaming,
  turn,
}: {
  addPrepared: Conversation['addPrepared'];
  index: number;
  open: boolean;
  onToggle: () => void;
  readAloud: ReturnType<typeof useReadAloud>;
  setPayment: Conversation['setPayment'];
  streaming: boolean;
  turn: Turn;
}) => {
  const [copied, setCopied] = useState(false);
  const text = turnText(turn, streaming);
  const { bodyText, folded, spoken } = text;
  const shownText = visibleAnswer(text, open);

  const copyAnswer = async () => {
    if (!spoken || !navigator.clipboard) {
      return;
    }

    try {
      await navigator.clipboard.writeText(spoken);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard blocked in an insecure or denied context: stay quiet.
    }
  };

  return (
    <div className={turn.role === 'user' ? 'chat-end chat' : 'chat-start chat'}>
      <div
        className={
          turn.role === 'user'
            ? 'chat-bubble chat-bubble-primary whitespace-pre-wrap'
            : 'chat-bubble flex w-full max-w-full flex-col gap-3 whitespace-pre-wrap'
        }
      >
        {turn.steps?.length ? <Steps steps={turn.steps} streaming={streaming} /> : null}
        {bodyText ? (
          <>
            <span id={`answer-${index}`}>
              {turn.role === 'assistant' ? formatReply(shownText) : shownText}
              {streaming ? (
                <span aria-hidden className="ml-0.5 inline-block animate-pulse font-bold">
                  ▍
                </span>
              ) : null}
            </span>
            {folded.rest ? (
              <button
                aria-controls={`answer-${index}`}
                aria-expanded={open}
                className="btn self-start btn-ghost btn-sm"
                onClick={onToggle}
                type="button"
              >
                {open ? (
                  <fbt desc="Agent: fold a long answer back">Show less</fbt>
                ) : (
                  <fbt desc="Agent: unfold the rest of a long answer">Read more</fbt>
                )}
              </button>
            ) : null}
          </>
        ) : streaming ? (
          <span
            aria-label={fbs('Thinking', 'Agent: loading')}
            className="loading loading-dots"
            role="status"
          />
        ) : null}
        {turn.fallback ? (
          <div className="alert alert-soft text-sm whitespace-normal alert-info" role="status">
            <fbt desc="Agent: AI unavailable fallback">
              The AI model is not available, so here is what the tools found directly.
            </fbt>
          </div>
        ) : null}
        {turn.notices?.map((code) => (
          <div
            className="alert alert-soft text-sm whitespace-normal alert-warning"
            key={code}
            role="status"
          >
            {code === 'address_hidden' ? (
              <fbt desc="Agent: an address the tools did not return was hidden from the answer">
                An address in this answer did not come from the ledger or the app, so it was hidden.
                Send only from a donation box’s own page.
              </fbt>
            ) : code === 'tool_budget' ? (
              <fbt desc="Agent: the question needed more lookups than one question may use">
                This question needed more lookups than one question may use, so the answer may be
                incomplete. Ask one thing at a time.
              </fbt>
            ) : (
              <fbt desc="Agent: looking things up took too long for one question">
                Looking this up took too long, so the answer may be incomplete. Please ask again.
              </fbt>
            )}
          </div>
        ))}
        {turn.steps?.map((step) => (
          <div className="whitespace-normal" key={step.id}>
            <StepView
              fallback={Boolean(turn.fallback)}
              onPayment={setPayment(index, step.id)}
              onPrepared={addPrepared(index)}
              step={step}
            />
          </div>
        ))}
        {turn.steps ? <Sources steps={turn.steps} /> : null}
        {turn.role === 'assistant' && spoken && !streaming ? (
          <div className="flex flex-wrap items-center gap-1">
            <button
              className="btn gap-1 btn-ghost btn-xs max-sm:btn-sm"
              onClick={() => void copyAnswer()}
              type="button"
            >
              {copied ? (
                <>
                  <Check aria-hidden className="size-3.5 text-success" />
                  <fbt desc="Agent: answer copied confirmation">Copied</fbt>
                </>
              ) : (
                <>
                  <Copy aria-hidden className="size-3.5" />
                  <fbt desc="Agent: copy the answer text">Copy</fbt>
                </>
              )}
            </button>
            {readAloud.supported ? (
              <button
                aria-pressed={readAloud.reading === index}
                className="btn gap-1 btn-ghost btn-xs max-sm:btn-sm"
                onClick={() => readAloud.toggle(index, spoken)}
                type="button"
              >
                {readAloud.reading === index ? (
                  <>
                    <VolumeX aria-hidden className="size-4" />
                    <fbt desc="Agent: stop reading the answer aloud">Stop reading</fbt>
                  </>
                ) : (
                  <>
                    <Volume2 aria-hidden className="size-4" />
                    <fbt desc="Agent: read the answer aloud">Read aloud</fbt>
                  </>
                )}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
};
