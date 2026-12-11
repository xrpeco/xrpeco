/** Said right above a button that sends the person's own money: the ledger has no undo, and testnet shows no confirm. */
export default function IrreversibleNote() {
  return (
    <p className="text-sm text-base-content/80">
      <fbt desc="Send: once sent it cannot be undone; check the amount and receiver before pressing">
        Once sent, it cannot be undone. Check the amount and who receives it before you press.
      </fbt>
    </p>
  );
}
