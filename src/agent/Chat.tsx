import { fbs, useLocaleContext } from 'fbtee';
import { useSetAtom } from 'jotai';
import { ALargeSmall, ArrowDown, RotateCcw } from 'lucide-react';
import { useQueryState } from 'nuqs';
import { useEffect, useId, useRef, useState } from 'react';
import * as v from 'valibot';
import cx from '../lib/cx.tsx';
import { storedAtom, useStored } from '../lib/storage.ts';
import useLocation from '../lib/useLocation.ts';
import useOnline from '../lib/useOnline.ts';
import useTask from '../lib/useTask.ts';
import useDisasterMode from '../news/disasterMode.ts';
import { useWallet } from '../xrpl/walletStore.ts';
import { ChatComposer } from './ChatComposer.tsx';
import { turnsAtom } from './chatState.ts';
import { ChatTurn } from './ChatTurn.tsx';
import { householdId } from './context.ts';
import type { Box } from './followUps.ts';
import { MESSAGE_MAX_CHARS } from './history.ts';
import { useDictation, useReadAloud } from './speech.ts';
import { chatChips, toggleExpanded } from './turnView.ts';
import { useChatConversation, useChatScroll } from './useChat.ts';

const textSizeAtom = storedAtom<'large' | 'normal'>(
  'eco:agent-text',
  v.picklist(['large', 'normal']),
  'normal',
);

export default function Chat({
  box = null,
  campaignId,
  docked = false,
  from,
}: {
  box?: Box | null;
  campaignId?: string;
  docked?: boolean;
  from?: string | null;
}) {
  const { locale } = useLocaleContext();
  const { active: alert, prefecture } = useDisasterMode();
  const turns = useStored(turnsAtom);
  const setTurns = useSetAtom(turnsAtom);
  const online = useOnline();
  const wallet = useWallet();
  const [input, setInput] = useState('');

  const dictation = useDictation(locale, (text) =>
    setInput((current) => (current ? `${current} ${text}` : text).slice(0, MESSAGE_MAX_CHARS)),
  );

  const readAloud = useReadAloud(locale);
  const { error, pending, run } = useTask();
  // Per device, so the choice outlives the tab (the conversation itself lives only for the tab).
  const large = useStored(textSizeAtom) === 'large';
  const setTextSize = useSetAtom(textSizeAtom);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [expanded, setExpanded] = useState<ReadonlySet<number>>(new Set());

  // In the floating dialog the cursor lands in the question box, so a keyboard user can type at once.
  useEffect(() => {
    if (docked) {
      inputRef.current?.focus();
    }
  }, [docked]);
  const location = useLocation();
  const locating = useTask();
  const [shareLocation, setShareLocation] = useState(false);
  const [householdParam] = useQueryState('household');
  const page = from?.split('?')[0];

  // Only on /relief: elsewhere `?household=` is not the relief selection.
  const household =
    page === '/relief' && v.is(householdId, householdParam) ? householdParam : undefined;

  const screen = { alert, box, household, page };
  const headingId = useId();

  const { chatViewportRef, handleViewportScroll, scrollToBottom, showJumpDown, stickToBottom } =
    useChatScroll(turns, pending);

  // About 100 m, the same rounding the app stores, is plenty to find shelters.
  const point =
    shareLocation && location.fix
      ? {
          lat: Math.round(location.fix.lat * 1000) / 1000,
          lng: Math.round(location.fix.lng * 1000) / 1000,
        }
      : undefined;

  const { addPrepared, ask, setPayment, stopStreaming } = useChatConversation({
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
  });

  return (
    <div
      className={cx(
        'flex min-w-0 flex-col gap-4',
        large && 'text-lg [&_.text-sm]:text-lg [&_.text-xs]:text-base',
      )}
    >
      <div className="relative overflow-hidden rounded-box border border-base-300 bg-base-100 shadow-sm">
        <div className="flex items-center justify-between gap-2 border-b border-base-200 bg-base-200/40 px-4 py-2 text-xs">
          <span
            className="flex min-w-0 items-center gap-2 font-medium text-base-content/80"
            id={headingId}
          >
            <span
              aria-hidden
              className={cx(
                'status status-sm animate-pulse',
                pending ? 'status-primary' : 'status-success',
              )}
            />
            {pending
              ? fbs('Writing a live answer…', 'Agent: chat header while streaming')
              : fbs('AI guide chat (free, holds no keys)', 'Agent: chat header')}
          </span>
          <div className="flex shrink-0 items-center gap-1">
            <button
              aria-pressed={large}
              className="btn gap-1 btn-ghost btn-xs max-sm:btn-sm"
              onClick={() => setTextSize(large ? 'normal' : 'large')}
              type="button"
            >
              <ALargeSmall aria-hidden className="size-4" />
              <fbt desc="Agent: switch the chat to larger text">Larger text</fbt>
            </button>
            {turns.length > 0 ? (
              <button
                className="btn gap-1 btn-ghost btn-xs max-sm:btn-sm"
                disabled={pending}
                onClick={() => setTurns([])}
                type="button"
              >
                <RotateCcw aria-hidden className="size-3" />
                <fbt desc="Agent: clear chat history button">Clear history</fbt>
              </button>
            ) : null}
          </div>
        </div>

        <div
          aria-busy={pending}
          aria-labelledby={headingId}
          className={cx(
            'flex flex-col gap-4 overflow-y-auto scroll-smooth p-4',
            docked ? 'h-[min(55dvh,32rem)]' : 'h-[min(62dvh,36rem)]',
          )}
          onScroll={handleViewportScroll}
          ref={chatViewportRef}
          role="log"
        >
          {turns.length === 0 ? (
            <div className="my-auto flex flex-col items-center gap-2 py-8 text-center text-sm text-base-content/70">
              <p className="font-medium text-base-content">
                <fbt desc="Agent: empty chat heading">
                  Ask about donation box transparency, shelters, disaster alerts or checking an XRPL
                  transaction
                </fbt>
              </p>
              <p className="text-xs">
                <fbt desc="Agent: empty chat hint">
                  Tap a suggested question below or type your own. Answers stream in live.
                </fbt>
              </p>
            </div>
          ) : null}
          {turns.map((turn, index) => (
            <ChatTurn
              addPrepared={addPrepared}
              // Turns are only appended, and `expanded` is keyed by the same index.
              // react-doctor-disable-next-line react-doctor/no-array-index-as-key
              key={index}
              index={index}
              onToggle={() => setExpanded((current) => toggleExpanded(current, index))}
              open={expanded.has(index)}
              readAloud={readAloud}
              setPayment={setPayment}
              streaming={turn.role === 'assistant' && pending && index === turns.length - 1}
              turn={turn}
            />
          ))}
        </div>

        {showJumpDown ? (
          <button
            className="btn absolute right-4 bottom-3 rounded-full shadow-md btn-neutral btn-sm"
            onClick={() => scrollToBottom('smooth')}
            type="button"
          >
            <ArrowDown aria-hidden className="size-3.5" />
            <fbt desc="Agent: jump to latest reply button">Latest reply</fbt>
          </button>
        ) : null}
      </div>
      <ChatComposer
        ask={ask}
        chips={chatChips(turns, screen, prefecture)}
        dictation={dictation}
        docked={docked}
        empty={turns.length === 0}
        error={error}
        input={input}
        inputRef={inputRef}
        locate={() =>
          locating.run(async () => {
            await location.locate();
            setShareLocation(true);
          })
        }
        locateError={locating.error}
        locatePending={locating.pending}
        locationBlocked={location.blocked}
        onClearLocation={() => setShareLocation(false)}
        online={online}
        pending={pending}
        point={point}
        setInput={setInput}
        stopStreaming={stopStreaming}
      />
    </div>
  );
}
