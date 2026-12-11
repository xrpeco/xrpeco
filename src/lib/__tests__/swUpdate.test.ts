import { expect, test } from 'vite-plus/test';
import { followUpdates, whenActivated } from '../swUpdate.ts';

class FakeWorker extends EventTarget {
  messages: Array<unknown> = [];
  state: ServiceWorkerState = 'installing';

  postMessage(message: unknown) {
    this.messages.push(message);
  }

  become(state: ServiceWorkerState) {
    this.state = state;
    this.dispatchEvent(new Event('statechange'));
  }
}

class FakeRegistration extends EventTarget {
  // The version the page already runs; null before the first install has activated.
  active: FakeWorker | null = new FakeWorker();
  installing: FakeWorker | null = null;
  updateChecks = 0;
  waiting: FakeWorker | null = null;

  update = async () => {
    this.updateChecks++;

    return this;
  };
}

// One tab of the app: its worker container, the shared registration, and what the tab did.
const openTab = ({
  controlled = true,
  registration = new FakeRegistration(),
}: { controlled?: boolean; registration?: FakeRegistration } = {}) => {
  const container = Object.assign(new EventTarget(), {
    controller: controlled ? new FakeWorker() : null,
  });
  const tab = { offers: 0, reloads: 0 };
  const updates = followUpdates({
    container,
    offer: () => tab.offers++,
    registration,
    reload: () => tab.reloads++,
  });

  // The browser moves every open tab of the scope to a worker that activates.
  const takeOver = (worker: FakeWorker) => {
    container.controller = worker;
    container.dispatchEvent(new Event('controllerchange'));
  };

  return { registration, tab, takeOver, updates };
};

// A deploy: the browser finds a new sw.js, installs it, and it waits behind the active worker.
const deploy = (registration: FakeRegistration) => {
  const next = new FakeWorker();
  registration.installing = next;
  registration.dispatchEvent(new Event('updatefound'));
  registration.installing = null;
  registration.waiting = next;
  next.become('installed');

  return next;
};

const activate = (registration: FakeRegistration, ...tabs: Array<ReturnType<typeof openTab>>) => {
  const next = registration.waiting!;
  registration.waiting = null;
  next.become('activated');

  for (const { takeOver } of tabs) {
    takeOver(next);
  }
};

test('a new version found while the page is open is offered, and nothing reloads until the visitor accepts', () => {
  const { registration, tab } = openTab();

  deploy(registration);

  expect(tab).toEqual({ offers: 1, reloads: 0 });
});

// The browser sets `waiting` for a moment on a first install too, before it activates the only version there is.
test('the first install on a first visit offers nothing', () => {
  const registration = new FakeRegistration();
  registration.active = null;
  const { tab } = openTab({ controlled: false, registration });

  deploy(registration);

  expect(tab).toEqual({ offers: 0, reloads: 0 });
});

test('a tab opened while the first install is between installed and activating offers nothing', () => {
  const registration = new FakeRegistration();
  registration.active = null;
  registration.waiting = new FakeWorker();
  const { tab, updates } = openTab({ controlled: false, registration });

  updates.check();

  expect(tab).toEqual({ offers: 0, reloads: 0 });
});

test('accepting asks the waiting worker to take over and reloads once it controls the tab', () => {
  const page = openTab();
  const next = deploy(page.registration);

  page.updates.apply();

  expect(next.messages).toEqual([{ type: 'SKIP_WAITING' }]);
  expect(page.tab.reloads).toBe(0);

  activate(page.registration, page);

  expect(page.tab.reloads).toBe(1);
});

test('accepting in one tab offers the update in the other instead of reloading the form there', () => {
  const registration = new FakeRegistration();
  const accepting = openTab({ registration });
  const paying = openTab({ registration });
  deploy(registration);

  accepting.updates.apply();
  activate(registration, accepting, paying);

  expect(accepting.tab.reloads).toBe(1);
  expect(paying.tab).toEqual({ offers: 2, reloads: 0 });

  // Nothing waits any more: its Reload button reloads the page into the version already in charge.
  paying.updates.apply();

  expect(paying.tab.reloads).toBe(1);
});

test('the first worker taking over a first visit neither reloads nor offers anything', () => {
  const page = openTab({ controlled: false });
  const first = new FakeWorker();
  page.registration.installing = first;
  page.registration.dispatchEvent(new Event('updatefound'));
  page.registration.installing = null;
  first.become('installed');
  first.become('activated');
  page.takeOver(first);

  expect(page.tab).toEqual({ offers: 0, reloads: 0 });

  // From then on the tab is on that version, so a later deploy is an update like any other.
  deploy(page.registration);
  activate(page.registration, page);

  expect(page.tab).toEqual({ offers: 2, reloads: 0 });
});

test('a version already waiting when the page opens is offered, and offered again on a check after being dismissed', () => {
  const registration = new FakeRegistration();
  deploy(registration);

  const page = openTab({ registration });

  expect(page.tab.offers).toBe(1);

  page.updates.check();

  expect(registration.updateChecks).toBe(1);
  expect(page.tab.offers).toBe(2);
});

test('a check with nothing new asks the server but offers nothing', () => {
  const page = openTab();

  page.updates.check();

  expect(page.registration.updateChecks).toBe(1);
  expect(page.tab.offers).toBe(0);
});

test('the saved pages are counted once the worker finished activating, not when it starts', async () => {
  // `navigator.serviceWorker.ready` hands over a worker that is still moving the tool pages into place.
  const worker = new FakeWorker();
  worker.state = 'activating';
  let counted = false;
  const done = whenActivated(worker).then(() => {
    counted = true;
  });

  await Promise.resolve();
  expect(counted).toBe(false);

  worker.become('activated');
  await done;
  expect(counted).toBe(true);

  // A worker already in charge, or none at all, counts at once: before the next turn of the microtask queue.
  const atOnce: Array<string> = [];
  void whenActivated(worker).then(() => atOnce.push('activated'));
  void whenActivated(null).then(() => atOnce.push('none'));

  await Promise.resolve();
  expect(atOnce).toEqual(['activated', 'none']);
});
