import { useState, useTransition } from 'react';
import { DestinationError, SimulationError } from '../xrpl/destination.ts';
import { destinationText, ledgerResultText } from './formatError.ts';

// A failed send is part of the page, not a crash, so errors stay here instead of reaching the error boundary.
export default function useTask() {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const run = (task: () => Promise<void>) =>
    startTransition(async () => {
      setError(null);

      try {
        await task();
      } catch (error_) {
        setError(
          error_ instanceof DestinationError
            ? destinationText(error_.problem)
            : error_ instanceof SimulationError
              ? ledgerResultText(error_.result, 'simulated')
              : error_ instanceof Error
                ? error_.message
                : String(error_),
        );
      }
    });

  return { error, pending, run };
}
