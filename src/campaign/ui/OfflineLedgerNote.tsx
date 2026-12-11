/** Ledger panels read the XRP Ledger from the browser: offline they cannot, and that must not read as "nothing yet". */
export default function OfflineLedgerNote() {
  return (
    <p className="text-sm text-base-content/80" role="status">
      <fbt desc="Offline: ledger panels cannot be read without a connection">
        You are offline, so the ledger cannot be read. This shows again when the connection is back.
      </fbt>
    </p>
  );
}
