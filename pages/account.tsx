import type { Passkey as PluginPasskey } from '@better-auth/passkey/client';
import { Link, useRouter, useShared } from '@void/react';
import { fbs } from 'fbtee';
import { KeyRound, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useFateClient, view } from 'react-fate';
import { CLOSE_REFUSAL_CODES } from '../src/campaign/close.ts';
import { unsaved } from '../src/fate/client.tsx';
import type { Campaign } from '../src/fate/views.ts';
import type { SharedData } from '../src/lib/shared.ts';
import { Button } from '../src/ui/Button.tsx';
import Card from '../src/ui/Card.tsx';
import CopyText from '../src/ui/CopyText.tsx';
import ErrorText from '../src/ui/ErrorText.tsx';
import Section from '../src/ui/Section.tsx';
import { LAST_PASSKEY_CODE, OWNS_BOXES_CODE } from '../src/user/accountCodes.ts';
import AuthClient from '../src/user/AuthClient.ts';
import ClearDevice from '../src/user/ClearDevice.tsx';
import OtherDevices from '../src/user/OtherDevices.tsx';
import { passkeyFailure, supportsPasskeys } from '../src/user/passkeyError.ts';
import PasskeyFailureAlert from '../src/user/PasskeyFailureAlert.tsx';
import StaffCard from '../src/user/StaffCard.tsx';
import type { Props } from './account.server.ts';

type Refusal = 'last-passkey' | 'other' | 'owns-boxes' | 'stale-session';

const refusalOf = (error: { code?: string; status?: number } | null | undefined): Refusal | null =>
  !error
    ? null
    : error.code === OWNS_BOXES_CODE
      ? 'owns-boxes'
      : error.code === LAST_PASSKEY_CODE
        ? 'last-passkey'
        : error.code === 'SESSION_EXPIRED'
          ? 'stale-session'
          : 'other';

// void/client's createAuthClient drops the plugin's types (listUserPasskeys returns `any`), so name the plugin's own.
type Passkey = Pick<PluginPasskey, 'createdAt' | 'id' | 'name'>;

const Passkeys = ({ staff }: { staff: boolean }) => {
  const [passkeys, setPasskeys] = useState<Array<Passkey> | null>(null);

  const refetch = useCallback(async () => {
    const result = await AuthClient.passkey.listUserPasskeys();

    setPasskeys(result.data ?? []);
  }, []);

  useEffect(() => {
    let stopped = false;

    void AuthClient.passkey.listUserPasskeys().then((result) => {
      if (!stopped) {
        setPasskeys(result.data ?? []);
      }
    });

    return () => {
      stopped = true;
    };
  }, []);

  const isPending = passkeys === null;
  const [failure, setFailure] = useState<ReturnType<typeof passkeyFailure> | null>(null);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [busy, setBusy] = useState(false);
  const only = (passkeys?.length ?? 0) <= 1;

  const add = async () => {
    setFailure(null);
    setRefusal(null);

    if (!supportsPasskeys()) {
      setFailure('unsupported');

      return;
    }

    setBusy(true);
    const result = await AuthClient.passkey
      .addPasskey({ authenticatorAttachment: 'platform' })
      .finally(() => setBusy(false));

    if (result?.error) {
      setFailure(passkeyFailure('code' in result.error ? result.error.code : undefined));

      return;
    }

    await refetch();
  };

  const remove = async (id: string) => {
    setRefusal(null);
    setBusy(true);
    const result = await AuthClient.passkey.deletePasskey({ id }).finally(() => setBusy(false));

    if (result.error) {
      setRefusal(refusalOf(result.error));

      return;
    }

    await refetch();
  };

  return (
    <Card title={<fbt desc="Account: passkeys heading">Your passkeys</fbt>}>
      <p className="text-sm text-base-content/70">
        <fbt desc="Account: passkeys explanation">
          You sign in with a passkey instead of a password. Add one for each device you use, so
          losing a phone does not lock you out.
        </fbt>
      </p>
      {isPending ? <span aria-hidden className="loading loading-md loading-spinner" /> : null}
      <ul aria-busy={isPending} className="list rounded-box border border-base-300 empty:hidden">
        {(passkeys ?? []).map((passkey, index) => (
          <li
            className="list-row flex flex-wrap items-center justify-between gap-2"
            key={passkey.id}
          >
            <span className="flex items-center gap-2 text-sm">
              <KeyRound aria-hidden className="size-4 text-primary" />
              <span className="font-medium">
                {passkey.name ?? (
                  <fbt desc="Account: a passkey without a name; the param is its number in the list">
                    Passkey <fbt:param name="number">{index + 1}</fbt:param>
                  </fbt>
                )}
              </span>
              <span className="text-xs text-base-content/70">
                {new Date(passkey.createdAt).toLocaleDateString()}
              </span>
            </span>
            <Button
              aria-label={fbs('Remove this passkey', 'Account: remove passkey button label')}
              disabled={busy || only}
              onClick={() => void remove(passkey.id)}
              size="sm"
              title={
                only
                  ? fbs(
                      'Your only passkey cannot be removed. Add another first.',
                      'Account: why the last passkey cannot be removed',
                    )
                  : undefined
              }
              variant="outline"
            >
              <fbt desc="Account: remove passkey button">Remove</fbt>
            </Button>
          </li>
        ))}
      </ul>
      {passkeys?.length === 1 ? (
        <div className="alert alert-soft text-sm alert-info" role="note">
          <div className="flex flex-col gap-1">
            <p className="font-medium">
              <fbt desc="Account: one passkey only, heading of the tip">
                One passkey only: losing this device locks you out.
              </fbt>
            </p>
            <p>
              <fbt desc="Account: how to add a second passkey on another device">
                Add a second one on another device: sign in there (choose the option to use a phone
                or another device and scan the QR code), open this page, and press “Add a passkey on
                this device”.
              </fbt>
            </p>
          </div>
        </div>
      ) : null}
      {staff && passkeys?.length === 1 ? (
        // docs/accounts.md: no password and no email recovery, so a staff account with one passkey is one lost phone
        // away from being locked out for good.
        <div className="alert alert-soft text-sm alert-warning" role="alert">
          <fbt desc="Account: a staff account should have a second passkey">
            A staff account needs a second passkey on another device. There is no password or email
            recovery, so losing this one would lock the account for good.
          </fbt>
        </div>
      ) : null}
      <PasskeyFailureAlert failure={failure} />
      {refusal === 'last-passkey' ? (
        <div className="alert alert-soft text-sm alert-warning" role="alert">
          <fbt desc="Account: the server refused to remove the last passkey">
            This is your only passkey. Add another one first, or you could no longer sign in.
          </fbt>
        </div>
      ) : refusal ? (
        <ErrorText
          error={fbs(
            'Could not remove the passkey. Reload the page and try again.',
            'Account: passkey removal failed',
          )}
        />
      ) : null}
      <div>
        <Button disabled={busy} onClick={() => void add()} variant="soft">
          <fbt desc="Account: add a passkey button">Add a passkey on this device</fbt>
        </Button>
      </div>
    </Card>
  );
};

const CloseView = view<Campaign>()({ closedAt: true, id: true });

const closeProblem = (message: string) =>
  message === CLOSE_REFUSAL_CODES.xrp
    ? fbs(
        'The box account still holds XRP above its reserve. Pay it out or send it on, then close the box.',
        'Account: a box cannot close while its account holds XRP',
      )
    : message === CLOSE_REFUSAL_CODES.rlusd
      ? fbs(
          'The box account still holds RLUSD. Pay it out or send it on, then close the box.',
          'Account: a box cannot close while its account holds RLUSD',
        )
      : message === CLOSE_REFUSAL_CODES.escrows
        ? fbs(
            'An escrow to or from the box account is still open (a pledge or a match). Wait until it is released or returned, then close the box.',
            'Account: a box cannot close while an escrow is open',
          )
        : fbs(
            'Could not close the box. Reload the page and try again.',
            'Account: closing a box failed',
          );

// Closing is how an organizer leaves: the box keeps its page and ledger index, and takes no new gifts.
const Boxes = ({ boxes }: { boxes: Props['boxes'] }) => {
  const fate = useFateClient();
  const router = useRouter();
  const [problem, setProblem] = useState<{ id: string; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const close = async (id: string) => {
    setProblem(null);
    setBusy(id);

    const result = await unsaved(fate.mutations.campaign.close)({
      input: { id },
      view: CloseView,
    });

    setBusy(null);

    if (result.error) {
      setProblem({ id, text: closeProblem(result.error.message) });

      return;
    }

    await router.refresh();
  };

  return (
    <Card title={<fbt desc="Account: donation boxes heading">Your donation boxes</fbt>}>
      <p className="text-sm text-base-content/70">
        <fbt desc="Account: what closing a box does">
          A box can be closed once its account holds nothing above the reserve and no escrow is
          open. A closed box takes no new gifts; its page and every gift stay public.
        </fbt>
      </p>
      <ul className="list rounded-box border border-base-300">
        {boxes.map((box) => (
          <li className="list-row flex flex-col gap-2" key={box.id}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Link className="link font-medium" href={`/c/${box.id}`}>
                {box.title}
              </Link>
              {box.closed ? (
                <span className="badge badge-ghost">
                  <fbt desc="Campaign: closed badge">Closed</fbt>
                </span>
              ) : (
                <Button
                  disabled={busy !== null}
                  onClick={() => void close(box.id)}
                  size="sm"
                  variant="outline"
                >
                  <fbt desc="Account: close a donation box button">Close this box</fbt>
                </Button>
              )}
            </div>
            {problem?.id === box.id ? <ErrorText error={problem.text} /> : null}
          </li>
        ))}
      </ul>
    </Card>
  );
};

const DeleteAccount = ({ boxes }: { boxes: Props['boxes'] }) => {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [busy, setBusy] = useState(false);
  const blocked = boxes.some((box) => !box.closed) || refusal === 'owns-boxes';

  const remove = async () => {
    setBusy(true);
    const result = await AuthClient.deleteUser().finally(() => setBusy(false));

    if (result.error) {
      setRefusal(refusalOf(result.error));

      return;
    }

    router.flushAll();
    await router.visit('/', { replace: true });
  };

  return (
    <Card title={<fbt desc="Account: delete account heading">Delete your account</fbt>}>
      <p className="text-sm text-base-content/70">
        <fbt desc="Account: what deleting removes and what it keeps">
          Deleting removes your sign-in and your name from xrpeco. Gifts and payments you made stay
          on the public ledger, and your wallet and contacts stay on your device. Family or staff
          you allowed to send for your wallet keep that permission, because it is on the ledger, not
          in this account: remove them on the Proxy page first if it should end.
        </fbt>
      </p>
      {blocked ? (
        <div className="alert alert-soft text-sm alert-warning" role="alert">
          <fbt desc="Account: deletion is refused while the account owns an open donation box">
            Close your open donation boxes above first. A closed box stays public with its record,
            and then you can delete this account.
          </fbt>
        </div>
      ) : confirming ? (
        <div className="flex flex-col gap-2">
          <p className="text-sm font-semibold">
            <fbt desc="Account: final question before deleting">
              Delete this account for good? This cannot be undone.
            </fbt>
          </p>
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy} onClick={() => void remove()} variant="destructive">
              <Trash2 aria-hidden className="size-4" />
              <fbt desc="Account: confirm deleting">Yes, delete my account</fbt>
            </Button>
            <Button disabled={busy} onClick={() => setConfirming(false)} variant="ghost">
              <fbt desc="Account: cancel deleting">Cancel</fbt>
            </Button>
          </div>
        </div>
      ) : (
        <div>
          <Button onClick={() => setConfirming(true)} variant="outline">
            <Trash2 aria-hidden className="size-4" />
            <fbt desc="Account: start deleting">Delete my account…</fbt>
          </Button>
        </div>
      )}
      {refusal === 'stale-session' ? (
        <div className="alert alert-soft text-sm alert-warning" role="alert">
          <fbt desc="Account: deleting needs a recent sign-in">
            For your safety, deleting needs a recent sign-in. Sign out, sign in with your passkey
            again, and then delete the account.
          </fbt>
        </div>
      ) : refusal === 'other' ? (
        <ErrorText
          error={fbs(
            'Could not delete the account. Reload the page and try again.',
            'Account: deleting failed',
          )}
        />
      ) : null}
    </Card>
  );
};

export default function AccountPage({ boxes, staff }: Props) {
  const { auth, emailVerification } = useShared<SharedData>();

  return (
    <Section
      className="max-w-3xl"
      lead={auth.user?.email}
      title={<fbt desc="Account page heading">Account</fbt>}
    >
      {emailVerification && auth.user && !auth.user.emailVerified ? (
        <div className="alert alert-soft text-sm alert-warning" role="alert">
          <span>
            <fbt desc="Account: the email address is not confirmed yet">
              Your email address is not confirmed yet, so pinning records to IPFS is unavailable.
            </fbt>{' '}
            <Link className="link font-medium" href="/verify-email?next=/account">
              <fbt desc="Account: link to confirm the email address">Confirm it</fbt>
            </Link>
          </span>
        </div>
      ) : null}
      {staff ? <StaffCard {...staff} /> : null}
      <Passkeys staff={staff !== null} />
      <OtherDevices />
      <ClearDevice />
      {boxes.length > 0 ? <Boxes boxes={boxes} /> : null}
      <DeleteAccount boxes={boxes} />
      {auth.user ? (
        // An admin finds the account by this id on /admin to give it the staff role: an email address proves nothing at sign-up.
        <fieldset className="fieldset">
          <legend className="fieldset-legend">
            <fbt desc="Account: label of the account id field">Account ID</fbt>
          </legend>
          <CopyText
            label={fbs('Account ID', 'Account: label of the account id field')}
            text={auth.user.id}
          />
        </fieldset>
      ) : null}
    </Section>
  );
}
