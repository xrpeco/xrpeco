import { fbs } from 'fbtee';
import { MapPin, Mic, MicOff, Square, WifiOff, X } from 'lucide-react';
import type { RefObject } from 'react';
import cx from '../lib/cx.tsx';
import type useTask from '../lib/useTask.ts';
import ErrorText from '../ui/ErrorText.tsx';
import { NO_ZOOM } from '../ui/Input.tsx';
import { Chips } from './ChatParts.tsx';
import { MESSAGE_MAX_CHARS } from './history.ts';
import type { useDictation } from './speech.ts';
import type { useChatConversation } from './useChat.ts';

type Conversation = ReturnType<typeof useChatConversation>;
type TaskError = ReturnType<typeof useTask>['error'];

export const ChatComposer = ({
  ask,
  chips,
  dictation,
  docked,
  empty,
  error,
  input,
  inputRef,
  locate,
  locateError,
  locatePending,
  locationBlocked,
  onClearLocation,
  online,
  pending,
  point,
  setInput,
  stopStreaming,
}: {
  ask: Conversation['ask'];
  chips: Array<string>;
  dictation: ReturnType<typeof useDictation>;
  docked: boolean;
  empty: boolean;
  error: TaskError;
  input: string;
  inputRef: RefObject<HTMLInputElement | null>;
  locate: () => void;
  locateError: TaskError;
  locatePending: boolean;
  locationBlocked: boolean;
  onClearLocation: () => void;
  online: boolean;
  pending: boolean;
  point: { lat: number; lng: number } | undefined;
  setInput: (value: string) => void;
  stopStreaming: Conversation['stopStreaming'];
}) => (
  <div
    className={cx(
      'z-10 -mx-1 flex flex-col gap-2 px-1 py-2',
      !docked &&
        'sticky bottom-[calc(4rem+env(safe-area-inset-bottom))] bg-base-200/95 backdrop-blur lg:bottom-0',
    )}
  >
    {online ? null : (
      <div className="alert alert-soft text-sm alert-warning" role="status">
        <WifiOff aria-hidden className="size-4" />
        <span>
          <fbt desc="Agent: offline notice, sending is paused">
            You are offline. Questions are paused until the connection is back; this conversation is
            kept.
          </fbt>
        </span>
      </div>
    )}
    {pending || !online ? null : (
      <Chips
        disabled={pending}
        label={
          empty
            ? fbs('Suggested questions', 'Agent: starter prompts group label')
            : fbs('Ask next', 'Agent: follow-up prompts group label')
        }
        onPick={ask}
        texts={chips}
      />
    )}
    <form
      className="join w-full"
      onSubmit={(event) => {
        event.preventDefault();

        if (input.trim()) {
          ask(input.trim());
        }
      }}
    >
      <input
        aria-label={fbs('Your question', 'Agent: question input label')}
        className={cx('input join-item w-full min-w-0', NO_ZOOM)}
        maxLength={MESSAGE_MAX_CHARS}
        onChange={(event) => setInput(event.target.value)}
        placeholder={fbs(
          'Ask about donation boxes, alerts, shelters or a transaction',
          'Agent: question placeholder',
        )}
        ref={inputRef}
        value={input}
      />
      {dictation.supported ? (
        <button
          aria-pressed={dictation.listening}
          className={cx('btn join-item', dictation.listening ? 'btn-error' : 'btn-outline')}
          disabled={pending || !online}
          onClick={dictation.toggle}
          type="button"
        >
          {/* Icon only on a phone: the label squeezed the question box to a few characters at 360 px. */}
          {dictation.listening ? (
            <>
              <MicOff aria-hidden className="size-4" />
              <span className="max-sm:sr-only">
                <fbt desc="Agent: stop voice input button, shown while listening">Listening…</fbt>
              </span>
            </>
          ) : (
            <>
              <Mic aria-hidden className="size-4" />
              <span className="max-sm:sr-only">
                <fbt desc="Agent: speak the question instead of typing">Speak</fbt>
              </span>
            </>
          )}
        </button>
      ) : null}
      {pending ? (
        <button
          className="btn join-item btn-outline btn-error"
          onClick={stopStreaming}
          type="button"
        >
          <Square aria-hidden className="size-3.5" />
          <fbt desc="Agent: stop streaming button">Stop</fbt>
        </button>
      ) : (
        <button
          className="btn join-item btn-primary"
          disabled={!input.trim() || !online}
          type="submit"
        >
          <fbt desc="Agent: send question button">Ask</fbt>
        </button>
      )}
    </form>
    {point ? (
      <div className="flex items-center gap-1.5">
        <span className="badge gap-1 badge-soft badge-success">
          <MapPin aria-hidden className="size-3" />
          <fbt desc="Agent: location is shared with the agent">Using your location</fbt>
        </span>
        <button
          aria-label={fbs('Stop sharing location', 'Agent: clear shared location button')}
          className="btn btn-circle btn-ghost btn-xs"
          onClick={onClearLocation}
          type="button"
        >
          <X aria-hidden className="size-3.5" />
        </button>
      </div>
    ) : locationBlocked ? null : (
      <button
        className="btn gap-1 self-start btn-ghost btn-xs max-sm:btn-sm"
        disabled={locatePending}
        onClick={locate}
        type="button"
      >
        <MapPin aria-hidden className="size-3.5" />
        <fbt desc="Agent: share location button">Use my location</fbt>
      </button>
    )}
    <ErrorText error={locateError} />
    <ErrorText error={error} />
    {dictation.error ? (
      <p className="text-sm text-error" role="alert">
        {dictation.error === 'not-allowed' || dictation.error === 'service-not-allowed'
          ? fbs(
              'The microphone is not allowed. Allow it in the browser settings, or type your question.',
              'Agent: voice input refused by the browser',
            )
          : fbs(
              'Voice input stopped. Try again, or type your question.',
              'Agent: voice input failed for another reason',
            )}
      </p>
    ) : null}
  </div>
);
