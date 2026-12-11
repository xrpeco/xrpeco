// The monthly give reminder: a push that opens the usual relief boxes with the usual amount filled in. Nothing is
// sent from it; the person still signs the gift with their passkey.

/** Days 1 to 28 only, so every month has the day. */
export const REMIND_DAYS = Array.from({ length: 28 }, (_, i) => i + 1);

/** Boxes one reminder may name; `routes/api/push/subscribe.ts` refuses more, so the form disables its button first. */
export const REMIND_BOXES_MAX = 5;

/** '|a|b|' as stored in push_subscription.remind_boxes. */
export const joinBoxes = (boxes: ReadonlyArray<string>) =>
  boxes.length > 0 ? `|${boxes.join('|')}|` : '';

/** `/give?to=a,b&amount=5`: `to` picks the boxes and `amount` pre-fills each of them (pages/give.server.ts). */
const reminderUrl = (boxes: string, amount: string) => {
  const query = new URLSearchParams();
  const ids = boxes.split('|').filter(Boolean);

  if (ids.length > 0) {
    query.set('to', ids.join(','));
  }

  if (amount) {
    query.set('amount', amount);
  }

  const text = query.toString();

  return text ? `/give?${text}` : '/give';
};

export const reminderNotice = ({ amount, boxes }: { amount: string; boxes: string }) => ({
  body: amount
    ? `いつもの募金箱に ${amount} XRP。開いて、パスキーで署名すると届きます。`
    : 'いつもの募金箱を開いて、パスキーで署名すると届きます。',
  tag: 'give-reminder',
  title: '毎月の備え募金の日です',
  url: reminderUrl(boxes, amount),
});
