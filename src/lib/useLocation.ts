import { fbs } from 'fbtee';
import { useSyncExternalStore } from 'react';
import * as v from 'valibot';
import { type LatLng, round } from '../geo/geo.ts';
import { placeOf, type Place } from '../geo/place.ts';
import { asPrefecture } from './prefectures.ts';
import { savePrefecture } from './usePrefecture.ts';

const FRESH_MS = 5 * 60_000;

// sessionStorage: the last fix lives only as long as the tab, so other pages and reloads reuse it.
const KEY = 'eco:location';

type Fix = LatLng & { at: number };

type LocationState = {
  error: 'denied' | 'unavailable' | null;
  fix: Fix | null;
  pending: boolean;
  // null until the Permissions API answers (or forever where it is missing).
  permission: PermissionState | 'unsupported' | null;
  place: Place | null;
};

const INITIAL: LocationState = {
  error: null,
  fix: null,
  pending: false,
  permission: null,
  place: null,
};

const saved = v.object({
  fix: v.object({ at: v.number(), lat: v.number(), lng: v.number() }),
  place: v.nullable(v.object({ municipality: v.string(), prefecture: v.string() })),
});

let state = INITIAL;
let started = false;
let inflight: Promise<LatLng> | null = null;
const listeners = new Set<() => void>();

const set = (patch: Partial<LocationState>) => {
  state = { ...state, ...patch };
  listeners.forEach((listener) => listener());
};

// Inside the geolocation callback: a throw here would leave `locate` unresolved and its request stuck in `inflight`.
const persist = () => {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ fix: state.fix, place: state.place }));
  } catch {
    // Storage can be unavailable; the fix still lives for this page view.
  }
};

const start = () => {
  started = true;

  try {
    const parsed = v.safeParse(saved, JSON.parse(sessionStorage.getItem(KEY) ?? 'null'));

    if (parsed.success) {
      const { fix, place } = parsed.output;
      const prefecture = asPrefecture(place?.prefecture);
      set({ fix, place: place && prefecture ? { ...place, prefecture } : null });
    }
  } catch {
    // An unreadable copy is the same as none.
  }

  if (!('geolocation' in navigator)) {
    set({ permission: 'unsupported' });

    return;
  }

  void navigator.permissions?.query({ name: 'geolocation' }).then(
    (status) => {
      set({ permission: status.state });
      status.addEventListener('change', () => set({ permission: status.state }));
    },
    () => {},
  );
};

const subscribe = (onChange: () => void) => {
  listeners.add(onChange);

  if (!started) {
    start();
  }

  return () => listeners.delete(onChange);
};

// Every caller shares one request and one fix; a denial is remembered so the browser is never asked again.
export const locate = (): Promise<LatLng> => {
  if (state.fix && Date.now() - state.fix.at < FRESH_MS) {
    return Promise.resolve(state.fix);
  }

  if (state.permission === 'denied' || state.permission === 'unsupported') {
    return Promise.reject(new Error(blockedText()));
  }

  inflight ??= new Promise<LatLng>((resolve, reject) => {
    set({ error: null, pending: true });
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        // Kept to ~100 m: enough for shelters and the board's area filter, not a precise home address in storage.
        const fix = {
          at: Date.now(),
          lat: round(coords.latitude, 3),
          lng: round(coords.longitude, 3),
        };
        set({ fix, pending: false, permission: 'granted' });
        persist();
        resolve(fix);
        void placeOf(fix).then((place) => {
          if (place) {
            set({ place });
            persist();
            savePrefecture(place.prefecture);
          }
        });
      },
      (error) => {
        const denied = error.code === error.PERMISSION_DENIED;
        set({
          error: denied ? 'denied' : 'unavailable',
          pending: false,
          permission: denied ? 'denied' : state.permission,
        });
        reject(new Error(denied ? blockedText() : lookupFailedText()));
      },
      { enableHighAccuracy: false, maximumAge: FRESH_MS, timeout: 15_000 },
    );
  }).finally(() => {
    inflight = null;
  });

  return inflight;
};

export const blockedText = () =>
  fbs(
    'Location is blocked for this site. Allow it in your browser settings to use it.',
    'Location: permission denied or unsupported',
  );

export const lookupFailedText = () =>
  fbs('Could not get your location. Try again outdoors.', 'Location: lookup failed');

export default function useLocation() {
  const current = useSyncExternalStore(
    subscribe,
    () => state,
    () => INITIAL,
  );

  return {
    ...current,
    blocked: current.permission === 'denied' || current.permission === 'unsupported',
    locate,
  };
}
