import type { PasskeyFailure } from './passkeyError.ts';

/** The failures login and sign-up word the same way; each page words its own cancellation. */
export default function PasskeyFailureAlert({ failure }: { failure: PasskeyFailure | null }) {
  if (failure === 'unsupported') {
    return (
      <div className="alert alert-soft py-2 text-sm alert-warning" role="alert">
        <fbt desc="Passkey: browser has no WebAuthn">
          This browser cannot use passkeys. Open xrpeco in an up-to-date Safari, Chrome, Edge, or
          Firefox.
        </fbt>
      </div>
    );
  }

  if (failure === 'wrong-site') {
    return (
      <div className="alert alert-soft py-2 text-sm alert-error" role="alert">
        <fbt desc="Passkey: relying party does not match this address">
          Passkeys cannot be used at this address. Open the site at its usual address and try again.
        </fbt>
      </div>
    );
  }

  if (failure === 'unknown-passkey') {
    return (
      <div className="alert alert-soft py-2 text-sm alert-error" role="alert">
        <fbt desc="Passkey: the chosen passkey signs in to no account, such as the wallet's own passkey">
          This passkey is not linked to an account. The passkey named “xrpeco wallet” only unlocks
          your wallet, and a passkey removed on the Account page no longer signs in. Choose the
          passkey with your name.
        </fbt>
      </div>
    );
  }

  if (failure === 'failed') {
    return (
      <div className="alert alert-soft py-2 text-sm alert-error" role="alert">
        <fbt desc="Passkey: server could not verify the passkey">
          The passkey could not be verified. A passkey only works on the site where it was created.
          Please try again.
        </fbt>
      </div>
    );
  }

  return null;
}
