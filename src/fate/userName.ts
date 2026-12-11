import * as v from 'valibot';
import { maxUserNameLength, minUserNameLength } from './userNameLimits.ts';

export const userNameInput = v.object({
  name: v.pipe(
    v.string(),
    v.trim(),
    v.minLength(minUserNameLength, `Name must be at least ${minUserNameLength} characters.`),
    v.maxLength(maxUserNameLength, `Name must be at most ${maxUserNameLength} characters.`),
  ),
});
