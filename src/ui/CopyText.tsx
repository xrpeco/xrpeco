import { fbs } from 'fbtee';
import { Check, Copy } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import cx from '../lib/cx.tsx';
import { NO_ZOOM } from './Input.tsx';

export default function CopyText({
  label = fbs('Address', 'Copy field label'),
  text,
}: {
  label?: string;
  text: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');

  useEffect(() => {
    if (state !== 'copied') {
      return;
    }

    const timer = setTimeout(() => setState('idle'), 2000);

    return () => clearTimeout(timer);
  }, [state]);

  return (
    <div className="flex w-full flex-col gap-1">
      <div className="join w-full">
        <input
          aria-label={label}
          className={cx('input join-item min-w-0 flex-1 font-mono', NO_ZOOM)}
          readOnly
          ref={input}
          title={text}
          value={text}
        />
        <button
          aria-label={fbs('Copy', 'Copy button label')}
          className="btn join-item btn-square"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(text);
              setState('copied');
            } catch {
              // Denied, or no clipboard on an insecure page: select it so a long-press or Ctrl+C copies it.
              input.current?.select();
              setState('failed');
            }
          }}
          type="button"
        >
          {state === 'copied' ? (
            <Check aria-hidden className="size-4" />
          ) : (
            <Copy aria-hidden className="size-4" />
          )}
        </button>
      </div>
      <p aria-live="polite" className="text-xs text-base-content/70">
        {state === 'copied' ? (
          <fbt desc="Copy field: copied to the clipboard">Copied</fbt>
        ) : state === 'failed' ? (
          <fbt desc="Copy field: clipboard unavailable, text selected instead">
            Could not copy. The text is selected; copy it by hand.
          </fbt>
        ) : null}
      </p>
    </div>
  );
}
