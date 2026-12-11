import { defineLiveStream } from 'void/live';

// Public alerts only. One topic per prefecture plus `news:all`, so each stays under the 256-subscriber cap longer.
// ponytail: past ~256 open /news tabs per topic, later subscribers get no live update and see the next refresh.
export const newsStream = defineLiveStream({
  allowAnonymousControl: true,
  id: 'news',
  onSubscribe: (ctx) =>
    ctx.topic.startsWith('news:') ? undefined : new Response('Forbidden', { status: 403 }),
});
