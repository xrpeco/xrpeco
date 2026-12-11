type Worker = EventTarget & Pick<ServiceWorker, 'postMessage' | 'state'>;

type Registration = EventTarget & {
  active: Worker | null;
  installing: Worker | null;
  update: () => Promise<object>;
  waiting: Worker | null;
};

/**
 * Follows the Service Worker's versions for one tab. `offer` runs when a newer version waits, or has already taken
 * over from another tab while this one still runs the old code; `apply` moves this tab, and only this tab, to it.
 *
 * Written against the platform instead of `virtual:pwa-register`: its prompt mode reloads every tab once the new
 * worker takes control, so accepting the update in one tab reloaded a payment being signed or a QR code on show in
 * another.
 */
export const followUpdates = ({
  container,
  offer,
  registration,
  reload,
}: {
  container: EventTarget & { controller: object | null };
  offer: () => void;
  registration: Registration;
  reload: () => void;
}) => {
  // Without a controller this is a first visit: the first worker claims the tab (`clientsClaim` in src/sw.ts), which
  // changes nothing on screen. Any later change of controller is a newer version.
  let controlled = container.controller !== null;
  let accepted = false;
  // A worker waits only behind an active one. On a first install the browser also sets `waiting` for a moment between
  // installed and activating, with no active worker yet: that is the first version, not an update.
  let behind = registration.waiting !== null && registration.active !== null;

  const found = () => {
    behind = true;
    offer();
  };

  const watch = (worker: Worker | null) => {
    worker?.addEventListener('statechange', () => {
      // `installed` with an active worker in place means it waits; on a first install it goes on to activate.
      if (
        worker.state === 'installed' &&
        registration.waiting === worker &&
        registration.active !== null
      ) {
        found();
      }
    });
  };

  const onUpdateFound = () => watch(registration.installing);

  const onControllerChange = () => {
    if (accepted) {
      reload();
    } else if (controlled) {
      found();
    }

    controlled = true;
  };

  registration.addEventListener('updatefound', onUpdateFound);
  container.addEventListener('controllerchange', onControllerChange);
  watch(registration.installing);

  if (behind) {
    offer();
  }

  return {
    apply: () => {
      const waiting = registration.waiting;

      // Another tab already moved the worker on: this tab only needs to load the new code.
      if (!waiting) {
        reload();
        return;
      }

      accepted = true;
      waiting.postMessage({ type: 'SKIP_WAITING' });
    },
    /** Asks the server for a newer sw.js, and offers again an update the visitor closed without taking. */
    check: () => {
      registration.update().catch(() => {});

      if (behind) {
        offer();
      }
    },
    stop: () => {
      registration.removeEventListener('updatefound', onUpdateFound);
      container.removeEventListener('controllerchange', onControllerChange);
    },
  };
};

/**
 * Resolves once `worker` has finished activating. `navigator.serviceWorker.ready` resolves as soon as activation
 * starts, before src/sw.ts has moved the tool pages it saved at install into the `tools` cache.
 */
export const whenActivated = (worker: Worker | null) =>
  new Promise<void>((resolve) => {
    if (!worker || worker.state === 'activated') {
      resolve();
      return;
    }

    const onChange = () => {
      if (worker.state === 'activated' || worker.state === 'redundant') {
        worker.removeEventListener('statechange', onChange);
        resolve();
      }
    };

    worker.addEventListener('statechange', onChange);
  });
