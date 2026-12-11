import { fbs } from 'fbtee';
import { useEffect, useState } from 'react';
import { useStored } from '../../lib/storage.ts';
import useOnline from '../../lib/useOnline.ts';
import useTask from '../../lib/useTask.ts';
import type { PrepareProblem } from '../../relief/offlineClaim.ts';
import {
  buildOfflineClaim,
  claimExpiry,
  isClaimExpired,
  prepareOfflineClaim,
  preparedClaimsAtom,
  savePreparedClaims,
} from '../../relief/offlineClaim.ts';
import { Button } from '../../ui/Button.tsx';
import Card from '../../ui/Card.tsx';
import ErrorText from '../../ui/ErrorText.tsx';
import Input from '../../ui/Input.tsx';
import { useOfflineFee } from '../../ui/OfflineFeeSelect.tsx';
import QrCode from '../../ui/QrCode.tsx';
import { formatEscrowAmount } from '../../xrpl/escrow.ts';
import { formatXrp } from '../../xrpl/network.ts';
import {
  addToOutbox,
  OFFLINE_FEE_CONGESTED,
  cachedTickets,
  markTicketSpent,
  readTickets,
  ticketsAtom,
  withTicketLock,
} from '../../xrpl/offline.ts';
import { parseXrplAddress } from '../../xrpl/schemas.ts';
import { useSend } from '../../xrpl/send.ts';
import { withWallet } from '../../xrpl/wallet.ts';

const prepareProblems: Record<PrepareProblem, () => string> = {
  bad_code: () => fbs('This is not a claim code.', 'Proxy offline claim: malformed claim code'),
  credential_expiring: () =>
    fbs(
      'Your accreditation as a proxy has expired, or expires within 30 seconds: ask the municipality to renew it before signing.',
      'Proxy offline claim: the proxy accreditation credential is past or within 30 seconds of its expiration',
    ),
  expired: () =>
    fbs(
      'This grant has expired, or expires within 30 seconds: too soon to relay a claim.',
      'Proxy offline claim: escrow past or within 30 seconds of its cancel time',
    ),
  no_credential: () =>
    fbs(
      'This household does not accept any proxy credential you hold.',
      'Proxy offline claim: no accepted ECO_DAIRI credential the household authorized',
    ),
  no_escrow: () =>
    fbs(
      'No grant for this household opens with this code. It may already be claimed.',
      'Proxy offline claim: no escrow matches the code',
    ),
};

export const OfflineReliefClaim = ({ address }: { address: string }) => {
  const { client } = useSend();
  const online = useOnline();
  const { error, pending, run } = useTask();
  const tickets = useStored(ticketsAtom);
  const allClaims = useStored(preparedClaimsAtom);
  const claims = allClaims.filter((claim) => claim.proxy === address);
  // The claim's own fee depends on the fulfillment size, so /pay's selector amounts would not match it.
  const congested = useOfflineFee()[0] === OFFLINE_FEE_CONGESTED;
  const [household, setHousehold] = useState('');
  const [code, setCode] = useState('');
  const [signed, setSigned] = useState<{ blob: string } | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const parsedHousehold = parseXrplAddress(household);

  useEffect(() => {
    if (claims.length === 0) {
      return;
    }

    const timer = window.setInterval(() => setNowMs(Date.now()), 15_000);

    return () => window.clearInterval(timer);
  }, [claims.length]);

  const withoutClaim = (condition: string) =>
    allClaims.filter((claim) => !(claim.proxy === address && claim.condition === condition));

  const removeClaim = (condition: string) => {
    savePreparedClaims(withoutClaim(condition));
  };

  const addClaim = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    run(async () => {
      if (!parsedHousehold) {
        throw new Error(fbs('Enter the household address.', 'Proxy offline claim: no household'));
      }

      const found = await prepareOfflineClaim(client, {
        fulfillment: code,
        household: parsedHousehold.address,
        proxy: address,
      });

      if (!found.ok) {
        throw new Error(prepareProblems[found.problem]());
      }

      await readTickets(client, address);
      savePreparedClaims([
        ...withoutClaim(found.claim.condition),
        { ...found.claim, amount: formatEscrowAmount(found.escrow.Amount, formatXrp) },
      ]);
      setCode('');
      setHousehold('');
    });
  };

  const signClaim = (claim: (typeof claims)[number]) =>
    run(() =>
      // Same lock as /pay: a Ticket another tab just used must not sign a second time.
      withTicketLock(async () => {
        const expiry = claimExpiry(claim, Date.now());

        if (expiry !== null) {
          throw new Error(
            expiry === 'credential'
              ? prepareProblems.credential_expiring()
              : prepareProblems.expired(),
          );
        }

        const ticket = cachedTickets()[0];

        if (ticket === undefined) {
          throw new Error(
            fbs(
              'No payments without signal left. Add more under “Get ready for no signal” on the Pay page while you have signal.',
              'Proxy offline claim: no prepared offline payment (Ticket) left to sign with',
            ),
          );
        }

        const tx = buildOfflineClaim({ ...claim, congested, grant: claim, ticket });
        const { hash, tx_blob } = await withWallet((signer) => signer.sign(tx));

        addToOutbox({
          blob: tx_blob,
          drops: '0',
          from: address,
          hash,
          receivedAt: Date.now(),
          status: 'queued',
          ticket,
        });
        markTicketSpent(address, ticket);
        removeClaim(claim.condition);
        setSigned({ blob: tx_blob });
      }),
    );

  if (signed) {
    return (
      <Card
        title={<fbt desc="Proxy offline claim: QR heading">Show this to someone with signal</fbt>}
      >
        <QrCode
          label={fbs('Signed relief claim QR code', 'Proxy offline claim: QR alt')}
          text={signed.blob}
        />
        <p className="text-sm text-base-content/70">
          <fbt desc="Proxy offline claim: anyone can send the QR; this device sends it once it has signal with the app open">
            Anyone can scan it on Receive and send it; they cannot change it. It also goes out from
            this device once you have signal with this app open.
          </fbt>
        </p>
        <Button onClick={() => setSigned(null)} variant="outline">
          <fbt desc="Proxy offline claim: done button">Done</fbt>
        </Button>
        <ErrorText error={error} />
      </Card>
    );
  }

  return (
    <Card title={<fbt desc="Proxy offline claim: heading">Relief claims without signal</fbt>}>
      <p className="text-sm text-base-content/70">
        <fbt desc="Proxy offline claim: explanation, each claim uses one payment without signal">
          For a proxy the municipality accredited to claim a household&apos;s relief grant. While
          you have signal, add the household&apos;s claim code. With no signal, confirm it here and
          show the QR; whoever has signal sends it. Each claim uses one of your payments without
          signal.
        </fbt>
      </p>
      <p className="text-sm">
        <fbt desc="Proxy offline claim: payments without signal this wallet has left">
          Payments without signal left: <fbt:param name="count">{tickets.length}</fbt:param>
        </fbt>{' '}
        <a className="link" href="/pay">
          <fbt desc="Proxy offline claim: link to add payments without signal on the Pay page">
            Add more on Pay
          </fbt>
        </a>
      </p>
      <form className="flex flex-col gap-2" onSubmit={addClaim}>
        <fieldset className="fieldset">
          <legend className="fieldset-legend">
            {fbs('Household address', 'Proxy offline claim: household address label')}
          </legend>
          <Input
            aria-label={fbs('Household address', 'Proxy offline claim: household address label')}
            autoCapitalize="off"
            autoCorrect="off"
            className="font-mono"
            onChange={(e) => setHousehold(e.target.value)}
            placeholder="r…"
            spellCheck={false}
            value={household}
          />
        </fieldset>
        <fieldset className="fieldset">
          <legend className="fieldset-legend">
            {fbs('Claim code', 'Proxy offline claim: claim code label')}
          </legend>
          <Input
            aria-label={fbs('Claim code', 'Proxy offline claim: claim code label')}
            className="font-mono"
            onChange={(e) => setCode(e.target.value)}
            placeholder="A0228020…"
            value={code}
          />
        </fieldset>
        <Button disabled={pending || !online || !household || !code} type="submit">
          <fbt desc="Proxy offline claim: check and keep the claim on this device">
            Save for offline use
          </fbt>
        </Button>
      </form>
      {claims.length > 0 && tickets.length === 0 ? (
        <p className="text-sm text-warning">
          <fbt desc="Proxy offline claim: why the QR button is disabled with no payments without signal left">
            While you have signal, add at least one under “Get ready for no signal” on the Pay page
            before confirming claims offline.
          </fbt>
        </p>
      ) : null}
      {claims.map((claim) => {
        const expired = isClaimExpired(claim, nowMs);
        const earliestExpiry =
          claim.cancelAfter !== undefined && claim.credentialExpiresAt !== undefined
            ? Math.min(claim.cancelAfter, claim.credentialExpiresAt)
            : (claim.cancelAfter ?? claim.credentialExpiresAt);

        return (
          <div
            className="flex flex-col gap-2 rounded-box border border-base-300 p-3 text-sm"
            key={claim.condition}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold">{claim.amount}</span>
              {expired ? (
                <span className="badge badge-soft badge-sm badge-warning">
                  <fbt desc="Proxy offline claim: saved claim can no longer be signed">Expired</fbt>
                </span>
              ) : earliestExpiry !== undefined ? (
                <span className="text-xs text-base-content/70">
                  <fbt desc="Proxy offline claim: deadline before which this claim can be signed">
                    Until{' '}
                    <fbt:param name="time">{new Date(earliestExpiry).toLocaleString()}</fbt:param>
                  </fbt>
                </span>
              ) : null}
            </div>
            <span className="min-w-0 font-mono text-xs break-all text-base-content/80">
              {claim.household}
            </span>
            <div className="flex flex-wrap gap-2">
              <Button
                disabled={pending || expired || tickets.length === 0}
                onClick={() => signClaim(claim)}
                size="sm"
              >
                <fbt desc="Proxy offline claim: confirm with the passkey (the device may ask for fingerprint, face or PIN) and show the claim's QR">
                  Confirm with your passkey and show the QR
                </fbt>
              </Button>
              <Button
                disabled={pending}
                onClick={() => removeClaim(claim.condition)}
                size="sm"
                variant="ghost"
              >
                <fbt desc="Proxy offline claim: remove a saved claim from this device">Remove</fbt>
              </Button>
            </div>
          </div>
        );
      })}
      <ErrorText error={error} />
    </Card>
  );
};

// On-ledger Permission Delegation: the elder keeps their own key and account; a relative may only send Payments from
// it, and the elder (or anyone holding their wallet) can revoke at any time.
