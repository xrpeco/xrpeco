import { useRouter } from '@void/react';
import { fbs } from 'fbtee';
import { CircleAlert, CircleCheck, Lightbulb } from 'lucide-react';
import {
  type ComponentProps,
  type ReactNode,
  useEffect,
  useState,
  useSyncExternalStore,
} from 'react';
import { PREFECTURE_CENTERS } from '../geo/geo.ts';
import { saveShelterTiles, shelterTilesSaved } from '../geo/offlineShelters.ts';
import { OFFLINE_CACHE, OFFLINE_HOME, OFFLINE_PATHS } from '../lib/offlinePaths.ts';
import { evaluateReadiness, type ReadinessId } from '../lib/readiness.ts';
import {
  type BrowserStorageInfo,
  readBrowserStorageInfo,
  requestPersistentStorage,
  useStored,
} from '../lib/storage.ts';
import { whenActivated } from '../lib/swUpdate.ts';
import useHydrated from '../lib/useHydrated.ts';
import useOnline from '../lib/useOnline.ts';
import usePrefecture from '../lib/usePrefecture.ts';
import useTask from '../lib/useTask.ts';
import { spendableAtom, ticketsAtom } from '../xrpl/offline.ts';
import { useWallet } from '../xrpl/walletStore.ts';
import { Button, buttonClasses } from './Button.tsx';
import Card from './Card.tsx';
import ErrorText from './ErrorText.tsx';
import { OfflineLink } from './nav.tsx';
import { PrefectureName } from './PrefectureSelect.tsx';

const countCachedPages = async () => {
  if (!('caches' in globalThis)) {
    return 0;
  }

  const cache = await caches.open(OFFLINE_CACHE);
  const hits = await Promise.all(OFFLINE_PATHS.map((path) => cache.match(path)));

  return hits.filter(Boolean).length;
};

const subscribeDisplayMode = (onChange: () => void) => {
  const query = matchMedia('(display-mode: standalone)');

  query.addEventListener('change', onChange);

  return () => query.removeEventListener('change', onChange);
};

const isInstalled = () =>
  matchMedia('(display-mode: standalone)').matches ||
  ('standalone' in navigator && navigator.standalone === true);

const Row = ({
  children,
  fix,
  ok,
  optional,
}: {
  children: ReactNode;
  fix?: ReactNode;
  ok: boolean | null;
  optional: boolean;
}) => {
  // The icons are decorative, so screen readers hear the row's state as a word before its text.
  const status =
    ok === null
      ? fbs(
          'Checking:',
          'Offline readiness: hidden status before a checklist row still being checked',
        )
      : ok
        ? fbs('Done:', 'Offline readiness: hidden status before a checklist row that is in place')
        : optional
          ? null
          : fbs(
              'Not yet:',
              'Offline readiness: hidden status before a checklist row still missing',
            );

  return (
    <li className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
      {ok === null ? (
        <span aria-hidden className="loading size-5 loading-spinner text-base-content/40" />
      ) : ok ? (
        <CircleCheck aria-hidden className="size-5 shrink-0 text-success" />
      ) : optional ? (
        <Lightbulb aria-hidden className="size-5 shrink-0 text-info" />
      ) : (
        <CircleAlert aria-hidden className="size-5 shrink-0 text-warning" />
      )}
      <span className="min-w-0 flex-1 text-sm">
        {status ? <span className="sr-only">{status} </span> : null}
        {children}
      </span>
      {ok === false && fix ? <span className="ml-8 sm:ml-0">{fix}</span> : null}
    </li>
  );
};

const FixLink = ({
  children,
  href,
}: {
  children: ReactNode;
  href: ComponentProps<typeof OfflineLink>['href'];
}) => (
  <OfflineLink className={buttonClasses({ size: 'xs', variant: 'soft' })} href={href}>
    {children}
  </OfflineLink>
);

const Checklist = () => {
  const wallet = useWallet();
  const onWalletPage = useRouter().path === '/wallet';
  const tickets = useStored(ticketsAtom).length;
  const balanceRemembered = useStored(spendableAtom) !== null;
  const installed = useSyncExternalStore(subscribeDisplayMode, isInstalled, () => false);
  const online = useOnline();
  const [cachedPages, setCachedPages] = useState<number | null>(null);
  const { prefecture } = usePrefecture();
  const center = prefecture ? PREFECTURE_CENTERS[prefecture] : null;
  const [sheltersSaved, setSheltersSaved] = useState<boolean | null>(null);

  const [storageInfo, setStorageInfo] = useState<BrowserStorageInfo>({
    persisted: null,
    quotaMb: null,
    usageMb: null,
  });

  const { error, pending, run } = useTask();

  useEffect(() => {
    const check = () => countCachedPages().then(setCachedPages, () => setCachedPages(0));
    void check();
    void readBrowserStorageInfo().then(setStorageInfo);
    // On a first visit the worker saves the pages while it installs and moves them into place while it activates, so
    // look again once that is done (`ready` alone comes as activation starts and counted 0 of 10).
    void navigator.serviceWorker?.ready.then(({ active }) => whenActivated(active)).then(check);
  }, []);

  useEffect(() => {
    if (center) {
      void shelterTilesSaved(center).then(setSheltersSaved, () => setSheltersSaved(false));
    }
  }, [center]);

  const protectStorage = () =>
    run(async () => {
      await requestPersistentStorage();
      setStorageInfo(await readBrowserStorageInfo());
    });

  // The pages (the home too, which the install misses when it was the first page load) and, around the saved
  // prefecture, the shelter tiles the map needs offline.
  const savePages = () =>
    run(async () => {
      const cache = await caches.open(OFFLINE_CACHE);
      await cache.addAll([...OFFLINE_PATHS, OFFLINE_HOME]);
      setCachedPages(await countCachedPages());

      if (center) {
        await saveShelterTiles(center);
        setSheltersSaved(await shelterTilesSaved(center));
      }
    });

  const { items, ready } = evaluateReadiness({
    balanceRemembered,
    cachedPages,
    installed,
    tickets,
    prefectureChosen: center !== null,
    sheltersSaved,
    totalPages: OFFLINE_PATHS.length,
    wallet: wallet !== null,
  });

  const row: Record<ReadinessId, { fix?: ReactNode; text: ReactNode }> = {
    balance: {
      fix: wallet ? (
        <FixLink href="/pay">
          <fbt desc="Offline readiness: fix link that opens Pay to remember the balance">
            Open Pay
          </fbt>
        </FixLink>
      ) : null,
      text: (
        <fbt desc="Offline readiness: the balance seen online is remembered for offline payments">
          Balance remembered for offline payments
        </fbt>
      ),
    },
    installed: {
      text: installed ? (
        <fbt desc="Offline readiness: the app runs from the home screen">
          Installed on the home screen
        </fbt>
      ) : (
        <fbt desc="Offline readiness: tip to install the app from the browser menu">
          Tip: add xrpeco to your home screen from the browser menu (on iPhone: Share, then Add to
          Home Screen) so it opens without signal.
        </fbt>
      ),
    },
    pages: {
      fix: online ? (
        <Button
          className="max-sm:min-h-11"
          disabled={pending}
          onClick={savePages}
          size="xs"
          variant="soft"
        >
          <fbt desc="Offline readiness: button that saves the offline pages now">Save now</fbt>
        </Button>
      ) : null,
      text: (
        <fbt desc="Offline readiness: how many of the offline pages are saved on this device">
          Pages saved for no signal: <fbt:param name="saved">{cachedPages ?? 0}</fbt:param> of{' '}
          <fbt:param name="total">{OFFLINE_PATHS.length}</fbt:param>
        </fbt>
      ),
    },
    shelters: {
      fix: !center ? (
        <FixLink href="/map">
          <fbt desc="Offline readiness: fix link that opens the map to choose a prefecture">
            Choose on the map
          </fbt>
        </FixLink>
      ) : online ? (
        <Button
          className="max-sm:min-h-11"
          disabled={pending}
          onClick={savePages}
          size="xs"
          variant="soft"
        >
          <fbt desc="Offline readiness: button that saves nearby shelters now">Save now</fbt>
        </Button>
      ) : null,
      text: prefecture ? (
        <fbt desc="Offline readiness: shelters around the saved prefecture are saved for the offline map (earthquake, tsunami and flood)">
          Shelters near the centre of{' '}
          <fbt:param name="prefecture">
            <PrefectureName name={prefecture} />
          </fbt:param>{' '}
          saved for no signal (earthquake, tsunami, flood)
        </fbt>
      ) : (
        <fbt desc="Offline readiness: tip to choose a prefecture so nearby shelters can be saved for offline">
          Tip: choose your prefecture on the map so nearby shelters are saved for no signal
        </fbt>
      ),
    },
    tickets: {
      fix: wallet ? (
        <FixLink href="/pay">
          <fbt desc="Offline readiness: fix link that opens Pay to get ready for offline payments">
            Get ready
          </fbt>
        </FixLink>
      ) : null,
      text: (
        <fbt desc="Offline readiness: number of payments possible without signal">
          Payments you can make without signal: <fbt:param name="count">{tickets}</fbt:param>
        </fbt>
      ),
    },
    wallet: {
      // On /wallet the create form sits right below this card.
      fix: onWalletPage ? null : (
        <FixLink href="/wallet">
          <fbt desc="Offline readiness: fix link that opens the wallet page">Create wallet</fbt>
        </FixLink>
      ),
      text: wallet ? (
        <fbt desc="Offline readiness: a wallet exists on this device">
          Wallet created on this device
        </fbt>
      ) : (
        <fbt desc="Offline readiness: no wallet exists on this device yet">
          No wallet on this device yet
        </fbt>
      ),
    },
  };

  return (
    <>
      <p className={ready ? 'text-sm text-success' : 'text-sm text-base-content/70'}>
        {ready ? (
          <fbt desc="Offline readiness: everything needed offline is in place">
            You can pay, receive and report your safety without signal.
          </fbt>
        ) : (
          <fbt desc="Offline readiness: explanation shown while something is missing">
            Set these up while you have signal, so payments and safety reports work when the network
            is down.
          </fbt>
        )}
      </p>
      <ul className="flex flex-col gap-3">
        {items.map(({ id, ok, optional }) => (
          <Row fix={row[id].fix} key={id} ok={ok} optional={optional}>
            {row[id].text}
          </Row>
        ))}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-field border border-base-300 bg-base-200/50 px-3 py-2 text-xs text-base-content/75">
        <span>
          <fbt desc="Offline readiness: label before the browser storage protection status">
            Device storage protection:
          </fbt>{' '}
          <strong className={storageInfo.persisted ? 'text-success' : 'text-base-content'}>
            {storageInfo.persisted === true ? (
              <fbt desc="Offline readiness: storage is persistent and unlikely to be cleared">
                Persistent (unlikely to be cleared)
              </fbt>
            ) : storageInfo.persisted === false ? (
              <fbt desc="Offline readiness: storage may be cleared when the device runs low on space">
                Standard (may be cleared when space runs low)
              </fbt>
            ) : (
              <fbt desc="Offline readiness: storage protection status is still being read">
                Checking
              </fbt>
            )}
          </strong>
          {storageInfo.usageMb !== null && storageInfo.quotaMb !== null ? (
            <>
              {' · '}
              <fbt desc="Offline readiness: storage used out of the quota, in megabytes">
                Used <fbt:param name="usage">{storageInfo.usageMb}</fbt:param> MB /{' '}
                <fbt:param name="quota">{storageInfo.quotaMb}</fbt:param> MB
              </fbt>
            </>
          ) : null}
        </span>
        {storageInfo.persisted === false ? (
          <Button
            className="max-sm:min-h-11"
            disabled={pending}
            onClick={protectStorage}
            size="xs"
            variant="soft"
          >
            <fbt desc="Offline readiness: button asking the browser to keep this site's data">
              Protect device data
            </fbt>
          </Button>
        ) : null}
      </div>
      <ErrorText error={error} />
    </>
  );
};

export default function OfflineReadiness() {
  // Everything here lives on the device, so the server renders a placeholder instead of a guess. Its height
  // follows the checklist's measured height per breakpoint, so hydration does not push the page down (CLS).
  const hydrated = useHydrated();

  return (
    <Card title={<fbt desc="Offline readiness: card heading">Ready for no signal</fbt>}>
      {hydrated ? <Checklist /> : <div aria-hidden className="h-88 skeleton sm:h-68 lg:h-56" />}
    </Card>
  );
}
