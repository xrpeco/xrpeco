import * as v from 'valibot';

export const CAMPAIGN_ID = v.pipe(v.string(), v.maxLength(64), v.regex(/^[\w-]+$/));
