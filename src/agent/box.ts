import * as v from 'valibot';
import { CAMPAIGN_ID } from '../campaign/id.ts';

/**
 * `?box=<id>`, or the box page the visitor came from (`?from=/c/<id>`). Apart from context.ts so the chat button in
 * the layout does not load the relief scenario.
 */
export const boxFrom = (box: string | null | undefined, from: string | null | undefined) => {
  const id = box ?? from?.match(/^\/c\/([^/?#]+)/)?.[1];

  return v.is(CAMPAIGN_ID, id) ? id : null;
};
