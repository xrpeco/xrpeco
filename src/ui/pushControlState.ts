import { isValidClassicAddress } from 'xrp-dev/address';

export type PushState =
  | 'checking'
  | 'unsupported'
  | 'install'
  | 'unconfigured'
  | 'denied'
  | 'subscribed'
  | 'ready';

type PushSupport = {
  /** iOS Safari in a tab: Web Push exists there only for Home Screen web apps (iOS 16.4+). */
  addToHomeScreen: boolean;
  supported: boolean;
  permission: NotificationPermission | null;
};

// Device capability alone: the subscription (ready/choice) is layered on top by resolvePushState.
export const devicePushState = (
  { addToHomeScreen, supported, permission }: PushSupport,
  vapidPublicKey: string | null,
): PushState => {
  if (!supported) {
    return addToHomeScreen ? 'install' : 'unsupported';
  }
  if (!vapidPublicKey) {
    return 'unconfigured';
  }
  if (permission === 'denied') {
    return 'denied';
  }
  return 'checking';
};

export const resolvePushState = (
  device: PushState,
  ready: boolean,
  subscribed: boolean,
): PushState => {
  if (device !== 'checking') {
    return device;
  }
  if (!ready) {
    return 'checking';
  }
  return subscribed ? 'subscribed' : 'ready';
};

export const parseAddresses = (text: string) => text.split(/[\s,、]+/).filter(Boolean);

export const addressesInvalid = (addresses: Array<string>) =>
  addresses.length > 10 || !addresses.every(isValidClassicAddress);
