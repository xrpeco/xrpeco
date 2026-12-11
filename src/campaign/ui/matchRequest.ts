import { fbs } from 'fbtee';
import * as v from 'valibot';
import { FetchError } from 'void/client';
import { errorBody, formatFriendlyError } from '../../lib/formatError.ts';

// Only the refusals a visitor can act on are spelled out; any other code reads by its HTTP status, not an internal name.
const refusalText = (code: string | undefined) => {
  switch (code) {
    case 'already_matched':
      return fbs(
        'This gift, or this unit, has already been matched.',
        'Matching: error when the gift or the sponsor unit was already used',
      );
    case 'too_small':
      return fbs(
        'This gift is smaller than one matching unit.',
        'Matching: error when the gift is below the unit size',
      );
    case 'organizer_gift':
      return fbs(
        'A gift from the box or its organizer does not earn a match.',
        'Matching: error when the gift comes from the box or its organizer',
      );
    case 'not_validated':
      return fbs(
        'The ledger has not confirmed this gift yet. Try again in a few seconds.',
        'Matching: error when the gift is not validated yet',
      );
    case 'before_escrow':
      return fbs(
        'This gift was made before the sponsor locked this unit, so it cannot open it.',
        'Matching: error when the gift is older than the sponsor unit',
      );
    case 'deposit_auth':
      return fbs(
        'This box accepts payments only from accounts it authorized, so the ledger would refuse every matched release. Nothing was locked.',
        'Matching: error when the box account has Deposit Authorization on',
      );
    case 'unavailable':
      return fbs(
        'The match could not be recorded just now. Wait a moment and press again.',
        'Matching: error when the database failed and nothing was recorded',
      );
    case 'expired':
      return fbs(
        'This matching unit is about to expire, so it can no longer be released. Your gift was not used and can still release another unit.',
        'Matching: error when the sponsor unit is too close to its CancelAfter to be finished',
      );
    case 'not_a_match_escrow':
      return fbs(
        'This is not an open matching unit of this box. Reload the page to see the units that are still open.',
        'Matching: error when the escrow named is gone or is not a matching unit of this box',
      );
    case 'unknown_campaign':
      return fbs('This donation box was not found.', 'Matching: error when the box does not exist');
    case 'not_configured':
      return fbs(
        'Matching is not set up on this server yet, so nothing was released. Try again later.',
        'Matching: error when the server has no matching secret configured',
      );
    default:
      return null;
  }
};

// Sends `run` and turns a refusal from /api/match into words; anything else is rethrown as is.
export const explained = async <T>(run: () => Promise<T>) => {
  try {
    return await run();
  } catch (error) {
    if (error instanceof FetchError) {
      const parsed = v.safeParse(errorBody, error.data);

      throw new Error(
        refusalText(parsed.success ? parsed.output.error : undefined) ?? formatFriendlyError(error),
        { cause: error },
      );
    }

    throw error;
  }
};
