import { useRouter } from '@void/react';
import { fbs } from 'fbtee';
import { MessageCircle, X } from 'lucide-react';
import { lazy, Suspense, useRef, useState } from 'react';
import useOnline from '../lib/useOnline.ts';
import { boxFrom } from './box.ts';

const Chat = lazy(() => import('./Chat.tsx'));
const HIDDEN_ON = new Set(['/pay', '/anpi', '/receive']);

// The chat loads on the first open and then stays mounted, so an answer keeps streaming while the dialog is closed.
export default function AgentFab() {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement | null>(null);
  const [opened, setOpened] = useState(false);
  const path = router.path;
  const online = useOnline();

  // The chat needs a connection, and on these offline tools the button would cover the controls.
  if (!online || path === '/agent' || path.startsWith('/agent/') || HIDDEN_ON.has(path)) {
    return null;
  }

  return (
    <div className="print:hidden">
      <button
        aria-label={fbs('Ask the agent', 'Agent: floating chat button label')}
        className="btn fixed right-4 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-40 btn-circle shadow-lg btn-lg btn-primary lg:bottom-6"
        onClick={() => {
          setOpened(true);
          dialog.current?.showModal();
          // The chat stays mounted after the first open, so put the cursor in the question box on every open.
          dialog.current?.querySelector<HTMLInputElement>('input[maxlength]')?.focus();
        }}
        type="button"
      >
        <MessageCircle aria-hidden className="size-6" />
      </button>
      <dialog
        closedby="any"
        aria-label={fbs('Agent chat', 'Agent: floating chat dialog label')}
        className="modal modal-bottom sm:modal-middle"
        ref={dialog}
      >
        <div className="modal-box flex max-w-2xl flex-col gap-3 p-4">
          <div className="flex items-center justify-between gap-2">
            <a className="link text-sm font-semibold link-hover" href="/agent">
              <fbt desc="Agent: floating chat heading, links to the full page">Ask the agent</fbt>
            </a>
            <form method="dialog">
              <button
                aria-label={fbs('Close', 'Agent: close the floating chat')}
                className="btn btn-circle btn-ghost btn-sm"
                type="submit"
              >
                <X aria-hidden className="size-4" />
              </button>
            </form>
          </div>
          {opened ? (
            <Suspense
              fallback={
                <span
                  aria-label={fbs('Thinking', 'Agent: loading')}
                  className="loading mx-auto loading-md loading-dots"
                  role="status"
                />
              }
            >
              <Chat campaignId={boxFrom(null, path) ?? undefined} docked from={path} />
            </Suspense>
          ) : null}
        </div>
        <form className="modal-backdrop" method="dialog">
          <button type="submit">
            <fbt desc="Agent: close the floating chat from the backdrop">Close</fbt>
          </button>
        </form>
      </dialog>
    </div>
  );
}
