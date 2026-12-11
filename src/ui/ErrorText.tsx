import { formatFriendlyError, isUnexplainedError } from '../lib/formatError.ts';

export default function ErrorText({ error, id }: { error: string | null; id?: string }) {
  return error ? (
    <div className="text-sm leading-relaxed text-error" id={id} role="alert">
      <p>{formatFriendlyError(error)}</p>
      {isUnexplainedError(error) ? (
        <details className="text-xs text-base-content/70">
          <summary className="cursor-pointer">
            <fbt desc="Error: disclosure with the original technical error message">
              Show technical details
            </fbt>
          </summary>
          <p className="font-mono break-all">{error}</p>
        </details>
      ) : null}
    </div>
  ) : null;
}
