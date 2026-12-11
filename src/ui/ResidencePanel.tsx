import { fbs } from 'fbtee';
import { useState } from 'react';
import * as v from 'valibot';
import { FetchError, fetch as fetchRoute } from 'void/client';
import { signProof } from '../campaign/proof.ts';
import {
  FORGET_ACTION,
  type Method,
  MUNICIPALITY_NAMES,
  type Residence,
  residenceOf,
  VERIFY_ACTION,
} from '../identity/residence.ts';
import { errorBody, formatFriendlyError } from '../lib/formatError.ts';
import useTask from '../lib/useTask.ts';
import { CREDENTIALS, credentialAcceptTx, readCredential } from '../xrpl/credential.ts';
import { useClient } from '../xrpl/network.ts';
import { rippleDate } from '../xrpl/rippleTime.ts';
import { useSend } from '../xrpl/send.ts';
import useLedger from '../xrpl/useLedger.ts';
import { Button } from './Button.tsx';
import ErrorText from './ErrorText.tsx';
import Input from './Input.tsx';

/** Refusals from /api/authority in words; shared with the counter form. */
const residenceRefusal = (code: string | undefined) => {
  switch (code) {
    case 'wrong_secret':
      return fbs(
        'The PIN or password does not match this document.',
        'Residence: error when the document PIN or password is wrong',
      );
    case 'unknown_document':
      return fbs(
        'The identity service does not know this document.',
        'Residence: error when the document is not known to the identity service',
      );
    case 'revoked':
      return fbs(
        'This card’s signing certificate was revoked, as happens after a move. Renew it at your new municipality, then verify again.',
        'Residence: error when the My Number signing certificate was revoked, for example after moving',
      );
    case 'juminhyo_old':
      return fbs(
        'The residence certificate must be issued within the last three months, and the move-in date cannot be after it.',
        'Residence: error when the 住民票 copy is older than three months or its dates do not add up',
      );
    case 'unfunded':
      return fbs(
        'This wallet is not on the ledger yet. Get test XRP first, then verify.',
        'Residence: error when the wallet has no XRP and so no ledger account',
      );
    case 'staff_only':
    case 'unauthorized':
      return fbs(
        'Only signed-in relief staff can issue residence at the counter.',
        'Residence: error when someone who is not signed-in staff uses the counter form',
      );
    case 'busy':
      return fbs(
        'This person is being verified on another device. Try again in a minute.',
        'Residence: error when the same person is being verified at the same time elsewhere',
      );
    case 'issuer_opening':
      return fbs(
        'The resident register is opening its account on the ledger. Try again in a few seconds.',
        'Residence: error while the issuing account is being created on the ledger',
      );
    case 'not_your_wallet':
      return fbs(
        'This wallet could not be confirmed as yours, so nothing was checked. Reload the page and try again.',
        'Residence: error when the wallet proof sent with the request did not verify',
      );
    default:
      return null;
  }
};

/** Runs a call to /api/authority, turning a refusal into words. */
export const explainedResidence = async <T,>(call: () => Promise<T>) => {
  try {
    return await call();
  } catch (error) {
    if (error instanceof FetchError) {
      const parsed = v.safeParse(errorBody, error.data);

      // An API 401 reaches here as `{ error: 'unauthorized' }` (middleware/04.fallback.ts); a non-JSON 401 from a
      // proxy still means the counter form has no session.
      const code = parsed.success
        ? parsed.output.error
        : error.status === 401
          ? 'staff_only'
          : undefined;

      throw new Error(
        residenceRefusal(code) ??
          fbs(
            [
              'Your residence could not be verified. ',
              fbs.param('reason', formatFriendlyError(error)),
            ],
            'Residence: an unexpected refusal; the param says why and what to do',
          ),
        { cause: error },
      );
    }

    throw error;
  }
};

export const methodLabel = (method: Method) =>
  method === 'mynumber'
    ? fbs('My Number card', 'Residence: evidence kind, the My Number card signing certificate')
    : method === 'license'
      ? fbs('driver’s licence', 'Residence: evidence kind, the driver licence IC chip')
      : fbs(
          'residence certificate at a counter',
          'Residence: evidence kind, a 住民票 copy checked by counter staff',
        );

const day = (ymd: string) => `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6)}`;

function ResidenceLine({ residence, until }: { residence: Residence; until: string }) {
  const place = MUNICIPALITY_NAMES.get(residence.municipality) ?? residence.municipality;

  return residence.since ? (
    <fbt desc="Residence: verified resident; params are place, document kind, move-in or certificate date, and end date">
      Verified resident of <fbt:param name="place">{place}</fbt:param> by{' '}
      <fbt:param name="method">{methodLabel(residence.method)}</fbt:param>, living there since at
      least <fbt:param name="since">{day(residence.since)}</fbt:param>, until{' '}
      <fbt:param name="until">{until}</fbt:param>.
    </fbt>
  ) : (
    <fbt desc="Residence: verified by a document that cannot show since when; params are place, document kind, end date">
      Verified resident of <fbt:param name="place">{place}</fbt:param> by{' '}
      <fbt:param name="method">{methodLabel(residence.method)}</fbt:param> until{' '}
      <fbt:param name="until">{until}</fbt:param>. A licence cannot show since when, so relief that
      asks where you lived on the day of a disaster needs your My Number card or a residence
      certificate.
    </fbt>
  );
}

/**
 * Residence on the ledger, as a credential this wallet holds: the identity authority (mocked, src/demo/authority.ts)
 * checks a document, the municipality's register issues ECO_JUMIN, and the wallet accepts it with its own passkey.
 */
export default function ResidencePanel({
  address,
  onChanged,
}: {
  address: string;
  /** Called after this panel changed the wallet's ledger objects. */
  onChanged?: () => void;
}) {
  const client = useClient();
  const { send } = useSend();
  const { error, pending, run } = useTask();
  const [document, setDocument] = useState('');
  const [pin, setPin] = useState('');

  const register = useLedger(async () => {
    const info = await fetchRoute('/api/authority');

    const mine = info.issuer
      ? await readCredential(client, { issuer: info.issuer, kind: 'JUMIN', subject: address })
      : null;

    return { ...info, mine };
  }, `residence:${address}`);

  if (register.status !== 'ready' || !register.data.issuer) {
    return null;
  }

  const { documents, issuer, mine } = register.data;
  const residence = mine ? residenceOf(mine) : null;
  // Issued at a counter, it waits here for this wallet's acceptance.
  const waiting = mine && !mine.accepted && !mine.expired;

  const accept = () =>
    send(credentialAcceptTx({ issuer, subject: address, type: CREDENTIALS.JUMIN }));

  const verify = () =>
    run(async () => {
      const result = await explainedResidence(async () =>
        fetchRoute('/api/authority', {
          body: { address, document, pin, ...(await signProof(VERIFY_ACTION)) },
          method: 'POST',
        }),
      );

      // The register created it; only this wallet's own key can accept it.
      if (!result.accepted) {
        await accept();
      }

      setPin('');
      register.reload();
      onChanged?.();
    });

  const forget = () =>
    run(async () => {
      await explainedResidence(async () =>
        fetchRoute('/api/authority', {
          body: { address, ...(await signProof(FORGET_ACTION)) },
          method: 'DELETE',
        }),
      );

      register.reload();
      onChanged?.();
    });

  const until = mine?.Expiration ? rippleDate(mine.Expiration).toLocaleDateString() : '';

  return (
    <div className="flex flex-col gap-3 text-sm">
      <h2 className="text-xl font-semibold">
        <fbt desc="Residence: heading">Where you live</fbt>
      </h2>
      {residence ? (
        <p>
          <ResidenceLine residence={residence} until={until} />
        </p>
      ) : (
        <p className="text-base-content/75">
          <fbt desc="Residence: what verifying does and what stays private">
            Verify your address with your identity card. The ledger then shows that this wallet
            belongs to a resident of your ward, never your name or card. Anyone can see that next to
            this wallet’s gifts and safety reports.
          </fbt>
        </p>
      )}
      {waiting ? (
        <Button
          disabled={pending}
          onClick={() =>
            run(async () => {
              await accept();
              register.reload();
              onChanged?.();
            })
          }
        >
          <fbt desc="Residence: accept a residence credential issued at a counter">
            Accept the residence verified at the counter
          </fbt>
        </Button>
      ) : null}
      <div className="flex flex-wrap items-end gap-2">
        <select
          aria-label={fbs('Identity document', 'Residence: document picker label')}
          className="select w-full sm:w-72"
          onChange={(event) => setDocument(event.target.value)}
          value={document}
        >
          <option value="">
            {fbs('Choose a test document', 'Residence: placeholder of the test document picker')}
          </option>
          {documents.map((entry) => (
            <option key={entry.document} value={entry.document}>
              {methodLabel(entry.kind)} · {entry.name} ({entry.document})
            </option>
          ))}
        </select>
        <Input
          aria-label={fbs('PIN or password', 'Residence: PIN input label')}
          autoComplete="off"
          className="sm:w-36"
          onChange={(event) => setPin(event.target.value)}
          placeholder={fbs('PIN or password', 'Residence: PIN placeholder')}
          type="password"
          value={pin}
        />
        <Button disabled={pending || !document || !pin} onClick={verify} variant="outline">
          {residence ? (
            <fbt desc="Residence: verify again button">Verify again</fbt>
          ) : (
            <fbt desc="Residence: verify button">Verify residence</fbt>
          )}
        </Button>
        {residence || waiting ? (
          <Button disabled={pending} onClick={forget} variant="ghost">
            <fbt desc="Residence: button that deletes the residence credential and the card binding">
              Remove residence
            </fbt>
          </Button>
        ) : null}
      </div>
      <p className="text-xs text-base-content/70">
        <fbt desc="Residence: note on the mock identity service, the test documents and the counter path">
          On this test network the identity service is a stand-in: My Number test cards take the
          password eco2026, licences 1234. Without a card, show a residence certificate (住民票) and
          photo ID at a municipal or shelter counter; staff issue it to this wallet and you accept
          it here. One person holds one wallet at a time; verifying on a new wallet ends the old
          one’s credential.
        </fbt>
      </p>
      <ErrorText error={error} />
    </div>
  );
}
