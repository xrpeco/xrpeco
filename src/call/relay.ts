/**
 * Whether a request for the ICE servers must be paid for. The video relay is the only paid surface, and only while it
 * can be delivered: with no TURN credentials the answer is STUN alone, so charging for it would sell nothing.
 */
export const relayNeedsPayment = ({
  mode,
  paid,
  payTo,
  relayConfigured,
}: {
  mode: 'audio' | 'video';
  paid: '0' | '1';
  payTo: string | null;
  relayConfigured: boolean;
}) => paid === '1' && mode === 'video' && payTo !== null && relayConfigured;
