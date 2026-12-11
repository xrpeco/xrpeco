/** Shown above a list the service worker answered from its saved copy: old safety information must say it is old. */
export default function SavedCopyNote({ at }: { at: number | null | undefined }) {
  if (at == null) {
    return null;
  }

  return (
    <p className="alert alert-soft text-sm alert-warning" role="status">
      <fbt desc="Saved copy note: the list is the copy saved on this device while there is no connection; param is the date and time it was fetched">
        No connection. This is the copy saved on this device at{' '}
        <fbt:param name="time">
          {new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
        </fbt:param>
        , so newer items are missing.
      </fbt>
    </p>
  );
}
