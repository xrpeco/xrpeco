import { getUser } from 'void/auth';
import { db } from 'void/db';

// Void hands the mutation the Hono context as the adapter context; its ExecutionContext is what keeps work alive after
// the response. Hono throws when there is none (a test calling the server directly), and then nothing is kept alive.
const executionContextOf = (adapterContext: unknown) => {
  try {
    return (adapterContext as { executionCtx: ExecutionContext } | undefined)?.executionCtx;
  } catch {
    return undefined;
  }
};

export const createContext = async ({
  adapterContext,
  request,
}: {
  adapterContext?: unknown;
  request: Request;
}) => {
  const user = getUser();
  const executionContext = executionContextOf(adapterContext);

  return {
    db,
    headers: request.headers,
    origin: new URL(request.url).origin,
    sessionUser: user ? { id: user.id } : null,
    /** Runs `task` after the response is sent. Without an ExecutionContext it runs unawaited. */
    waitUntil: (task: Promise<unknown>) => {
      if (executionContext) {
        executionContext.waitUntil(task);
      } else {
        void task;
      }
    },
  };
};

export type AppContext = Awaited<ReturnType<typeof createContext>>;
