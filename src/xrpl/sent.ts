// A validated send changes the balance, reserve and holdings; /wallet listens to reread them (fees are paid on failure
// too). Workers share the send code (relief, faucet, release) and have no window.
export const SENT_EVENT = 'xrpeco:sent';

export const announceSent = () => {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(SENT_EVENT));
  }
};
