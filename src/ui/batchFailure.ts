import { fbs } from 'fbtee';
import type { InnerResult } from '../xrpl/batch.ts';

/** What to tell the person when some inners of an INDEPENDENT Batch were not applied; null when all were. */
export const batchFailure = (results: ReadonlyArray<InnerResult>, total: number) => {
  const failed = total - results.filter(({ result }) => result === 'tesSUCCESS').length;

  return failed === 0
    ? null
    : new Error(
        fbs(
          [
            fbs.param('failed', failed),
            ' of ',
            fbs.param('total', total),
            ' did not go through. The rest are done; try again for these.',
          ],
          'Batch: some inner transactions were not applied',
        ),
      );
};
