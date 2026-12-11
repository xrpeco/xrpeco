// The mainnet question waits on `<ConfirmHost>` (mounted once in the layout): one dialog at a time, a newer question
// answers the older one with "no". Kept apart from send.ts so the layout does not load the wallet and signing code.
type PendingConfirm = {
  id: number;
  lines: ReadonlyArray<string>;
  answer: (ok: boolean) => void;
};

let pendingConfirm: PendingConfirm | null = null;
let confirmId = 0;
const confirmListeners = new Set<() => void>();

const setPending = (next: PendingConfirm | null) => {
  pendingConfirm = next;
  confirmListeners.forEach((listener) => listener());
};

export const readPendingConfirm = () => pendingConfirm;

export const subscribeConfirm = (listener: () => void) => {
  confirmListeners.add(listener);

  return () => confirmListeners.delete(listener);
};

export const confirmSend = (lines: ReadonlyArray<string>) =>
  new Promise<boolean>((resolve) => {
    pendingConfirm?.answer(false);

    const id = ++confirmId;

    setPending({
      answer: (ok) => {
        if (pendingConfirm?.id === id) {
          setPending(null);
        }

        resolve(ok);
      },
      id,
      lines,
    });
  });
