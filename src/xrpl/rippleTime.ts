export const RIPPLE_EPOCH = 946_684_800;

export const rippleTime = (date: Date): number => Math.floor(date.getTime() / 1000) - RIPPLE_EPOCH;

/** The moment a Ripple-epoch second count (a CancelAfter, an Expiration, a close time) names. */
export const rippleDate = (seconds: number): Date => new Date((seconds + RIPPLE_EPOCH) * 1000);
