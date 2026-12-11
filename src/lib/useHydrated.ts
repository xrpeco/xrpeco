import { useSyncExternalStore } from 'react';

const subscribeNothing = () => () => {};

/** False on the server and during hydration, true afterwards, so device-only output never mismatches the HTML. */
export default function useHydrated() {
  return useSyncExternalStore(
    subscribeNothing,
    () => true,
    () => false,
  );
}
